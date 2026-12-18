import { logger, schemaTask, wait } from "@trigger.dev/sdk";
import { z } from "zod";
import { enrichmentSchema } from "@/lib/ai/schemas";
import { getNotificationEnv, getReviewEnv } from "@/lib/env";
import { reviewTokenKey } from "@/lib/leads/keys";
import {
  expireLeadReview,
  getLeadReview,
  getSignup,
  openLeadReview,
  recordEvent,
  type ReviewDecision,
} from "@/lib/leads/repository";
import { buildReviewRequest, sendSlackMessage } from "@/lib/notifications/slack";
import { createAdminClient } from "@/lib/supabase/admin";
import { dispatchNotification } from "./dispatch";

const payloadSchema = z.object({
  signupId: z.uuid(),
  version: z.number().int().min(1),
  attempt: z.number().int().min(1),
});

// When the agent ends on needs_review it asks a person instead of guessing.
// This run tells Slack, then pauses on a wait token until someone decides on
// the lead page or the review expires. A paused run uses no compute.
export const reviewLead = schemaTask({
  id: "review-lead",
  schema: payloadSchema,
  // time spent waiting for the decision doesn't count towards this
  maxDuration: 120,
  retry: { maxAttempts: 3, minTimeoutInMs: 2_000, maxTimeoutInMs: 30_000, factor: 2, randomize: true },
  run: async (ref, { ctx }) => {
    const db = createAdminClient();
    const runId = ctx.run.id;
    const expiresAt = new Date(Date.now() + getReviewEnv().REVIEW_TTL_HOURS * 3_600_000);

    // a retry of this run asks for the same key and gets the same token back
    const token = await wait.createToken({
      timeout: expiresAt,
      idempotencyKey: reviewTokenKey(ref),
    });

    const opened = await openLeadReview(db, ref, runId, token.id, expiresAt);

    if (opened.outcome === "unavailable" && opened.status === "approved") {
      // this run again after the decision: make sure the alert went out
      const notificationQueued = await dispatchNotification(db, ref);
      return { outcome: "approved" as const, notificationQueued };
    }
    if (opened.outcome !== "opened") {
      // in_progress: another run is waiting on it. unavailable: rejected or
      // expired. stale: the signup moved on. not_found: it was deleted.
      logger.info("review not opened", { outcome: opened.outcome });
      return { outcome: opened.outcome };
    }

    // the timeline is useful, but never worth failing a review over
    const note = async (type: string, message: string) => {
      try {
        await recordEvent(db, ref, runId, type, message);
      } catch (error) {
        logger.warn("could not record event", { type, error: error instanceof Error ? error.message : "unknown" });
      }
    };

    if (opened.created) {
      await note("review_requested", "The agent asked for a review instead of classifying this lead");
      await askInSlack(db, ref.signupId);
    }

    const result = await wait.forToken<{ decision: ReviewDecision }>(opened.review.wait_token_id);
    logger.info("resumed from the review wait", { timedOut: !result.ok });

    if (!result.ok) {
      // nobody decided before the deadline
      if (await expireLeadReview(db, ref, runId)) {
        await note("review_expired", "Nobody reviewed this lead in time. It stays as needs review");
        return { outcome: "expired" as const };
      }
      // a decision landed right at the deadline: carry on and act on it
    }

    // the database decides, the token only wakes the run
    const review = await getLeadReview(db, ref);

    if (review?.status === "approved") {
      const notificationQueued = await dispatchNotification(db, ref);
      await note(
        "review_approved",
        notificationQueued
          ? "A reviewer approved this lead. Queued the sales notification"
          : "A reviewer approved this lead",
      );
      return { outcome: "approved" as const, notificationQueued };
    }

    if (review?.status === "rejected") {
      await note("review_rejected", "A reviewer marked this lead as not a fit");
      return { outcome: "rejected" as const };
    }

    // The token was completed by something other than the lead page, and no
    // decision was saved. This run can't wait on a completed token again, so
    // the review is closed rather than left looking open.
    logger.warn("woken without a decision", { status: review?.status ?? "missing" });
    if (await expireLeadReview(db, ref, runId)) {
      await note("review_expired", "The review ended without a decision. It stays as needs review");
    }
    return { outcome: "expired" as const };
  },
});

// The ping is a convenience: the lead page shows the review either way, so a
// Slack problem is logged and never fails the run.
async function askInSlack(db: ReturnType<typeof createAdminClient>, signupId: string) {
  const env = getNotificationEnv();
  if (!env.SLACK_WEBHOOK_URL) {
    logger.info("review not announced: SLACK_WEBHOOK_URL is not set");
    return;
  }

  try {
    const signup = await getSignup(db, signupId);
    if (!signup) return;
    const enrichment = enrichmentSchema.safeParse(signup.enrichment);
    const qualification = enrichment.success ? enrichment.data.qualification : null;

    const delivery = await sendSlackMessage(
      env.SLACK_WEBHOOK_URL,
      buildReviewRequest({
        fullName: signup.full_name,
        companyName: signup.company_name,
        fitScore: qualification?.score ?? null,
        reasons: qualification?.classificationReasons ?? [],
        leadUrl: `${env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "")}/leads/${signup.id}`,
      }),
    );
    if (delivery.status !== "sent") logger.warn("review request not delivered to slack", { error: delivery.error });
  } catch (error) {
    logger.warn("review request not delivered to slack", { error: error instanceof Error ? error.message : "unknown" });
  }
}
