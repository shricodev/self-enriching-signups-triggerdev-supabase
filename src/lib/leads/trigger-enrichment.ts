import { idempotencyKeys, tasks } from "@trigger.dev/sdk";
import type { enrichSignup } from "@/trigger/enrich-signup";
import type { notifySales } from "@/trigger/notify-sales";
import { enrichmentKey, signupTag } from "./keys";
import type { AttemptRef } from "./repository";

// Used by the webhook subscriber and by manual retries. The task is referred
// to by id with a type-only import, so the Next.js bundle doesn't pull in the
// task code and everything it depends on.
export async function triggerEnrichment(ref: AttemptRef) {
  return tasks.trigger<typeof enrichSignup>("enrich-signup", ref, {
    // global: the key has to mean the same thing whichever run or request
    // uses it, since a replayed webhook arrives as a different run
    idempotencyKey: await idempotencyKeys.create(enrichmentKey(ref), { scope: "global" }),
    tags: [signupTag(ref.signupId)],
  });
}

// Manual resend only. An enrichment triggers its own alert with a key; this
// one has none, and relies on the notification row being claimed by one run.
export async function triggerSalesNotification(ref: { signupId: string; version: number }) {
  return tasks.trigger<typeof notifySales>("notify-sales", ref, { tags: [signupTag(ref.signupId)] });
}
