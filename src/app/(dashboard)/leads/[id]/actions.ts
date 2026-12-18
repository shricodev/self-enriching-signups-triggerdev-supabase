"use server";

import { runs, wait } from "@trigger.dev/sdk";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth";
import {
  decideLeadReview,
  getSalesNotification,
  getSignup,
  releaseSalesNotification,
  requestEnrichmentRetry,
  type ReviewDecision,
} from "@/lib/leads/repository";
import {
  resendNotification,
  retryEnrichment,
  type ResendOutcome,
  type RetryMode,
  type RetryOutcome,
  type RunState,
} from "@/lib/leads/retry";
import { decideReview, type ReviewOutcome } from "@/lib/leads/review";
import { triggerEnrichment, triggerSalesNotification } from "@/lib/leads/trigger-enrichment";
import { createAdminClient } from "@/lib/supabase/admin";

const inputSchema = z.object({
  signupId: z.uuid(),
  mode: z.enum(["resume", "fresh"]),
  cancelActiveRun: z.boolean(),
});

export type RetryActionResult = RetryOutcome | { ok: false; reason: "unauthorized" | "invalid" };

async function getRunState(runId: string): Promise<RunState> {
  try {
    const run = await runs.retrieve(runId);
    return run.isCompleted ? "finished" : "active";
  } catch {
    // unreachable api, or a run from another environment
    return "unknown";
  }
}

// The one place the Next.js app triggers a task. A new signup never comes
// through here; that is always the database webhook.
export async function retryLeadEnrichment(input: {
  signupId: string;
  mode: RetryMode;
  cancelActiveRun: boolean;
}): Promise<RetryActionResult> {
  // server actions are public endpoints: check the caller every time, whatever the UI showed them
  const session = await getAdminSession();
  if (session.status !== "admin") return { ok: false, reason: "unauthorized" };

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };

  // the state functions are service-role only, so the write uses the secret
  // key, after the check above
  const db = createAdminClient();
  const result = await retryEnrichment(
    {
      getSignup: (signupId) => getSignup(db, signupId),
      getRunState,
      cancelRun: async (runId) => {
        await runs.cancel(runId);
      },
      requestRetry: (signupId, options) => requestEnrichmentRetry(db, signupId, options),
      triggerEnrichment: async (ref) => {
        await triggerEnrichment(ref);
      },
      now: () => new Date(),
    },
    parsed.data,
  );

  revalidatePath(`/leads/${parsed.data.signupId}`);
  return result;
}

export type ResendActionResult = ResendOutcome | { ok: false; reason: "unauthorized" | "invalid" };

// Sends the Slack alert for a lead whose notification is queued, failed or
// stuck. Never repeats research.
export async function resendLeadNotification(signupId: string): Promise<ResendActionResult> {
  const session = await getAdminSession();
  if (session.status !== "admin") return { ok: false, reason: "unauthorized" };

  const parsed = z.uuid().safeParse(signupId);
  if (!parsed.success) return { ok: false, reason: "invalid" };

  const db = createAdminClient();
  const result = await resendNotification(
    {
      getNotification: async (id) => {
        const signup = await getSignup(db, id);
        if (!signup) return null;
        const notification = await getSalesNotification(db, id, signup.enrichment_version);
        return notification
          ? { version: notification.enrichment_version, status: notification.status, runId: notification.trigger_run_id }
          : null;
      },
      getRunState,
      releaseNotification: (id, version, runId) => releaseSalesNotification(db, id, version, runId),
      triggerNotification: async (ref) => {
        await triggerSalesNotification(ref);
      },
    },
    parsed.data,
  );

  revalidatePath(`/leads/${parsed.data}`);
  return result;
}

const reviewInputSchema = z.object({
  signupId: z.uuid(),
  // the attempt the reviewer was looking at
  version: z.number().int().min(1),
  attempt: z.number().int().min(1),
  decision: z.enum(["approved", "rejected"]),
});

export type ReviewActionResult = ReviewOutcome | { ok: false; reason: "unauthorized" | "invalid" };

// A person's answer for a lead the agent asked about. The decision is saved
// first; completing the wait token only wakes the review-lead run, which reads
// the decision from the database.
export async function submitLeadReview(input: {
  signupId: string;
  version: number;
  attempt: number;
  decision: ReviewDecision;
}): Promise<ReviewActionResult> {
  const session = await getAdminSession();
  if (session.status !== "admin") return { ok: false, reason: "unauthorized" };

  const parsed = reviewInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };

  const { signupId, version, attempt, decision } = parsed.data;
  const db = createAdminClient();
  const result = await decideReview(
    {
      decide: (ref, choice, userId) => decideLeadReview(db, ref, choice, userId),
      completeToken: async (waitTokenId, choice) => {
        await wait.completeToken<{ decision: ReviewDecision }>(waitTokenId, { decision: choice });
      },
    },
    { ref: { signupId, version, attempt }, decision, userId: session.userId },
  );

  revalidatePath(`/leads/${signupId}`);
  return result;
}
