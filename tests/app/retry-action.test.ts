import { beforeEach, describe, expect, it, vi } from "vitest";

// The retry server action is a public HTTP endpoint. These tests pin down
// that nothing happens unless the caller is a signed-in admin.

const mocks = vi.hoisted(() => ({
  getAdminSession: vi.fn(),
  createAdminClient: vi.fn(() => ({ kind: "service-role-client" })),
  getSignup: vi.fn(),
  requestEnrichmentRetry: vi.fn(),
  triggerEnrichment: vi.fn(),
  triggerSalesNotification: vi.fn(),
  getSalesNotification: vi.fn(),
  releaseSalesNotification: vi.fn(),
  retrieve: vi.fn(),
  cancel: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getAdminSession: mocks.getAdminSession }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/leads/repository", () => ({
  getSignup: mocks.getSignup,
  requestEnrichmentRetry: mocks.requestEnrichmentRetry,
  getSalesNotification: mocks.getSalesNotification,
  releaseSalesNotification: mocks.releaseSalesNotification,
}));
vi.mock("@/lib/leads/trigger-enrichment", () => ({
  triggerEnrichment: mocks.triggerEnrichment,
  triggerSalesNotification: mocks.triggerSalesNotification,
}));
vi.mock("@trigger.dev/sdk", () => ({ runs: { retrieve: mocks.retrieve, cancel: mocks.cancel } }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

import { resendLeadNotification, retryLeadEnrichment } from "@/app/(dashboard)/leads/[id]/actions";

const signupId = "0b6f2f0e-6f0a-4d6e-9d55-0d3f1f6f6a11";
const input = { signupId, mode: "resume" as const, cancelActiveRun: false };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSignup.mockResolvedValue({
    id: signupId,
    enrichment_status: "failed",
    enrichment_version: 1,
    enrichment_attempt: 1,
    trigger_run_id: "run_1",
    updated_at: "2026-12-12T10:00:00.000Z",
  });
  mocks.requestEnrichmentRetry.mockResolvedValue({ outcome: "queued", version: 1, attempt: 2 });
  mocks.triggerEnrichment.mockResolvedValue({ id: "run_2" });
});

function expectNothingHappened() {
  expect(mocks.createAdminClient).not.toHaveBeenCalled();
  expect(mocks.getSignup).not.toHaveBeenCalled();
  expect(mocks.requestEnrichmentRetry).not.toHaveBeenCalled();
  expect(mocks.triggerEnrichment).not.toHaveBeenCalled();
  expect(mocks.triggerSalesNotification).not.toHaveBeenCalled();
  expect(mocks.releaseSalesNotification).not.toHaveBeenCalled();
  expect(mocks.retrieve).not.toHaveBeenCalled();
  expect(mocks.cancel).not.toHaveBeenCalled();
}

describe("retryLeadEnrichment", () => {
  it("rejects a caller who is not signed in", async () => {
    mocks.getAdminSession.mockResolvedValue({ status: "signed_out" });

    expect(await retryLeadEnrichment(input)).toEqual({ ok: false, reason: "unauthorized" });
    expectNothingHappened();
  });

  it("rejects a signed-in user who is not an admin", async () => {
    mocks.getAdminSession.mockResolvedValue({ status: "forbidden", email: "someone@example.com" });

    expect(await retryLeadEnrichment(input)).toEqual({ ok: false, reason: "unauthorized" });
    expectNothingHappened();
  });

  it("rejects input that is not a signup id before touching the database", async () => {
    mocks.getAdminSession.mockResolvedValue({ status: "admin", userId: "user-1", email: null, supabase: {} });

    const result = await retryLeadEnrichment({ ...input, signupId: "1 or 1=1" });

    expect(result).toEqual({ ok: false, reason: "invalid" });
    expectNothingHappened();
  });

  it("rejects an unknown mode", async () => {
    mocks.getAdminSession.mockResolvedValue({ status: "admin", userId: "user-1", email: null, supabase: {} });

    const result = await retryLeadEnrichment({ ...input, mode: "everything" as never });

    expect(result).toEqual({ ok: false, reason: "invalid" });
    expectNothingHappened();
  });

  it("queues and triggers the next attempt for an admin", async () => {
    mocks.getAdminSession.mockResolvedValue({ status: "admin", userId: "user-1", email: null, supabase: {} });

    expect(await retryLeadEnrichment(input)).toEqual({ ok: true, version: 1, attempt: 2 });
    expect(mocks.requestEnrichmentRetry).toHaveBeenCalledWith({ kind: "service-role-client" }, signupId, {
      fresh: false,
      takeover: false,
      expected: { version: 1, attempt: 1 },
    });
    expect(mocks.triggerEnrichment).toHaveBeenCalledWith({ signupId, version: 1, attempt: 2 });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/leads/${signupId}`);
  });

  it("asks before cancelling a run that trigger.dev reports as still executing", async () => {
    mocks.getAdminSession.mockResolvedValue({ status: "admin", userId: "user-1", email: null, supabase: {} });
    mocks.getSignup.mockResolvedValue({
      id: signupId,
      enrichment_status: "processing",
      enrichment_version: 1,
      enrichment_attempt: 1,
      trigger_run_id: "run_1",
      updated_at: "2026-12-12T10:00:00.000Z",
    });
    mocks.retrieve.mockResolvedValue({ isCompleted: false });

    expect(await retryLeadEnrichment(input)).toEqual({ ok: false, reason: "run_active" });
    expect(mocks.cancel).not.toHaveBeenCalled();

    expect(await retryLeadEnrichment({ ...input, cancelActiveRun: true })).toMatchObject({ ok: true });
    expect(mocks.cancel).toHaveBeenCalledWith("run_1");
  });
});

describe("resendLeadNotification", () => {
  it("rejects a caller who is not signed in", async () => {
    mocks.getAdminSession.mockResolvedValue({ status: "signed_out" });

    expect(await resendLeadNotification(signupId)).toEqual({ ok: false, reason: "unauthorized" });
    expectNothingHappened();
  });

  it("rejects a signed-in user who is not an admin", async () => {
    mocks.getAdminSession.mockResolvedValue({ status: "forbidden", email: "someone@example.com" });

    expect(await resendLeadNotification(signupId)).toEqual({ ok: false, reason: "unauthorized" });
    expectNothingHappened();
  });

  it("rejects input that is not a signup id", async () => {
    mocks.getAdminSession.mockResolvedValue({ status: "admin", userId: "user-1", email: null, supabase: {} });

    expect(await resendLeadNotification("../../etc")).toEqual({ ok: false, reason: "invalid" });
    expectNothingHappened();
  });

  it("triggers the alert for the signup's current version", async () => {
    mocks.getAdminSession.mockResolvedValue({ status: "admin", userId: "user-1", email: null, supabase: {} });
    mocks.getSignup.mockResolvedValue({ id: signupId, enrichment_version: 3 });
    mocks.getSalesNotification.mockResolvedValue({ enrichment_version: 3, status: "failed", trigger_run_id: "run_9" });

    expect(await resendLeadNotification(signupId)).toEqual({ ok: true });
    expect(mocks.getSalesNotification).toHaveBeenCalledWith({ kind: "service-role-client" }, signupId, 3);
    expect(mocks.triggerSalesNotification).toHaveBeenCalledWith({ signupId, version: 3 });
    // research is never part of a resend
    expect(mocks.triggerEnrichment).not.toHaveBeenCalled();
    expect(mocks.requestEnrichmentRetry).not.toHaveBeenCalled();
  });

  it("will not take an alert from a run that is still going", async () => {
    mocks.getAdminSession.mockResolvedValue({ status: "admin", userId: "user-1", email: null, supabase: {} });
    mocks.getSignup.mockResolvedValue({ id: signupId, enrichment_version: 1 });
    mocks.getSalesNotification.mockResolvedValue({ enrichment_version: 1, status: "sending", trigger_run_id: "run_9" });
    mocks.retrieve.mockResolvedValue({ isCompleted: false });

    expect(await resendLeadNotification(signupId)).toEqual({ ok: false, reason: "run_active" });
    expect(mocks.releaseSalesNotification).not.toHaveBeenCalled();
    expect(mocks.triggerSalesNotification).not.toHaveBeenCalled();
  });
});
