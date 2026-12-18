import type { AttemptRef, ReviewDecision, ReviewDecisionResult } from "./repository";

// What happens when a person decides a lead the agent wasn't sure about. Kept
// free of Next.js, Supabase and Trigger.dev imports, like retry.ts; the server
// action supplies the real implementations.

export type ReviewDeps = {
  // saves the decision and applies it to the lead, in one transaction
  decide: (ref: AttemptRef, decision: ReviewDecision, userId: string) => Promise<ReviewDecisionResult>;
  // wakes the review-lead run that is paused on the token
  completeToken: (waitTokenId: string, decision: ReviewDecision) => Promise<void>;
};

export type ReviewOutcome =
  // resumed is false when the decision is saved but the waiting run couldn't
  // be woken. It wakes by itself when the token times out, and acts on the
  // saved decision then.
  | { ok: true; decision: ReviewDecision; resumed: boolean }
  | {
      ok: false;
      reason:
        | "not_found"
        | "already_decided"
        | "expired"
        // the lead was re-enriched after the reviewer loaded the page
        | "changed";
    };

export async function decideReview(
  deps: ReviewDeps,
  input: { ref: AttemptRef; decision: ReviewDecision; userId: string },
): Promise<ReviewOutcome> {
  const result = await deps.decide(input.ref, input.decision, input.userId);

  if (result.outcome === "not_found") return { ok: false, reason: "not_found" };
  if (result.outcome === "stale") return { ok: false, reason: "changed" };
  if (result.outcome === "unavailable") {
    return { ok: false, reason: result.status === "expired" ? "expired" : "already_decided" };
  }

  // The decision is in the database from here on, whatever happens next. The
  // token carries it too, but the run reads the row, so completing the token
  // twice or with a stale payload can't change the outcome.
  try {
    await deps.completeToken(result.wait_token_id, result.status);
  } catch {
    return { ok: true, decision: result.status, resumed: false };
  }
  return { ok: true, decision: result.status, resumed: true };
}
