import { z } from "zod";

// What Supabase sends for a row change. Only the fields the handler acts on
// are validated; the rest of the row is free to change without breaking this.
const signupInsertEventSchema = z.object({
  type: z.literal("INSERT"),
  schema: z.literal("public"),
  table: z.literal("signups"),
  record: z.looseObject({
    id: z.uuid(),
    enrichment_status: z.string().optional(),
    enrichment_version: z.number().int().min(1).default(1),
    enrichment_attempt: z.number().int().min(1).default(1),
  }),
});

const anyDatabaseEventSchema = z.looseObject({
  type: z.string(),
  schema: z.string(),
  table: z.string(),
});

export type SignupInsertEvent =
  | { kind: "signup_inserted"; signupId: string; version: number; attempt: number }
  // a well-formed event we don't act on: another table, an update, a row that isn't waiting
  | { kind: "ignored"; reason: string }
  // not a database webhook payload at all, or a signups insert we can't read
  | { kind: "invalid"; reason: string };

export function parseSignupInsertEvent(event: unknown): SignupInsertEvent {
  const envelope = anyDatabaseEventSchema.safeParse(event);
  if (!envelope.success) {
    return { kind: "invalid", reason: "payload is not a database webhook event" };
  }

  const { type, schema, table } = envelope.data;
  // updates also hit this table, so only process inserts
  if (type !== "INSERT") return { kind: "ignored", reason: `${type} event` };
  if (schema !== "public" || table !== "signups") return { kind: "ignored", reason: `${schema}.${table}` };

  const parsed = signupInsertEventSchema.safeParse(event);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    return { kind: "invalid", reason: `unreadable signup record: ${fields}` };
  }

  const { record } = parsed.data;
  if (record.enrichment_status !== undefined && record.enrichment_status !== "pending") {
    return { kind: "ignored", reason: `row inserted as ${record.enrichment_status}` };
  }

  return {
    kind: "signup_inserted",
    signupId: record.id,
    version: record.enrichment_version,
    attempt: record.enrichment_attempt,
  };
}

// Kept next to the parser so the filter and the handler can't drift apart.
// The filter saves a run for irrelevant events; the parser is still the gate,
// because a filter that fails to evaluate lets the event through.
export const signupInsertFilter =
  "event.type == 'INSERT' && event.schema == 'public' && event.table == 'signups' && event.record.enrichment_status == 'pending'";
