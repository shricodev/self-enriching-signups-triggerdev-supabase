import { describe, expect, it, vi } from "vitest";
import { isStalled, retryEnrichment, STALLED_AFTER_MS, type RetryDeps, type RunState } from "@/lib/leads/retry";
import type { EnrichmentStatus, RetryResult } from "@/lib/leads/repository";

const now = new Date("2026-12-12T12:00:00.000Z");
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

function setup(options: {
  status?: EnrichmentStatus;
  runId?: string | null;
  updatedAt?: string;
  runState?: RunState;
  retryResult?: RetryResult;
  exists?: boolean;
}) {
  const deps = {
    getSignup: vi.fn(async () =>
      options.exists === false
        ? null
        : {
            id: "signup-1",
            enrichment_status: options.status ?? "failed",
            trigger_run_id: options.runId === undefined ? "run_1" : options.runId,
            updated_at: options.updatedAt ?? ago(10 * 60_000),
          },
    ),
    getRunState: vi.fn(async () => options.runState ?? "finished"),
    cancelRun: vi.fn(async () => {}),
    requestRetry: vi.fn(async () => options.retryResult ?? { outcome: "queued" as const, version: 1, attempt: 2 }),
    triggerEnrichment: vi.fn(async () => {}),
    now: () => now,
  } satisfies RetryDeps;
  return deps;
}

const input = { signupId: "signup-1", mode: "resume" as const, cancelActiveRun: false };

describe("isStalled", () => {
  it("is false for a signup that was queued moments ago", () => {
    expect(isStalled({ enrichment_status: "pending", updated_at: ago(STALLED_AFTER_MS - 1) }, now)).toBe(false);
  });

  it("is true once a pending signup has waited a minute", () => {
    expect(isStalled({ enrichment_status: "pending", updated_at: ago(STALLED_AFTER_MS) }, now)).toBe(true);
  });

  it("never applies to a signup that a run has picked up", () => {
    expect(isStalled({ enrichment_status: "processing", updated_at: ago(60 * 60_000) }, now)).toBe(false);
  });
});

describe("retryEnrichment", () => {
  it("resumes a failed enrichment as the next attempt of the same version", async () => {
    const deps = setup({ status: "failed" });
    const result = await retryEnrichment(deps, input);

    expect(result).toEqual({ ok: true, version: 1, attempt: 2 });
    expect(deps.requestRetry).toHaveBeenCalledWith("signup-1", { fresh: false, takeover: false });
    expect(deps.triggerEnrichment).toHaveBeenCalledWith({ signupId: "signup-1", version: 1, attempt: 2 });
    // a finished row needs no question put to trigger.dev
    expect(deps.getRunState).not.toHaveBeenCalled();
  });

  it("starts a new version when fresh research is requested", async () => {
    const deps = setup({ status: "completed", retryResult: { outcome: "queued", version: 2, attempt: 1 } });
    const result = await retryEnrichment(deps, { ...input, mode: "fresh" });

    expect(result).toEqual({ ok: true, version: 2, attempt: 1 });
    expect(deps.requestRetry).toHaveBeenCalledWith("signup-1", { fresh: true, takeover: false });
    expect(deps.triggerEnrichment).toHaveBeenCalledWith({ signupId: "signup-1", version: 2, attempt: 1 });
  });

  it("refuses to resume a completed enrichment", async () => {
    const deps = setup({ status: "completed", retryResult: { outcome: "not_resumable" } });

    expect(await retryEnrichment(deps, input)).toEqual({ ok: false, reason: "not_resumable" });
    expect(deps.triggerEnrichment).not.toHaveBeenCalled();
  });

  it("reports a missing signup without touching anything", async () => {
    const deps = setup({ exists: false });

    expect(await retryEnrichment(deps, input)).toEqual({ ok: false, reason: "not_found" });
    expect(deps.requestRetry).not.toHaveBeenCalled();
    expect(deps.triggerEnrichment).not.toHaveBeenCalled();
  });

  describe("pending signups", () => {
    it("leaves a freshly queued signup to the webhook", async () => {
      const deps = setup({ status: "pending", runId: null, updatedAt: ago(5_000) });

      expect(await retryEnrichment(deps, input)).toEqual({ ok: false, reason: "too_soon" });
      expect(deps.requestRetry).not.toHaveBeenCalled();
    });

    it("takes over a signup that no run picked up", async () => {
      const deps = setup({ status: "pending", runId: null, updatedAt: ago(5 * 60_000) });

      expect(await retryEnrichment(deps, input)).toMatchObject({ ok: true });
      expect(deps.requestRetry).toHaveBeenCalledWith("signup-1", { fresh: false, takeover: true });
      expect(deps.cancelRun).not.toHaveBeenCalled();
    });
  });

  describe("signups marked as processing", () => {
    it("does not interrupt an active run unless asked to", async () => {
      const deps = setup({ status: "processing", runState: "active" });

      expect(await retryEnrichment(deps, input)).toEqual({ ok: false, reason: "run_active" });
      expect(deps.cancelRun).not.toHaveBeenCalled();
      expect(deps.requestRetry).not.toHaveBeenCalled();
    });

    it("treats a run it cannot look up as active", async () => {
      const deps = setup({ status: "processing", runState: "unknown" });

      expect(await retryEnrichment(deps, input)).toEqual({ ok: false, reason: "run_active" });
      expect(deps.requestRetry).not.toHaveBeenCalled();
    });

    it("cancels the active run first when the caller confirmed", async () => {
      const deps = setup({ status: "processing", runState: "active" });
      const result = await retryEnrichment(deps, { ...input, cancelActiveRun: true });

      expect(result).toMatchObject({ ok: true });
      expect(deps.cancelRun).toHaveBeenCalledWith("run_1");
      expect(deps.requestRetry).toHaveBeenCalledWith("signup-1", { fresh: false, takeover: true });
      expect(deps.cancelRun.mock.invocationCallOrder[0]).toBeLessThan(deps.requestRetry.mock.invocationCallOrder[0]);
    });

    it("still retries when the cancel call fails", async () => {
      const deps = setup({ status: "processing", runState: "active" });
      deps.cancelRun.mockRejectedValueOnce(new Error("network"));

      expect(await retryEnrichment(deps, { ...input, cancelActiveRun: true })).toMatchObject({ ok: true });
      expect(deps.requestRetry).toHaveBeenCalled();
    });

    it("takes over without cancelling when the run already ended", async () => {
      // a crashed or cancelled run never updates the row, so the row still says processing
      const deps = setup({ status: "processing", runState: "finished" });

      expect(await retryEnrichment(deps, input)).toMatchObject({ ok: true });
      expect(deps.cancelRun).not.toHaveBeenCalled();
      expect(deps.requestRetry).toHaveBeenCalledWith("signup-1", { fresh: false, takeover: true });
    });
  });

  it("reports a retry that someone else got to first", async () => {
    const deps = setup({ status: "failed", retryResult: { outcome: "in_progress" } });

    expect(await retryEnrichment(deps, input)).toEqual({ ok: false, reason: "changed" });
    expect(deps.triggerEnrichment).not.toHaveBeenCalled();
  });

  it("reports a trigger failure after the row was queued", async () => {
    const deps = setup({ status: "failed" });
    deps.triggerEnrichment.mockRejectedValueOnce(new Error("unreachable"));

    expect(await retryEnrichment(deps, input)).toEqual({ ok: false, reason: "trigger_failed" });
  });
});
