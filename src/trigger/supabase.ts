import { AbortTaskRunError, logger, tags, webhook, webhooks } from "@trigger.dev/sdk";
import { signupTag } from "@/lib/leads/keys";
import { triggerEnrichment } from "@/lib/leads/trigger-enrichment";
import { parseSignupInsertEvent, signupInsertFilter } from "@/lib/leads/webhook";

// The URL Supabase delivers to. Trigger.dev hosts it; each environment (dev,
// staging, prod) gets its own URL and its own secret, which Supabase sends as
// an Authorization: Bearer header.
export const supabase = webhooks.endpoint.define({
  id: "supabase",
  source: webhooks.supabase(),
  description: "Database webhooks from the Supabase project",
});

export const signupInserted = webhook({
  id: "signup-inserted",
  endpoint: supabase,
  // updates also hit this table, so only process inserts. Deliveries that
  // don't match are recorded as filtered and never start a run.
  filter: signupInsertFilter,
  retry: { maxAttempts: 3 },
  onEvent: async ({ event }) => {
    // the filter narrows what arrives, but it isn't validation: the body is
    // still whatever the sender put in it
    const parsed = parseSignupInsertEvent(event);

    if (parsed.kind === "ignored") {
      logger.info("event ignored", { reason: parsed.reason });
      return;
    }
    if (parsed.kind === "invalid") {
      // retrying can't fix a malformed payload
      throw new AbortTaskRunError(`invalid supabase webhook payload: ${parsed.reason}`);
    }

    await tags.add(signupTag(parsed.signupId));

    // the row's own version and attempt make the key, so the same insert
    // delivered or replayed twice resolves to the same enrichment run
    const handle = await triggerEnrichment({
      signupId: parsed.signupId,
      version: parsed.version,
      attempt: parsed.attempt,
    });
    logger.info("enrichment triggered", { signupId: parsed.signupId, runId: handle.id });
  },
});
