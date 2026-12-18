import { z } from "zod";

// Each runtime validates only what it needs: the Next.js app never has to hold
// the Anthropic or Exa keys, and tasks never need the publishable key.

const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const required = z.string().trim().min(1);

function parse<T extends z.ZodType>(schema: T, values: Record<string, unknown>, scope: string): z.infer<T> {
  const result = schema.safeParse(values);
  if (result.success) return result.data;
  const missing = result.error.issues.map((issue) => issue.path.join(".")).join(", ");
  throw new Error(`Invalid ${scope} environment: ${missing}`);
}

const publicSchema = z.object({
  NEXT_PUBLIC_APP_URL: z.preprocess(emptyToUndefined, z.url().default("http://localhost:3000")),
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: required,
});

// NEXT_PUBLIC_ values are inlined at build time, which only works when each one
// is referenced by its full name.
export function getPublicEnv() {
  return parse(
    publicSchema,
    {
      NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
      NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    },
    "public",
  );
}

const databaseSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  SUPABASE_SECRET_KEY: required,
});

// Shared by the Next.js server and the tasks.
export function getDatabaseEnv() {
  return parse(databaseSchema, process.env, "database");
}

const aiSchema = z.object({
  ANTHROPIC_API_KEY: required,
  ANTHROPIC_MODEL: z.preprocess(emptyToUndefined, z.string().trim().default("claude-opus-5-5")),
  // prompts and model outputs on the run trace. Off unless asked for: they
  // contain the signup's name and company.
  AI_TRACE_CONTENT: z.preprocess(emptyToUndefined, z.stringbool().default(false)),
});

// research-person, research-company and the qualification step in enrich-signup
export function getAiEnv() {
  return parse(aiSchema, process.env, "ai");
}

const exaSchema = z.object({ EXA_API_KEY: required });

export function getExaEnv() {
  return parse(exaSchema, process.env, "exa");
}

const qualificationSchema = z.object({
  HOT_LEAD_THRESHOLD: z.preprocess(emptyToUndefined, z.coerce.number().int().min(51).max(100).default(80)),
});

export function getQualificationEnv() {
  return parse(qualificationSchema, process.env, "qualification");
}

const notificationSchema = z.object({
  NEXT_PUBLIC_APP_URL: z.preprocess(emptyToUndefined, z.url().default("http://localhost:3000")),
  // optional: without it notifications are recorded as skipped
  SLACK_WEBHOOK_URL: z.preprocess(emptyToUndefined, z.url().optional()),
});

export function getNotificationEnv() {
  return parse(notificationSchema, process.env, "notification");
}

const reviewSchema = z.object({
  // how long a needs_review lead waits for a person before the review expires
  REVIEW_TTL_HOURS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(720).default(72)),
});

export function getReviewEnv() {
  return parse(reviewSchema, process.env, "review");
}

// Base URL of the Trigger.dev dashboard, for run links. Only needs changing
// when self-hosting.
export function getTriggerDashboardUrl() {
  const value = process.env.TRIGGER_DASHBOARD_URL?.trim();
  return (value || "https://cloud.trigger.dev").replace(/\/+$/, "");
}
