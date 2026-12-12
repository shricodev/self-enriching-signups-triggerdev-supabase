import { idempotencyKeys, tasks } from "@trigger.dev/sdk";
import type { enrichSignup } from "@/trigger/enrich-signup";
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
