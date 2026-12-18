import { AlertTriangle, ArrowLeft, ExternalLink, Loader2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ClassificationBadge, NotificationBadge, StatusBadge } from "@/components/leads/badges";
import { LiveRefresh } from "@/components/leads/live-refresh";
import { ResendNotification } from "@/components/leads/resend-notification";
import {
  CompanySection,
  PersonSection,
  QualificationSection,
  Section,
  SourcesSection,
} from "@/components/leads/research-sections";
import { RetryControls } from "@/components/leads/retry-controls";
import { ReviewControls } from "@/components/leads/review-controls";
import { enrichmentSchema, enrichmentUsageSchema } from "@/lib/ai/schemas";
import { requireAdmin } from "@/lib/auth";
import { formatDateTime, formatDuration, hostnameOf, safeHref } from "@/lib/format";
import { getLeadDetails, type EnrichmentRunRow, type ReviewStatus } from "@/lib/leads/repository";
import { canResendNotification, isStalled } from "@/lib/leads/retry";

export const metadata: Metadata = { title: "Lead" };

const stageLabels: Record<EnrichmentRunRow["stage"], string> = {
  claimed: "Started",
  researching: "Researching",
  qualifying: "Qualifying",
  completed: "Finished",
  failed: "Failed",
  abandoned: "Superseded",
};

const researchLabels: Record<EnrichmentRunRow["person_status"], string> = {
  pending: "not run",
  completed: "done",
  failed: "failed",
  reused: "reused",
};

const reviewLabels: Record<ReviewStatus, string> = {
  pending: "Waiting for a decision",
  approved: "Approved",
  rejected: "Not a fit",
  expired: "Expired",
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] gap-3 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function Banner({
  tone,
  icon,
  title,
  children,
}: {
  tone: "info" | "warning" | "error";
  icon: React.ReactNode;
  title: string;
  children?: React.ReactNode;
}) {
  const tones = {
    info: "border-sky-200 bg-sky-50 text-sky-900",
    warning: "border-amber-200 bg-amber-50 text-amber-900",
    error: "border-red-200 bg-red-50 text-red-900",
  };
  return (
    <div role="status" className={`flex gap-3 rounded-lg border px-4 py-3 text-sm ${tones[tone]}`}>
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div className="min-w-0">
        <p className="font-medium">{title}</p>
        {children ? <div className="mt-0.5 opacity-90">{children}</div> : null}
      </div>
    </div>
  );
}

export default async function LeadPage({ params }: PageProps<"/leads/[id]">) {
  const { supabase } = await requireAdmin();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  // read as the signed-in user, so row level security decides what comes back
  const details = await getLeadDetails(supabase, id);
  if (!details) notFound();

  const { signup, runs, events, notifications, reviews } = details;
  const parsed = enrichmentSchema.safeParse(signup.enrichment);
  const enrichment = parsed.success ? parsed.data : null;

  const currentRun = runs.find(
    (run) => run.enrichment_version === signup.enrichment_version && run.enrichment_attempt === signup.enrichment_attempt,
  );
  // only this attempt's events: an abandoned attempt's progress isn't the lead's progress
  const currentEvents = events.filter(
    (event) => event.enrichment_version === signup.enrichment_version && event.enrichment_attempt === signup.enrichment_attempt,
  );
  const notification = notifications.find((item) => item.enrichment_version === signup.enrichment_version);
  const review = reviews.find(
    (item) => item.enrichment_version === signup.enrichment_version && item.enrichment_attempt === signup.enrichment_attempt,
  );
  const awaitingReview = review?.status === "pending" && signup.classification === "needs_review";
  const usage = enrichmentUsageSchema.safeParse(currentRun?.usage);
  const totals = usage.success
    ? [usage.data.person, usage.data.company, usage.data.qualification].reduce(
        (sum, part) => ({
          inputTokens: sum.inputTokens + (part?.inputTokens ?? 0),
          outputTokens: sum.outputTokens + (part?.outputTokens ?? 0),
        }),
        { inputTokens: 0, outputTokens: 0 },
      )
    : null;
  const searches = usage.success ? (usage.data.person?.searches ?? 0) + (usage.data.company?.searches ?? 0) : null;
  const exaCost = usage.success ? (usage.data.person?.exaCostDollars ?? 0) + (usage.data.company?.exaCostDollars ?? 0) : null;

  const stalled = isStalled(signup, new Date());
  const status = signup.enrichment_status;
  const website = safeHref(signup.company_website);
  const runUrl = safeHref(currentRun?.trigger_run_url);
  const sources = [...(enrichment?.person?.sources ?? []), ...(enrichment?.company?.sources ?? [])];
  // an earlier result stays on the row while a re-run is in flight, and after one fails
  const showingPrevious = enrichment !== null && (status === "pending" || status === "processing" || status === "failed");

  return (
    <div className="grid gap-6">
      <LiveRefresh signupId={signup.id} />

      <div>
        <Link href="/dashboard" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-3.5" aria-hidden />
          Leads
        </Link>
        <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold tracking-tight">{signup.full_name}</h1>
            <p className="mt-0.5 truncate text-sm text-muted-foreground">
              {signup.job_title ? `${signup.job_title} · ` : ""}
              {signup.company_name}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <StatusBadge status={status} stalled={stalled} />
              {signup.classification ? <ClassificationBadge classification={signup.classification} /> : null}
            </div>
          </div>
          <RetryControls
            signupId={signup.id}
            status={status}
            stalled={stalled}
            hasStoredResearch={Boolean(currentRun?.person_result || currentRun?.company_result)}
          />
        </div>
      </div>

      {status === "processing" ? (
        <Banner tone="info" icon={<Loader2 className="size-4 animate-spin" aria-hidden />} title="Enrichment in progress">
          This page updates on its own as each step finishes.
        </Banner>
      ) : null}
      {status === "pending" && !stalled ? (
        <Banner tone="info" icon={<Loader2 className="size-4 animate-spin" aria-hidden />} title="Waiting for enrichment to start">
          The database webhook hands new signups to Trigger.dev. This usually takes a few seconds.
        </Banner>
      ) : null}
      {status === "pending" && stalled ? (
        <Banner tone="warning" icon={<AlertTriangle className="size-4" aria-hidden />} title="Enrichment hasn't started">
          No run has picked this signup up. The webhook delivery may have been lost, or the run is still queued. You can
          start it by hand.
        </Banner>
      ) : null}
      {status === "failed" ? (
        <Banner tone="error" icon={<AlertTriangle className="size-4" aria-hidden />} title="Enrichment failed">
          {signup.enrichment_error ?? "No details were recorded."}
        </Banner>
      ) : null}
      {status === "partial" ? (
        <Banner tone="warning" icon={<AlertTriangle className="size-4" aria-hidden />} title="Partially enriched">
          {signup.enrichment_error ?? "One part of the research failed."} The part that succeeded is shown below and is
          kept if you retry. A partial result is never classified as hot.
        </Banner>
      ) : null}
      {showingPrevious ? (
        <p className="text-sm text-muted-foreground">
          {status === "failed"
            ? "Showing the result of the last enrichment that finished."
            : "Showing the result of the previous enrichment until the new one finishes."}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid min-w-0 content-start gap-6">
          {review && awaitingReview ? (
            <Section title="Review">
              <div className="grid gap-3">
                <p className="text-sm">
                  The agent didn&apos;t classify this lead on its own. Its run is paused until you decide, or until{" "}
                  {formatDateTime(review.expires_at)}.
                </p>
                {enrichment?.qualification && enrichment.qualification.classificationReasons.length > 0 ? (
                  <ul className="grid gap-1 text-sm text-muted-foreground">
                    {enrichment.qualification.classificationReasons.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                ) : null}
                <ReviewControls
                  signupId={signup.id}
                  version={signup.enrichment_version}
                  attempt={signup.enrichment_attempt}
                />
              </div>
            </Section>
          ) : null}

          {enrichment?.qualification ? <QualificationSection qualification={enrichment.qualification} /> : null}

          {enrichment?.person ? (
            <PersonSection person={enrichment.person} />
          ) : enrichment?.personError ? (
            <Section title="Person research">
              <p className="text-sm text-muted-foreground">Person research failed: {enrichment.personError}</p>
            </Section>
          ) : null}

          {enrichment?.company ? (
            <CompanySection company={enrichment.company} />
          ) : enrichment?.companyError ? (
            <Section title="Company research">
              <p className="text-sm text-muted-foreground">Company research failed: {enrichment.companyError}</p>
            </Section>
          ) : null}

          {enrichment ? <SourcesSection sources={sources} /> : null}

          {!enrichment && (status === "completed" || status === "partial") ? (
            <Section title="Research findings">
              <p className="text-sm text-muted-foreground">
                The stored result couldn&apos;t be read. Re-run the enrichment to replace it.
              </p>
            </Section>
          ) : null}

          {!enrichment && status !== "completed" && status !== "partial" ? (
            <Section title="Research findings">
              <p className="text-sm text-muted-foreground">
                {status === "failed"
                  ? "No research was stored for this lead."
                  : "Findings appear here once person and company research have finished."}
              </p>
            </Section>
          ) : null}
        </div>

        <aside className="grid content-start gap-6">
          <Section title="Signup">
            <dl>
              <Row label="Name">{signup.full_name}</Row>
              <Row label="Email">{signup.email}</Row>
              <Row label="Company">{signup.company_name}</Row>
              <Row label="Website">
                {website ? (
                  <a href={website} target="_blank" rel="noopener noreferrer nofollow" className="underline decoration-border underline-offset-4 hover:decoration-foreground">
                    {hostnameOf(website)}
                  </a>
                ) : (
                  <span className="text-muted-foreground">Not provided</span>
                )}
              </Row>
              <Row label="Signed up">{formatDateTime(signup.created_at)}</Row>
            </dl>
            <h3 className="mt-3 text-sm text-muted-foreground">What they want to achieve</h3>
            <p className="mt-1 text-sm break-words whitespace-pre-wrap">{signup.use_case}</p>
          </Section>

          <Section title="Activity">
            {currentEvents.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing has happened yet.</p>
            ) : (
              <ol className="grid gap-3">
                {currentEvents.map((event) => (
                  <li key={event.id} className="relative pl-4 text-sm">
                    <span
                      aria-hidden
                      className={`absolute top-1.5 left-0 size-1.5 rounded-full ${
                        event.type.endsWith("failed") ? "bg-red-500" : event.type === "completed" ? "bg-emerald-500" : "bg-neutral-400"
                      }`}
                    />
                    <p className="break-words">{event.message}</p>
                    <time dateTime={event.created_at} className="text-xs text-muted-foreground">
                      {formatDateTime(event.created_at)}
                    </time>
                  </li>
                ))}
              </ol>
            )}
          </Section>

          <Section title="Enrichment run">
            <dl>
              <Row label="Version">
                {signup.enrichment_version}
                <span className="text-muted-foreground"> · attempt {signup.enrichment_attempt}</span>
              </Row>
              <Row label="Run">
                {signup.trigger_run_id ? (
                  runUrl ? (
                    <a href={runUrl} target="_blank" rel="noopener noreferrer" className="font-mono text-xs underline decoration-border underline-offset-4 hover:decoration-foreground">
                      {signup.trigger_run_id}
                      <ExternalLink className="ml-1 inline size-3 align-[-1px] text-muted-foreground" aria-label="(opens Trigger.dev in a new tab)" />
                    </a>
                  ) : (
                    <span className="font-mono text-xs">{signup.trigger_run_id}</span>
                  )
                ) : (
                  <span className="text-muted-foreground">No run yet</span>
                )}
              </Row>
              {currentRun ? (
                <>
                  <Row label="Stage">{stageLabels[currentRun.stage]}</Row>
                  <Row label="Research">
                    person {researchLabels[currentRun.person_status]}, company {researchLabels[currentRun.company_status]}
                  </Row>
                  <Row label="Started">{formatDateTime(currentRun.started_at)}</Row>
                  {currentRun.finished_at ? (
                    <Row label="Took">{formatDuration(currentRun.started_at, currentRun.finished_at)}</Row>
                  ) : null}
                </>
              ) : null}
              {review ? (
                <Row label="Review">
                  {reviewLabels[review.status]}
                  {review.decided_at ? (
                    <span className="text-muted-foreground"> · {formatDateTime(review.decided_at)}</span>
                  ) : null}
                </Row>
              ) : null}
              {enrichment ? <Row label="Model">{enrichment.model}</Row> : null}
              {totals && totals.inputTokens + totals.outputTokens > 0 ? (
                <Row label="Tokens">
                  <span className="font-mono text-xs tabular-nums">
                    {totals.inputTokens.toLocaleString("en")} in · {totals.outputTokens.toLocaleString("en")} out
                  </span>
                </Row>
              ) : null}
              {searches ? (
                <Row label="Searches">
                  <span className="font-mono text-xs tabular-nums">
                    {searches}
                    {exaCost ? ` · $${exaCost.toFixed(3)} reported by Exa` : ""}
                  </span>
                </Row>
              ) : null}
            </dl>
          </Section>

          <Section title="Sales notification">
            {notification ? (
              <>
                <dl>
                  <Row label="Slack">
                    <NotificationBadge status={notification.status} />
                  </Row>
                  {notification.sent_at ? <Row label="Sent">{formatDateTime(notification.sent_at)}</Row> : null}
                  {notification.attempts > 0 ? <Row label="Attempts">{notification.attempts}</Row> : null}
                  {notification.error ? <Row label="Detail">{notification.error}</Row> : null}
                </dl>
                {canResendNotification(notification.status) ? (
                  <ResendNotification signupId={signup.id} status={notification.status} />
                ) : null}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                {awaitingReview
                  ? "Decided once someone reviews this lead."
                  : status === "completed" || status === "partial"
                  ? "Not sent. Only hot leads with a complete enrichment and enough evidence trigger an alert."
                  : status === "failed"
                    ? "Not sent. The enrichment failed."
                    : "Decided once enrichment finishes."}
              </p>
            )}
          </Section>

          {runs.length > 1 ? (
            <Section title="Enrichment history">
              <ol className="grid gap-3">
                {runs.map((run) => (
                  <li key={run.id} className="text-sm">
                    <p>
                      Version {run.enrichment_version}, attempt {run.enrichment_attempt}
                      <span className="text-muted-foreground"> · {stageLabels[run.stage].toLowerCase()}</span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatDateTime(run.started_at)} · person {researchLabels[run.person_status]}, company{" "}
                      {researchLabels[run.company_status]}
                    </p>
                    {run.error ? <p className="text-xs text-muted-foreground">{run.error}</p> : null}
                  </li>
                ))}
              </ol>
            </Section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
