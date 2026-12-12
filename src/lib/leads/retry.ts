import type { AttemptRef, RetryResult, SignupRow } from "./repository";

// Deciding whether a manual retry may go ahead. Kept free of Next.js,
// Supabase and Trigger.dev imports so the rules can be tested on their own;
// the server action supplies the real implementations.

export type RetryMode =
  // same version, next attempt: finished research is reused
  | "resume"
  // next version: everything is researched again
  | "fresh";

export type RunState = "active" | "finished" | "unknown";

export type RetryDeps = {
  getSignup: (signupId: string) => Promise<Pick<
    SignupRow,
    "id" | "enrichment_status" | "trigger_run_id" | "updated_at"
  > | null>;
  // asks Trigger.dev what the run is doing right now
  getRunState: (runId: string) => Promise<RunState>;
  cancelRun: (runId: string) => Promise<void>;
  requestRetry: (signupId: string, options: { fresh: boolean; takeover: boolean }) => Promise<RetryResult>;
  triggerEnrichment: (ref: AttemptRef) => Promise<void>;
  now: () => Date;
};

export type RetryOutcome =
  | { ok: true; version: number; attempt: number }
  | {
      ok: false;
      reason:
        | "not_found"
        // a completed enrichment has nothing to resume
        | "not_resumable"
        // inserted moments ago; the webhook is probably still on its way
        | "too_soon"
        // a run is working on it; the caller has to confirm cancelling it
        | "run_active"
        // someone else retried in the meantime
        | "changed"
        // the signup is queued again but Trigger.dev couldn't be reached
        | "trigger_failed";
    };

// How long a pending signup is left alone before it counts as stalled.
export const STALLED_AFTER_MS = 60_000;

export function isStalled(
  signup: { enrichment_status: SignupRow["enrichment_status"]; updated_at: string },
  now: Date,
): boolean {
  return signup.enrichment_status === "pending" && now.getTime() - Date.parse(signup.updated_at) >= STALLED_AFTER_MS;
}

export async function retryEnrichment(
  deps: RetryDeps,
  input: { signupId: string; mode: RetryMode; cancelActiveRun: boolean },
): Promise<RetryOutcome> {
  const signup = await deps.getSignup(input.signupId);
  if (!signup) return { ok: false, reason: "not_found" };

  let takeover = false;

  if (signup.enrichment_status === "pending") {
    // no run has claimed it. Either the webhook never arrived, or a run is
    // queued and hasn't started; that run will find a newer attempt and stop.
    if (!isStalled(signup, deps.now())) return { ok: false, reason: "too_soon" };
    takeover = true;
  } else if (signup.enrichment_status === "processing") {
    // the row says a run is working on it. Whether that is still true is
    // something only Trigger.dev knows: a crashed or cancelled run never gets
    // the chance to update the row.
    const state = signup.trigger_run_id ? await deps.getRunState(signup.trigger_run_id) : "finished";
    if (state !== "finished") {
      if (!input.cancelActiveRun) return { ok: false, reason: "run_active" };
      if (signup.trigger_run_id) {
        try {
          await deps.cancelRun(signup.trigger_run_id);
        } catch {
          // if it can't be cancelled it will still find its attempt superseded
          // and its result will be discarded by the database guard
        }
      }
    }
    takeover = true;
  }

  const result = await deps.requestRetry(input.signupId, { fresh: input.mode === "fresh", takeover });
  if (result.outcome === "not_found") return { ok: false, reason: "not_found" };
  if (result.outcome === "not_resumable") return { ok: false, reason: "not_resumable" };
  if (result.outcome === "in_progress") return { ok: false, reason: "changed" };

  try {
    await deps.triggerEnrichment({ signupId: input.signupId, version: result.version, attempt: result.attempt });
  } catch {
    // the row is pending with a new attempt number; it shows up as stalled
    // after a minute and can be started again from there
    return { ok: false, reason: "trigger_failed" };
  }

  return { ok: true, version: result.version, attempt: result.attempt };
}
