import { beforeEach, describe, expect, it, vi } from "vitest";

// The review server action is a public HTTP endpoint, and it can send a lead
// to sales. Nothing may happen unless the caller is a signed-in admin.

const mocks = vi.hoisted(() => ({
  getAdminSession: vi.fn(),
  createAdminClient: vi.fn(() => ({ kind: "service-role-client" })),
  decideLeadReview: vi.fn(),
  completeToken: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getAdminSession: mocks.getAdminSession }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/leads/repository", () => ({ decideLeadReview: mocks.decideLeadReview }));
vi.mock("@/lib/leads/trigger-enrichment", () => ({}));
vi.mock("@trigger.dev/sdk", () => ({ runs: {}, wait: { completeToken: mocks.completeToken } }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

import { submitLeadReview } from "@/app/(dashboard)/leads/[id]/actions";

const signupId = "0b6f2f0e-6f0a-4d6e-9d55-0d3f1f6f6a11";
const input = { signupId, version: 1, attempt: 1, decision: "approved" as const };
const admin = { status: "admin", userId: "user-1", email: null, supabase: {} };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.decideLeadReview.mockResolvedValue({ outcome: "decided", status: "approved", wait_token_id: "waitpoint_1" });
});

function expectNothingHappened() {
  expect(mocks.createAdminClient).not.toHaveBeenCalled();
  expect(mocks.decideLeadReview).not.toHaveBeenCalled();
  expect(mocks.completeToken).not.toHaveBeenCalled();
}

describe("submitLeadReview", () => {
  it("rejects a caller who is not signed in", async () => {
    mocks.getAdminSession.mockResolvedValue({ status: "signed_out" });

    expect(await submitLeadReview(input)).toEqual({ ok: false, reason: "unauthorized" });
    expectNothingHappened();
  });

  it("rejects a signed-in user who is not an admin", async () => {
    mocks.getAdminSession.mockResolvedValue({ status: "forbidden", email: "someone@example.com" });

    expect(await submitLeadReview(input)).toEqual({ ok: false, reason: "unauthorized" });
    expectNothingHappened();
  });

  it("rejects a decision that isn't approve or reject", async () => {
    mocks.getAdminSession.mockResolvedValue(admin);

    expect(await submitLeadReview({ ...input, decision: "expired" as never })).toEqual({ ok: false, reason: "invalid" });
    expectNothingHappened();
  });

  it("saves the decision as the signed-in admin, then completes the token", async () => {
    mocks.getAdminSession.mockResolvedValue(admin);

    expect(await submitLeadReview(input)).toEqual({ ok: true, decision: "approved", resumed: true });
    expect(mocks.decideLeadReview).toHaveBeenCalledWith(
      { kind: "service-role-client" },
      { signupId, version: 1, attempt: 1 },
      "approved",
      "user-1",
    );
    expect(mocks.completeToken).toHaveBeenCalledWith("waitpoint_1", { decision: "approved" });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/leads/${signupId}`);
  });

  it("leaves the token alone when the review was already decided", async () => {
    mocks.getAdminSession.mockResolvedValue(admin);
    mocks.decideLeadReview.mockResolvedValue({ outcome: "unavailable", status: "rejected" });

    expect(await submitLeadReview(input)).toEqual({ ok: false, reason: "already_decided" });
    expect(mocks.completeToken).not.toHaveBeenCalled();
  });
});
