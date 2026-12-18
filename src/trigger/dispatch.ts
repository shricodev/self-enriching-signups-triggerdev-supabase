import { idempotencyKeys, tasks } from "@trigger.dev/sdk";
import { notificationKey, reviewKey, signupTag } from "@/lib/leads/keys";
import { getSalesNotification, getSignup, type AttemptRef, type Db } from "@/lib/leads/repository";
import { notifySales } from "./notify-sales";
import type { reviewLead } from "./review-lead";

export async function globalKey(key: string) {
  // the default scope ties a key to the triggering run; these have to hold
  // across runs, since a replayed webhook arrives as a different run
  return idempotencyKeys.create(key, { scope: "global" });
}

// Sends the alert for a notification row that is waiting. Called after the
// result is written, after a review is approved, and again whenever a finished
// attempt is re-entered, so a run that died between writing and triggering
// still gets its alert out.
export async function dispatchNotification(db: Db, ref: AttemptRef): Promise<boolean> {
  const notification = await getSalesNotification(db, ref.signupId, ref.version);
  if (!notification || (notification.status !== "pending" && notification.status !== "failed")) return false;

  await notifySales.trigger(
    { signupId: ref.signupId, version: ref.version },
    { idempotencyKey: await globalKey(notificationKey(ref)), tags: [signupTag(ref.signupId)] },
  );
  return true;
}

// Hands a lead the agent couldn't classify to a person. Safe to call again for
// the same attempt: the key returns the review run that already exists. The
// task is referred to by id because review-lead imports this file.
export async function dispatchReview(db: Db, ref: AttemptRef): Promise<boolean> {
  const signup = await getSignup(db, ref.signupId);
  if (
    !signup ||
    signup.classification !== "needs_review" ||
    // a partial result is retried, not reviewed
    signup.enrichment_status !== "completed" ||
    signup.enrichment_version !== ref.version ||
    signup.enrichment_attempt !== ref.attempt
  ) {
    return false;
  }

  await tasks.trigger<typeof reviewLead>("review-lead", ref, {
    idempotencyKey: await globalKey(reviewKey(ref)),
    tags: [signupTag(ref.signupId)],
  });
  return true;
}
