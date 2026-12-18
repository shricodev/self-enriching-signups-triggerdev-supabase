import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { CompanyResearch, Enrichment, EnrichmentUsage, PersonResearch, Qualification } from "@/lib/ai/schemas";
import type { Database, Enums, Json, Tables } from "@/lib/supabase/database.types";

// Every database read and write the tasks and the dashboard make. Functions
// take the client so the caller decides whose permissions apply: the tasks
// pass the secret-key client, dashboard pages pass the signed-in user's.

export type Db = SupabaseClient<Database>;

export type SignupRow = Tables<"signups">;
export type EnrichmentRunRow = Tables<"enrichment_runs">;
type EnrichmentEventRow = Tables<"enrichment_events">;
export type SalesNotificationRow = Tables<"sales_notifications">;
export type LeadReviewRow = Tables<"lead_reviews">;
export type EnrichmentStatus = Enums<"enrichment_status">;
export type NotificationStatus = Enums<"notification_status">;
export type ReviewStatus = Enums<"review_status">;

export type AttemptRef = { signupId: string; version: number; attempt: number };

// Postgres errors can quote row values, so only the code and the operation
// name leave this module.
class DatabaseError extends Error {
  constructor(operation: string, code: string | undefined) {
    super(`database ${operation} failed${code ? ` (${code})` : ""}`);
    this.name = "DatabaseError";
  }
}

function check(operation: string, error: { code?: string } | null): void {
  if (error) throw new DatabaseError(operation, error.code);
}

const asJson = (value: unknown) => value as Json;

const outcomeSchema = z.looseObject({ outcome: z.string() });

// The state functions are ours and return the shapes typed below. Only the
// discriminant is checked here; the research they carry is parsed with its
// own schema by the caller before it is used.
function parseOutcome<T extends { outcome: string }>(operation: string, data: unknown): T {
  const result = outcomeSchema.safeParse(data);
  if (!result.success) throw new DatabaseError(operation, "unexpected response");
  return result.data as unknown as T;
}

export type ClaimResult =
  | { outcome: "claimed"; signup: SignupRow; run: EnrichmentRunRow }
  | { outcome: "already_done"; status: EnrichmentStatus }
  | { outcome: "in_progress" }
  | { outcome: "stale" }
  | { outcome: "not_found" };

export async function claimEnrichment(db: Db, ref: AttemptRef, runId: string, runUrl: string | null) {
  const { data, error } = await db.rpc("claim_enrichment", {
    p_signup_id: ref.signupId,
    p_version: ref.version,
    p_attempt: ref.attempt,
    p_run_id: runId,
    p_run_url: runUrl ?? undefined,
  });
  check("claim_enrichment", error);
  return parseOutcome<ClaimResult>("claim_enrichment", data);
}

const attemptFilter = (ref: AttemptRef) => ({
  signup_id: ref.signupId,
  enrichment_version: ref.version,
  enrichment_attempt: ref.attempt,
});

// Returns false when the attempt no longer belongs to this run: a manual retry
// abandoned it. The caller should stop instead of spending more on it.
export async function setEnrichmentStage(
  db: Db,
  ref: AttemptRef,
  runId: string,
  stage: Enums<"enrichment_stage">,
): Promise<boolean> {
  const { data, error } = await db
    .from("enrichment_runs")
    .update({ stage })
    .match({ ...attemptFilter(ref), trigger_run_id: runId })
    .neq("stage", "abandoned")
    .select("id");
  check("set stage", error);
  return (data?.length ?? 0) > 0;
}

type ResearchOutcome<T> = { status: "completed"; result: T } | { status: "failed"; error: string };

// Stored as soon as a branch finishes, so a later attempt can reuse it even if
// everything after this point fails.
export async function saveResearch(
  db: Db,
  ref: AttemptRef,
  runId: string,
  kind: "person" | "company",
  outcome: ResearchOutcome<PersonResearch | CompanyResearch>,
  usage: EnrichmentUsage,
) {
  const values =
    outcome.status === "completed"
      ? { status: "completed" as const, result: asJson(outcome.result), error: null }
      : { status: "failed" as const, result: null, error: outcome.error };

  const update =
    kind === "person"
      ? { person_status: values.status, person_result: values.result, person_error: values.error }
      : { company_status: values.status, company_result: values.result, company_error: values.error };

  const { error } = await db
    .from("enrichment_runs")
    .update({ ...update, usage: asJson(usage) })
    .match({ ...attemptFilter(ref), trigger_run_id: runId });
  // deliberately not limited to live attempts: research that finishes after a
  // manual retry abandoned the attempt is still worth keeping for the record
  check(`save ${kind} research`, error);
}

export async function recordEvent(db: Db, ref: AttemptRef, runId: string, type: string, message: string) {
  const { error } = await db.from("enrichment_events").insert({
    ...attemptFilter(ref),
    trigger_run_id: runId,
    type,
    message: message.slice(0, 500),
  });
  check("record event", error);
}

export type CompleteResult =
  | { outcome: "completed"; notification: NotificationStatus | null }
  | { outcome: "stale" };

export async function completeEnrichment(
  db: Db,
  ref: AttemptRef,
  runId: string,
  result: {
    status: "completed" | "partial";
    enrichment: Enrichment;
    jobTitle: string | null;
    qualification: Qualification | null;
    usage: EnrichmentUsage;
    notify: boolean;
    error: string | null;
  },
) {
  const { data, error } = await db.rpc("complete_enrichment", {
    p_signup_id: ref.signupId,
    p_version: ref.version,
    p_attempt: ref.attempt,
    p_run_id: runId,
    p_status: result.status,
    p_enrichment: asJson(result.enrichment),
    // the generated argument types leave out null, which these columns accept
    p_job_title: result.jobTitle as string,
    p_fit_score: (result.qualification?.score ?? null) as number,
    p_classification: (result.qualification?.classification ?? null) as Enums<"lead_classification">,
    p_research_confidence: (result.qualification?.confidence ?? null) as Enums<"research_confidence">,
    p_qualification: asJson(result.qualification),
    p_usage: asJson(result.usage),
    p_notify: result.notify,
    p_error: result.error ?? undefined,
  });
  check("complete_enrichment", error);
  return parseOutcome<CompleteResult>("complete_enrichment", data);
}

export async function failEnrichment(db: Db, ref: AttemptRef, runId: string, message: string) {
  const { data, error } = await db.rpc("fail_enrichment", {
    p_signup_id: ref.signupId,
    p_version: ref.version,
    p_attempt: ref.attempt,
    p_run_id: runId,
    p_error: message,
  });
  check("fail_enrichment", error);
  return parseOutcome<{ outcome: "failed" | "stale" }>("fail_enrichment", data);
}

export type RetryResult =
  | { outcome: "queued"; version: number; attempt: number }
  | { outcome: "in_progress" }
  // someone else retried between the caller's read and this call
  | { outcome: "changed" }
  | { outcome: "not_resumable" }
  | { outcome: "not_found" };

export async function requestEnrichmentRetry(
  db: Db,
  signupId: string,
  options: {
    fresh: boolean;
    takeover: boolean;
    // the attempt the caller looked at when it decided to retry
    expected: { version: number; attempt: number };
  },
) {
  const { data, error } = await db.rpc("request_enrichment_retry", {
    p_signup_id: signupId,
    p_fresh: options.fresh,
    p_takeover: options.takeover,
    p_expected_version: options.expected.version,
    p_expected_attempt: options.expected.attempt,
  });
  check("request_enrichment_retry", error);
  return parseOutcome<RetryResult>("request_enrichment_retry", data);
}

export async function getSignup(db: Db, signupId: string): Promise<SignupRow | null> {
  const { data, error } = await db.from("signups").select("*").eq("id", signupId).maybeSingle();
  check("get signup", error);
  return data;
}

export async function getSalesNotification(
  db: Db,
  signupId: string,
  version: number,
): Promise<SalesNotificationRow | null> {
  const { data, error } = await db
    .from("sales_notifications")
    .select("*")
    .match({ signup_id: signupId, enrichment_version: version, channel: "slack" })
    .maybeSingle();
  check("get notification", error);
  return data;
}

export type NotificationClaim =
  | { outcome: "claimed"; notification: SalesNotificationRow }
  | { outcome: "unavailable"; status: NotificationStatus }
  | { outcome: "not_found" };

export async function claimSalesNotification(db: Db, signupId: string, version: number, runId: string) {
  const { data, error } = await db.rpc("claim_sales_notification", {
    p_signup_id: signupId,
    p_version: version,
    p_channel: "slack",
    p_run_id: runId,
  });
  check("claim_sales_notification", error);
  return parseOutcome<NotificationClaim>("claim_sales_notification", data);
}

// Only the run that claimed the notification can settle it, and only while it
// is still marked as sending. Returns whether it changed anything.
export async function settleSalesNotification(
  db: Db,
  signupId: string,
  version: number,
  runId: string,
  result: { status: "sent" } | { status: "failed" | "skipped"; error: string },
): Promise<boolean> {
  const { data, error } = await db
    .from("sales_notifications")
    .update(
      result.status === "sent"
        ? { status: "sent", error: null, sent_at: new Date().toISOString() }
        : { status: result.status, error: result.error },
    )
    .match({
      signup_id: signupId,
      enrichment_version: version,
      channel: "slack",
      trigger_run_id: runId,
      status: "sending",
    })
    .select("id");
  check("settle notification", error);
  return (data?.length ?? 0) > 0;
}

// For a notification whose run died while it was marked as sending: nothing
// else can claim it until it is put back. The caller must have checked with
// Trigger.dev that the run holding it has ended.
export async function releaseSalesNotification(
  db: Db,
  signupId: string,
  version: number,
  runId: string,
): Promise<boolean> {
  return settleSalesNotification(db, signupId, version, runId, {
    status: "failed",
    error: "The run sending this alert ended before recording the result.",
  });
}

export type ReviewOpening =
  // created is false when the same run opens it again after a retry
  | { outcome: "opened"; created: boolean; review: LeadReviewRow }
  | { outcome: "in_progress" }
  | { outcome: "unavailable"; status: ReviewStatus }
  | { outcome: "stale" }
  | { outcome: "not_found" };

export async function openLeadReview(db: Db, ref: AttemptRef, runId: string, waitTokenId: string, expiresAt: Date) {
  const { data, error } = await db.rpc("open_lead_review", {
    p_signup_id: ref.signupId,
    p_version: ref.version,
    p_attempt: ref.attempt,
    p_run_id: runId,
    p_wait_token_id: waitTokenId,
    p_expires_at: expiresAt.toISOString(),
  });
  check("open_lead_review", error);
  return parseOutcome<ReviewOpening>("open_lead_review", data);
}

export type ReviewDecision = "approved" | "rejected";

export type ReviewDecisionResult =
  | { outcome: "decided"; status: ReviewDecision; wait_token_id: string }
  | { outcome: "unavailable"; status: ReviewStatus }
  // the lead was re-enriched after the reviewer loaded the page
  | { outcome: "stale" }
  | { outcome: "not_found" };

// Saves the decision and applies it to the lead in one transaction.
export async function decideLeadReview(db: Db, ref: AttemptRef, decision: ReviewDecision, userId: string) {
  const { data, error } = await db.rpc("decide_lead_review", {
    p_signup_id: ref.signupId,
    p_version: ref.version,
    p_attempt: ref.attempt,
    p_decision: decision,
    p_user_id: userId,
  });
  check("decide_lead_review", error);
  return parseOutcome<ReviewDecisionResult>("decide_lead_review", data);
}

const reviewFilter = (ref: AttemptRef) => ({
  signup_id: ref.signupId,
  enrichment_version: ref.version,
  enrichment_attempt: ref.attempt,
});

export async function getLeadReview(db: Db, ref: AttemptRef): Promise<LeadReviewRow | null> {
  const { data, error } = await db.from("lead_reviews").select("*").match(reviewFilter(ref)).maybeSingle();
  check("get lead review", error);
  return data;
}

// Only the run waiting on the review can expire it, and only while nobody has
// decided. Returns whether it changed anything.
export async function expireLeadReview(db: Db, ref: AttemptRef, runId: string): Promise<boolean> {
  const { data, error } = await db
    .from("lead_reviews")
    .update({ status: "expired" })
    .match({ ...reviewFilter(ref), trigger_run_id: runId, status: "pending" })
    .select("id");
  check("expire lead review", error);
  return (data?.length ?? 0) > 0;
}

// Dashboard reads. The enrichment JSONB is left out of the list on purpose: it
// is large, and the table doesn't show any of it.
const leadListColumns =
  "id, full_name, email, company_name, job_title, fit_score, classification, research_confidence, enrichment_status, enrichment_version, enrichment_attempt, trigger_run_id, created_at, updated_at" as const;

export type LeadListItem = Pick<
  SignupRow,
  | "id"
  | "full_name"
  | "email"
  | "company_name"
  | "job_title"
  | "fit_score"
  | "classification"
  | "research_confidence"
  | "enrichment_status"
  | "enrichment_version"
  | "enrichment_attempt"
  | "trigger_run_id"
  | "created_at"
  | "updated_at"
>;

const LEAD_LIST_LIMIT = 500;

export async function listLeads(db: Db): Promise<LeadListItem[]> {
  const { data, error } = await db
    .from("signups")
    .select(leadListColumns)
    .order("created_at", { ascending: false })
    .limit(LEAD_LIST_LIMIT);
  check("list leads", error);
  return data ?? [];
}

export async function getLeadListItem(db: Db, signupId: string): Promise<LeadListItem | null> {
  const { data, error } = await db.from("signups").select(leadListColumns).eq("id", signupId).maybeSingle();
  check("get lead", error);
  return data;
}

export type LeadStats = { total: number; hot: number; inProgress: number; averageScore: number | null };

export async function getLeadStats(db: Db): Promise<LeadStats> {
  const { data, error } = await db.rpc("get_lead_stats").single();
  check("get_lead_stats", error);
  return {
    total: Number(data?.total ?? 0),
    hot: Number(data?.hot ?? 0),
    inProgress: Number(data?.in_progress ?? 0),
    averageScore: data?.average_score === null || data?.average_score === undefined ? null : Number(data.average_score),
  };
}

export type LeadDetails = {
  signup: SignupRow;
  runs: EnrichmentRunRow[];
  events: EnrichmentEventRow[];
  notifications: SalesNotificationRow[];
  reviews: LeadReviewRow[];
};

export async function getLeadDetails(db: Db, signupId: string): Promise<LeadDetails | null> {
  const signup = await getSignup(db, signupId);
  if (!signup) return null;

  const [runs, events, notifications, reviews] = await Promise.all([
    db
      .from("enrichment_runs")
      .select("*")
      .eq("signup_id", signupId)
      .order("enrichment_version", { ascending: false })
      .order("enrichment_attempt", { ascending: false }),
    db.from("enrichment_events").select("*").eq("signup_id", signupId).order("id", { ascending: true }),
    db
      .from("sales_notifications")
      .select("*")
      .eq("signup_id", signupId)
      .order("enrichment_version", { ascending: false }),
    db.from("lead_reviews").select("*").eq("signup_id", signupId),
  ]);
  check("list enrichment runs", runs.error);
  check("list enrichment events", events.error);
  check("list notifications", notifications.error);
  check("list reviews", reviews.error);

  return {
    signup,
    runs: runs.data ?? [],
    events: events.data ?? [],
    notifications: notifications.data ?? [],
    reviews: reviews.data ?? [],
  };
}
