import { AbortTaskRunError, logger, schemaTask, wait } from "@trigger.dev/sdk";
import { z } from "zod";
import { enrichmentSchema } from "@/lib/ai/schemas";
import { getNotificationEnv } from "@/lib/env";
import {
  claimSalesNotification,
  getLeadReview,
  getSignup,
  recordEvent,
  settleSalesNotification,
} from "@/lib/leads/repository";
import { shouldNotifySales } from "@/lib/leads/scoring";
import { buildSalesAlert, sendSlackMessage } from "@/lib/notifications/slack";
import { createAdminClient } from "@/lib/supabase/admin";

const payloadSchema = z.object({
  signupId: z.uuid(),
  version: z.number().int().min(1),
});

// Sends the Slack alert for a hot lead and records what happened. It is its
// own task so that a Slack outage is retried here, without re-running research
// that already finished and was paid for.
export const notifySales = schemaTask({
  id: "notify-sales",
  schema: payloadSchema,
  maxDuration: 60,
  retry: { maxAttempts: 4, minTimeoutInMs: 5_000, maxTimeoutInMs: 60_000, factor: 2, randomize: true },
  run: async ({ signupId, version }, { ctx }) => {
    const db = createAdminClient();
    const runId = ctx.run.id;

    // the row was created together with the enrichment result. Claiming it is
    // what stops two runs (a replay, a duplicate trigger) from both sending.
    const claim = await claimSalesNotification(db, signupId, version, runId);
    if (claim.outcome !== "claimed") {
      logger.info("notification not claimed", claim.outcome === "unavailable" ? claim : { outcome: claim.outcome });
      return { outcome: claim.outcome };
    }

    const signup = await getSignup(db, signupId);

    // shows up in the lead's timeline, and is what makes an open lead page
    // refresh: only signups and enrichment_events are published to realtime
    const note = async (type: string, message: string) => {
      if (!signup || signup.enrichment_version !== version) return;
      try {
        await recordEvent(db, { signupId, version, attempt: signup.enrichment_attempt }, runId, type, message);
      } catch (error) {
        logger.warn("could not record event", { type, error: error instanceof Error ? error.message : "unknown" });
      }
    };

    const skip = async (reason: string) => {
      await settleSalesNotification(db, signupId, version, runId, { status: "skipped", error: reason });
      logger.info("notification skipped", { reason });
      await note("notification_skipped", `Sales notification skipped: ${reason}`);
      return { outcome: "skipped" as const, reason };
    };

    if (!signup) return skip("signup no longer exists");

    // the lead may have been re-enriched since this was queued
    const enrichment = enrichmentSchema.safeParse(signup.enrichment);
    const qualification = enrichment.success ? enrichment.data.qualification : null;
    // the agent's own verdict stays in the stored result; a person's approval is on the review
    const review = await getLeadReview(db, { signupId, version, attempt: signup.enrichment_attempt });
    const approvedInReview = review?.status === "approved";
    if (
      !enrichment.success ||
      !qualification ||
      (qualification.score === null && !approvedInReview) ||
      signup.enrichment_version !== version ||
      !shouldNotifySales({
        classification: qualification.classification,
        status: signup.enrichment_status,
        approvedInReview,
      })
    ) {
      return skip("lead no longer qualifies for a sales alert");
    }

    const env = getNotificationEnv();
    if (!env.SLACK_WEBHOOK_URL) return skip("SLACK_WEBHOOK_URL is not set");

    const jobTitle = enrichment.data.person?.jobTitle;
    const message = buildSalesAlert({
      fullName: signup.full_name,
      companyName: signup.company_name,
      // only a title a source states outright is presented to sales as the person's role
      jobTitle: jobTitle?.basis === "verified" ? jobTitle.value : null,
      fitScore: qualification.score,
      reviewed: approvedInReview,
      confidence: qualification.confidence,
      reasoning: qualification.reasoning,
      buyingSignals: qualification.buyingSignals.map((signal) =>
        signal.kind === "inferred" ? `${signal.signal} (inferred)` : signal.signal,
      ),
      recommendedNextStep: qualification.recommendedNextStep,
      leadUrl: `${env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "")}/leads/${signup.id}`,
    });

    const delivery = await sendSlackMessage(env.SLACK_WEBHOOK_URL, message);

    if (delivery.status === "sent") {
      // Slack has the message. From here on nothing may throw: a failed run
      // attempt would be retried, claim the row again and post a second time.
      // So the bookkeeping gets a few tries of its own and then gives up.
      for (let tries = 1; tries <= 3; tries += 1) {
        try {
          await settleSalesNotification(db, signupId, version, runId, { status: "sent" });
          logger.info("sales notification sent");
          await note("notification_sent", "Sales notification sent to Slack");
          return { outcome: "sent" as const, recorded: true };
        } catch (error) {
          logger.warn("sent, but could not record it", { tries, error: error instanceof Error ? error.message : "unknown" });
          if (tries < 3) await wait.for({ seconds: tries * 2 });
        }
      }
      // the row keeps saying "sending". Wrong, but it can't cause a duplicate.
      logger.error("sales notification was sent but is still marked as sending");
      return { outcome: "sent" as const, recorded: false };
    }

    if (delivery.status === "permanent") {
      await settleSalesNotification(db, signupId, version, runId, { status: "failed", error: delivery.error });
      await note("notification_failed", `Sales notification failed: ${delivery.error}`);
      // failing the run (rather than returning) releases its idempotency key,
      // so a later replay can try again once the webhook is fixed
      throw new AbortTaskRunError(delivery.error);
    }

    // the row stays "sending" under this run id, which lets the retry claim it again
    logger.warn("slack delivery failed, will retry", { error: delivery.error });
    if (delivery.retryAfterSeconds) {
      // Slack said when to come back. The normal backoff could use up every
      // attempt inside that window, so sit it out first (capped at five minutes).
      await wait.for({ seconds: Math.min(Math.ceil(delivery.retryAfterSeconds), 300) });
    }
    throw new Error(delivery.error);
  },
  onFailure: async ({ payload, ctx, error }) => {
    // retries ran out while the row was still "sending". A row this run
    // already settled is left alone, because the update only matches "sending".
    const message = error instanceof Error ? error.message.slice(0, 200) : "notification failed";
    const db = createAdminClient();
    const settled = await settleSalesNotification(db, payload.signupId, payload.version, ctx.run.id, {
      status: "failed",
      error: message,
    });
    // already settled by the run itself (and noted there)
    if (!settled) return;
    try {
      const signup = await getSignup(db, payload.signupId);
      if (signup && signup.enrichment_version === payload.version) {
        await recordEvent(
          db,
          { signupId: payload.signupId, version: payload.version, attempt: signup.enrichment_attempt },
          ctx.run.id,
          "notification_failed",
          `Sales notification failed: ${message}`,
        );
      }
    } catch {
      // the status is what matters; the timeline entry is a nicety
    }
  },
});
