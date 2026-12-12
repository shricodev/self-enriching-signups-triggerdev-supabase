import { describe, expect, it, vi } from "vitest";
import {
  canResendNotification,
  isStalled,
  resendNotification,
  retryEnrichment,
  STALLED_AFTER_MS,
  type ResendDeps,
  type RetryDeps,
  type RunState,
} from "@/lib/leads/retry";
import type { EnrichmentStatus, NotificationStatus, RetryResult } from "@/lib/leads/repository";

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
            enrichment_version: 1,
            enrichment_attempt: 1,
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
// the attempt the rules saw when they read the signup
const expected = { version: 1, attempt: 1 };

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
    expect(deps.requestRetry).toHaveBeenCalledWith("signup-1", { fresh: false, takeover: false, expected });
    expect(deps.triggerEnrichment).toHaveBeenCalledWith({ signupId: "signup-1", version: 1, attempt: 2 });
    // a finished row needs no question put to trigger.dev
    expect(deps.getRunState).not.toHaveBeenCalled();
  });

  it("starts a new version when fresh research is requested", async () => {
    const deps = setup({ status: "completed", retryResult: { outcome: "queued", version: 2, attempt: 1 } });
    const result = await retryEnrichment(deps, { ...input, mode: "fresh" });

    expect(result).toEqual({ ok: true, version: 2, attempt: 1 });
    expect(deps.requestRetry).toHaveBeenCalledWith("signup-1", { fresh: true, takeover: false, expected });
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
      expect(deps.requestRetry).toHaveBeenCalledWith("signup-1", { fresh: false, takeover: true, expected });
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
      expect(deps.requestRetry).toHaveBeenCalledWith("signup-1", { fresh: false, takeover: true, expected });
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
      expect(deps.requestRetry).toHaveBeenCalledWith("signup-1", { fresh: false, takeover: true, expected });
    });
  });

  it.each(["in_progress", "changed"] as const)("reports a retry that someone else got to first (%s)", async (outcome) => {
    const deps = setup({ status: "failed", retryResult: { outcome } });

    expect(await retryEnrichment(deps, input)).toEqual({ ok: false, reason: "changed" });
    expect(deps.triggerEnrichment).not.toHaveBeenCalled();
  });

  it("reports a trigger failure after the row was queued", async () => {
    const deps = setup({ status: "failed" });
    deps.triggerEnrichment.mockRejectedValueOnce(new Error("unreachable"));

    expect(await retryEnrichment(deps, input)).toEqual({ ok: false, reason: "trigger_failed" });
  });
});

describe("resendNotification", () => {
  function resendSetup(notification: { status: NotificationStatus; runId?: string | null } | null, runState: RunState = "finished") {
    return {
      getNotification: vi.fn(async () =>
        notification ? { version: 2, status: notification.status, runId: notification.runId ?? null } : null,
      ),
      getRunState: vi.fn(async () => runState),
      releaseNotification: vi.fn(async () => true),
      triggerNotification: vi.fn(async () => {}),
    } satisfies ResendDeps;
  }

  it.each(["pending", "failed"] as const)("sends a %s alert without touching the run that held it", async (status) => {
    const deps = resendSetup({ status, runId: "run_old" });

    expect(await resendNotification(deps, "signup-1")).toEqual({ ok: true });
    expect(deps.triggerNotification).toHaveBeenCalledWith({ signupId: "signup-1", version: 2 });
    expect(deps.getRunState).not.toHaveBeenCalled();
    expect(deps.releaseNotification).not.toHaveBeenCalled();
  });

  it.each(["sent", "skipped"] as const)("does not send a %s alert again", async (status) => {
    const deps = resendSetup({ status });

    expect(canResendNotification(status)).toBe(false);
    expect(await resendNotification(deps, "signup-1")).toEqual({ ok: false, reason: "not_resendable" });
    expect(deps.triggerNotification).not.toHaveBeenCalled();
  });

  it("reports a lead that has no alert", async () => {
    const deps = resendSetup(null);

    expect(await resendNotification(deps, "signup-1")).toEqual({ ok: false, reason: "not_found" });
    expect(deps.triggerNotification).not.toHaveBeenCalled();
  });

  it.each(["active", "unknown"] as const)("leaves an alert alone while its run is %s", async (runState) => {
    // taking it now could post the same alert from two runs
    const deps = resendSetup({ status: "sending", runId: "run_1" }, runState);

    expect(await resendNotification(deps, "signup-1")).toEqual({ ok: false, reason: "run_active" });
    expect(deps.releaseNotification).not.toHaveBeenCalled();
    expect(deps.triggerNotification).not.toHaveBeenCalled();
  });

  it("releases an alert held by a run that has ended, then sends it", async () => {
    const deps = resendSetup({ status: "sending", runId: "run_1" }, "finished");

    expect(await resendNotification(deps, "signup-1")).toEqual({ ok: true });
    expect(deps.releaseNotification).toHaveBeenCalledWith("signup-1", 2, "run_1");
    expect(deps.releaseNotification.mock.invocationCallOrder[0]).toBeLessThan(
      deps.triggerNotification.mock.invocationCallOrder[0],
    );
  });

  it("reports a trigger failure", async () => {
    const deps = resendSetup({ status: "failed" });
    deps.triggerNotification.mockRejectedValueOnce(new Error("unreachable"));

    expect(await resendNotification(deps, "signup-1")).toEqual({ ok: false, reason: "trigger_failed" });
  });
});
