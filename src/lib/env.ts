import { z } from "zod";

// Each runtime validates only what it needs: the Next.js app never has to hold
// the Anthropic or Exa keys, and tasks never need the publishable key.

const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const required = z.string().trim().min(1);
const optional = z.preprocess(emptyToUndefined, z.string().trim().optional());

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

const taskSchema = z.object({
  NEXT_PUBLIC_APP_URL: z.preprocess(emptyToUndefined, z.url().default("http://localhost:3000")),
  ANTHROPIC_API_KEY: required,
  ANTHROPIC_MODEL: z.preprocess(emptyToUndefined, z.string().trim().default("claude-opus-5-5")),
  EXA_API_KEY: required,
  SLACK_WEBHOOK_URL: optional,
  HOT_LEAD_THRESHOLD: z.preprocess(emptyToUndefined, z.coerce.number().int().min(51).max(100).default(80)),
});

export function getTaskEnv() {
  return parse(taskSchema, process.env, "task");
}
