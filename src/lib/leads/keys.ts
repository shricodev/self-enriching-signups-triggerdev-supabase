// Idempotency keys for everything an enrichment triggers.
//
// The version alone isn't enough: Trigger.dev keeps the key of a successful or
// cancelled run, so resuming the same version would hand back the old run.
// The attempt number makes every deliberate retry a new key, while a webhook
// redelivery or replay (always the row's own version and attempt) is not.

type Attempt = { signupId: string; version: number; attempt: number };

export const enrichmentKey = ({ signupId, version, attempt }: Attempt) =>
  `enrich-signup:${signupId}:v${version}:a${attempt}`;

export const researchKey = (kind: "person" | "company", { signupId, version, attempt }: Attempt) =>
  `research-${kind}:${signupId}:v${version}:a${attempt}`;

// One notification per version. Sending is claimed in the database, so this
// key only has to stop the same enrichment run triggering it twice.
export const notificationKey = ({ signupId, version, attempt }: Attempt) =>
  `notify-sales:${signupId}:v${version}:a${attempt}`;

// A needs_review result is handed to a person once per attempt.
export const reviewKey = ({ signupId, version, attempt }: Attempt) =>
  `review-lead:${signupId}:v${version}:a${attempt}`;

// The wait token a review is paused on. A retried review-lead run asks for
// this key again and gets the same token back, not a second one.
export const reviewTokenKey = ({ signupId, version, attempt }: Attempt) =>
  `review:${signupId}:v${version}:a${attempt}`;

export const signupTag = (signupId: string) => `signup:${signupId}`;
