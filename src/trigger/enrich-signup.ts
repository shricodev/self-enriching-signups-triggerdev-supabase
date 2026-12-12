import { AbortTaskRunError, batch, idempotencyKeys, logger, metadata, schemaTask } from "@trigger.dev/sdk";
import { z } from "zod";
import { enrichmentConcurrency } from "@/config/research";
import { PermanentError } from "@/lib/ai/client";
import { evaluateFit } from "@/lib/ai/evaluate-fit";
import {
  companyResearchSchema,
  enrichmentUsageSchema,
  personResearchSchema,
  type CompanyResearch,
  type Enrichment,
  type EnrichmentUsage,
  type PersonResearch,
  type ResearchUsage,
} from "@/lib/ai/schemas";
import { getQualificationEnv, getTriggerDashboardUrl } from "@/lib/env";
import { getCompanyDomain, getEmailDomain, isPersonalEmailDomain } from "@/lib/leads/email";
import { notificationKey, researchKey, signupTag } from "@/lib/leads/keys";
import { buildQualification } from "@/lib/leads/qualification";
import {
  claimEnrichment,
  completeEnrichment,
  failEnrichment,
  getSalesNotification,
  recordEvent,
  saveResearch,
  setEnrichmentStage,
  type AttemptRef,
  type Db,
} from "@/lib/leads/repository";
import { shouldNotifySales } from "@/lib/leads/scoring";
import { createAdminClient } from "@/lib/supabase/admin";
import { notifySales } from "./notify-sales";
import { researchCompany } from "./research-company";
import { researchPerson } from "./research-person";

const payloadSchema = z.object({
  signupId: z.uuid(),
  version: z.number().int().min(1),
  attempt: z.number().int().min(1),
});
export type EnrichSignupPayload = z.infer<typeof payloadSchema>;

type ResearchResult<T> = { ok: true; research: T; usage: ResearchUsage } | { ok: false; error: string };

// Child task errors are our own short messages (see toModelError and
// describeExaError), but they cross a process boundary, so trust nothing.
function describeChildError(error: unknown): string {
  const message =
    error !== null && typeof error === "object" && "message" in error && typeof error.message === "string"
      ? error.message
      : "research task failed";
  return message.replace(/\s+/g, " ").slice(0, 200);
}

async function globalKey(key: string) {
  // the default scope ties a key to the triggering run; these have to hold
  // across runs, since a replayed webhook arrives as a different run
  return idempotencyKeys.create(key, { scope: "global" });
}

// Sends the alert for a notification row that is waiting. Called after the
// result is written, and again whenever a finished attempt is re-entered, so
// a run that died between writing and triggering still gets its alert out.
async function dispatchNotification(db: Db, ref: AttemptRef): Promise<boolean> {
  const notification = await getSalesNotification(db, ref.signupId, ref.version);
  if (!notification || (notification.status !== "pending" && notification.status !== "failed")) return false;

  await notifySales.trigger(
    { signupId: ref.signupId, version: ref.version },
    { idempotencyKey: await globalKey(notificationKey(ref)), tags: [signupTag(ref.signupId)] },
  );
  return true;
}

export const enrichSignup = schemaTask({
  id: "enrich-signup",
  schema: payloadSchema,
  concurrency: { total: enrichmentConcurrency.enrichments },
  // time spent waiting for the research tasks doesn't count towards this
  maxDuration: 300,
  retry: { maxAttempts: 3, minTimeoutInMs: 2_000, maxTimeoutInMs: 30_000, factor: 2, randomize: true },
  run: async (ref, { ctx }) => {
    const db = createAdminClient();
    const runId = ctx.run.id;
    const runUrl = `${getTriggerDashboardUrl()}/projects/v3/${ctx.project.ref}/runs/${runId}`;

    const claim = await claimEnrichment(db, ref, runId, runUrl);
    logger.info("claim", { outcome: claim.outcome, version: ref.version, attempt: ref.attempt });

    if (claim.outcome === "already_done") {
      // a replayed or redelivered webhook lands here: nothing is researched again
      const notificationQueued = await dispatchNotification(db, ref);
      return { outcome: claim.outcome, status: claim.status, notificationQueued };
    }
    if (claim.outcome !== "claimed") {
      // in_progress: another run owns it. stale: the signup moved on. not_found: it was deleted.
      return { outcome: claim.outcome };
    }

    const { signup, run } = claim;

    // the timeline is useful, but never worth failing an enrichment over
    const note = async (type: string, message: string) => {
      try {
        await recordEvent(db, ref, runId, type, message);
      } catch (error) {
        logger.warn("could not record event", { type, error: error instanceof Error ? error.message : "unknown" });
      }
    };

    const isFirstRunAttempt = ctx.attempt.number === 1;
    await note(
      isFirstRunAttempt ? "started" : "retried",
      isFirstRunAttempt
        ? `Enrichment started (version ${ref.version}, attempt ${ref.attempt})`
        : `Trigger.dev retried the run (run attempt ${ctx.attempt.number})`,
    );

    // research stored by this run before a retry, or carried over from an
    // earlier attempt of the same version, is used as it is
    const storedPerson = run.person_result ? personResearchSchema.safeParse(run.person_result) : null;
    const storedCompany = run.company_result ? companyResearchSchema.safeParse(run.company_result) : null;
    const storedUsage = enrichmentUsageSchema.safeParse(run.usage);

    let person: PersonResearch | null = storedPerson?.success ? storedPerson.data : null;
    let company: CompanyResearch | null = storedCompany?.success ? storedCompany.data : null;
    // A branch this attempt already recorded as failed stays failed. Only this
    // run writes "failed" to its own attempt row, so seeing it here means
    // Trigger.dev is retrying the run, and the research task has used up its
    // own retries. Running it again would start a new child run from scratch.
    let personError: string | null = run.person_status === "failed" ? (run.person_error ?? "research failed") : null;
    let companyError: string | null = run.company_status === "failed" ? (run.company_error ?? "research failed") : null;
    const usage: EnrichmentUsage = storedUsage.success
      ? storedUsage.data
      : { person: null, company: null, qualification: null };

    const needsPerson = person === null && personError === null;
    const needsCompany = company === null && companyError === null;
    if (!needsPerson && run.person_status === "reused") await note("person_reused", "Reused person research from an earlier attempt");
    if (!needsCompany && run.company_status === "reused") await note("company_reused", "Reused company research from an earlier attempt");

    if (needsPerson || needsCompany) {
      metadata.set("stage", "researching");
      await setEnrichmentStage(db, ref, runId, "researching");
      await note(
        "research_started",
        needsPerson && needsCompany
          ? "Started person and company research in parallel"
          : `Started ${needsPerson ? "person" : "company"} research`,
      );

      const emailDomain = getEmailDomain(signup.email);
      const companyDomain = getCompanyDomain({ email: signup.email, companyWebsite: signup.company_website });
      const tags = [signupTag(ref.signupId)];

      const personItem = {
        task: researchPerson,
        payload: {
          signupId: signup.id,
          fullName: signup.full_name,
          companyName: signup.company_name,
          companyDomain,
          usesPersonalEmail: emailDomain !== null && isPersonalEmailDomain(emailDomain),
          useCase: signup.use_case,
        },
        options: { idempotencyKey: await globalKey(researchKey("person", ref)), tags },
      };
      const companyItem = {
        task: researchCompany,
        payload: {
          signupId: signup.id,
          companyName: signup.company_name,
          companyDomain,
          companyWebsite: signup.company_website,
          useCase: signup.use_case,
        },
        options: { idempotencyKey: await globalKey(researchKey("company", ref)), tags },
      };

      let personResult: ResearchResult<PersonResearch> | null = null;
      let companyResult: ResearchResult<CompanyResearch> | null = null;

      // the run is checkpointed while it waits, so it holds no compute and no
      // concurrency slot until the children are done
      if (needsPerson && needsCompany) {
        const { runs } = await batch.triggerByTaskAndWait([personItem, companyItem]);
        const [personRun, companyRun] = runs;
        personResult = personRun.ok ? { ok: true, ...personRun.output } : { ok: false, error: describeChildError(personRun.error) };
        companyResult = companyRun.ok ? { ok: true, ...companyRun.output } : { ok: false, error: describeChildError(companyRun.error) };
      } else if (needsPerson) {
        const result = await researchPerson.triggerAndWait(personItem.payload, personItem.options);
        personResult = result.ok ? { ok: true, ...result.output } : { ok: false, error: describeChildError(result.error) };
      } else {
        // don't repeat person research when only the company branch is missing
        const result = await researchCompany.triggerAndWait(companyItem.payload, companyItem.options);
        companyResult = result.ok ? { ok: true, ...result.output } : { ok: false, error: describeChildError(result.error) };
      }

      // each branch is stored on its own, so one failing doesn't cost the other.
      // Both are stored here, after the wait: a run cancelled while it waits
      // never gets this far, and what its children found is not kept.
      if (personResult?.ok) {
        person = personResult.research;
        usage.person = personResult.usage;
        await saveResearch(db, ref, runId, "person", { status: "completed", result: person }, usage);
        await note("person_completed", `Person research finished (identity ${person.identity.status})`);
      } else if (personResult) {
        personError = personResult.error;
        await saveResearch(db, ref, runId, "person", { status: "failed", error: personError }, usage);
        await note("person_failed", `Person research failed: ${personError}`);
      }

      if (companyResult?.ok) {
        company = companyResult.research;
        usage.company = companyResult.usage;
        await saveResearch(db, ref, runId, "company", { status: "completed", result: company }, usage);
        await note("company_completed", `Company research finished (match ${company.match.status})`);
      } else if (companyResult) {
        companyError = companyResult.error;
        await saveResearch(db, ref, runId, "company", { status: "failed", error: companyError }, usage);
        await note("company_failed", `Company research failed: ${companyError}`);
      }
    }

    if (!person && !company) {
      const message = "Person and company research both failed";
      const failed = await failEnrichment(db, ref, runId, message);
      if (failed.outcome === "failed") await note("failed", message);
      return { outcome: "failed" as const };
    }

    metadata.set("stage", "qualifying");
    if (!(await setEnrichmentStage(db, ref, runId, "qualifying"))) {
      // a manual retry abandoned this attempt while the research ran. The
      // write-back would be refused anyway, so don't pay for the evaluation.
      logger.warn("stopping: the signup has moved on to a newer attempt");
      return { outcome: "stale" as const };
    }
    await note("qualifying", "Evaluating fit against the ideal customer profile");

    // if this throws, Trigger.dev retries the run and the research above is
    // picked up from the attempt row instead of being repeated
    let fit: Awaited<ReturnType<typeof evaluateFit>>;
    try {
      fit = await evaluateFit({ useCase: signup.use_case, person, company });
    } catch (error) {
      if (!(error instanceof PermanentError)) throw error;
      // a rejected key or a refusal: another run attempt gets the same answer.
      // The research stays on the attempt row, so a manual retry reuses it.
      const message = `Qualification failed: ${error.message}`;
      const failed = await failEnrichment(db, ref, runId, message);
      if (failed.outcome === "failed") await note("failed", message);
      throw new AbortTaskRunError(message);
    }
    usage.qualification = fit.usage;

    const isPartial = !person || !company;
    const qualification = buildQualification(fit.extraction, {
      signup: { useCase: signup.use_case, createdAt: signup.created_at },
      person,
      company,
      isPartial,
      hotThreshold: getQualificationEnv().HOT_LEAD_THRESHOLD,
    });

    const status = isPartial ? "partial" : "completed";
    const enrichment: Enrichment = {
      version: ref.version,
      person,
      company,
      qualification,
      personError,
      companyError,
      model: fit.modelId,
      completedAt: new Date().toISOString(),
    };

    const completed = await completeEnrichment(db, ref, runId, {
      status,
      enrichment,
      jobTitle: person?.jobTitle.value ?? null,
      qualification,
      usage,
      notify: shouldNotifySales({ classification: qualification.classification, status }),
      error: isPartial ? `${person ? "Company" : "Person"} research failed: ${personError ?? companyError}` : null,
    });

    if (completed.outcome === "stale") {
      // a manual retry superseded this run while it was working; its result is discarded
      logger.warn("enrichment result discarded: the signup has moved on to a newer attempt");
      return { outcome: "stale" as const };
    }

    metadata.set("stage", "completed");
    await note(
      status,
      `Enrichment ${status === "partial" ? "partially completed" : "completed"}: ${qualification.classification.replace("_", " ")}` +
        (qualification.score === null ? ", not enough evidence to score" : `, fit score ${qualification.score}`),
    );
    logger.info("enrichment finished", {
      status,
      classification: qualification.classification,
      score: qualification.score,
      coverage: qualification.coverage,
      confidence: qualification.confidence,
      notification: completed.notification,
      usage,
    });

    if (completed.notification === "skipped") {
      await note("notification_skipped", "Sales were already alerted about this lead in an earlier version");
    }
    const notificationQueued = await dispatchNotification(db, ref);
    if (notificationQueued) await note("notification_queued", "Queued a sales notification for a hot lead");

    return { outcome: status, classification: qualification.classification, score: qualification.score, notificationQueued };
  },
  // only reached once Trigger.dev has given up on the run. It is not called
  // for crashed or cancelled runs, which is why the dashboard can also recover
  // a signup by asking Trigger.dev what happened to its run.
  onFailure: async ({ payload, ctx, error }) => {
    const message = error instanceof Error ? error.message.replace(/\s+/g, " ").slice(0, 200) : "enrichment failed";
    await markFailed(payload, ctx.run.id, message);
  },
  // Only called when the run is cancelled while its code is executing. A run
  // cancelled while it waits on the research tasks is suspended and gets no
  // hook at all; that row stays "processing" until someone restarts the lead.
  onCancel: async ({ payload, ctx }) => {
    await markFailed(payload, ctx.run.id, "The run was cancelled in Trigger.dev before it finished.");
  },
});

// Guarded like every other write: it does nothing if this run no longer owns
// the attempt, or the attempt already finished.
async function markFailed(ref: AttemptRef, runId: string, message: string) {
  const db = createAdminClient();
  const failed = await failEnrichment(db, ref, runId, message);
  if (failed.outcome !== "failed") return;
  try {
    await recordEvent(db, ref, runId, "failed", `Enrichment failed: ${message}`);
  } catch {
    // the status is what matters; the timeline entry is a nicety
  }
}
