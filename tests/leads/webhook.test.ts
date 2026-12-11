import { describe, expect, it } from "vitest";
import { enrichmentKey, notificationKey, researchKey } from "@/lib/leads/keys";
import { parseSignupInsertEvent, signupInsertFilter } from "@/lib/leads/webhook";

const id = "4f6b2c1e-8a3d-4b7e-9c2f-1d5e6a7b8c9d";

const insertEvent = (record: Record<string, unknown> = {}, overrides: Record<string, unknown> = {}) => ({
  type: "INSERT",
  schema: "public",
  table: "signups",
  record: {
    id,
    full_name: "Ada Lovelace",
    email: "ada@example.com",
    enrichment_status: "pending",
    enrichment_version: 1,
    enrichment_attempt: 1,
    ...record,
  },
  old_record: null,
  ...overrides,
});

describe("parseSignupInsertEvent", () => {
  it("accepts an insert into public.signups", () => {
    expect(parseSignupInsertEvent(insertEvent())).toEqual({
      kind: "signup_inserted",
      signupId: id,
      version: 1,
      attempt: 1,
    });
  });

  it("defaults version and attempt when the row omits them", () => {
    const event = insertEvent();
    delete (event.record as Record<string, unknown>).enrichment_version;
    delete (event.record as Record<string, unknown>).enrichment_attempt;
    expect(parseSignupInsertEvent(event)).toMatchObject({ kind: "signup_inserted", version: 1, attempt: 1 });
  });

  it("survives columns it doesn't know about", () => {
    expect(parseSignupInsertEvent(insertEvent({ some_new_column: { nested: true } })).kind).toBe("signup_inserted");
  });

  it.each([
    ["an update", { type: "UPDATE" }],
    ["a delete", { type: "DELETE", record: null }],
    ["another table", { table: "enrichment_runs" }],
    ["another schema", { schema: "auth" }],
  ])("ignores %s", (_label, overrides) => {
    expect(parseSignupInsertEvent(insertEvent({}, overrides)).kind).toBe("ignored");
  });

  it("ignores a row that was inserted already enriched", () => {
    expect(parseSignupInsertEvent(insertEvent({ enrichment_status: "completed" }))).toEqual({
      kind: "ignored",
      reason: "row inserted as completed",
    });
  });

  it.each([
    ["null", null],
    ["a string", "INSERT"],
    ["an empty object", {}],
    ["an array", []],
    ["an insert without a record", { type: "INSERT", schema: "public", table: "signups" }],
    ["a record without an id", insertEvent({ id: undefined })],
    ["a record with a malformed id", insertEvent({ id: "1; drop table signups" })],
    ["a non-numeric version", insertEvent({ enrichment_version: "2" })],
    ["a version below 1", insertEvent({ enrichment_version: 0 })],
  ])("rejects %s as invalid", (_label, event) => {
    expect(parseSignupInsertEvent(event).kind).toBe("invalid");
  });

  it("filters on the same things the parser checks", () => {
    expect(signupInsertFilter).toContain("event.type == 'INSERT'");
    expect(signupInsertFilter).toContain("event.schema == 'public'");
    expect(signupInsertFilter).toContain("event.table == 'signups'");
    expect(signupInsertFilter).toContain("event.record.enrichment_status == 'pending'");
  });
});

describe("idempotency keys", () => {
  const attempt = { signupId: id, version: 1, attempt: 1 };

  it("is stable for the same signup, version and attempt", () => {
    expect(enrichmentKey(attempt)).toBe(enrichmentKey({ ...attempt }));
    expect(enrichmentKey(attempt)).toBe(`enrich-signup:${id}:v1:a1`);
  });

  it("changes when the attempt or the version changes", () => {
    const keys = new Set([
      enrichmentKey(attempt),
      enrichmentKey({ ...attempt, attempt: 2 }),
      enrichmentKey({ ...attempt, version: 2 }),
      enrichmentKey({ ...attempt, signupId: "another" }),
    ]);
    expect(keys.size).toBe(4);
  });

  it("keeps person, company and notification keys apart", () => {
    const keys = new Set([
      enrichmentKey(attempt),
      researchKey("person", attempt),
      researchKey("company", attempt),
      notificationKey(attempt),
    ]);
    expect(keys.size).toBe(4);
  });

  it("gives a resumed attempt new research keys", () => {
    expect(researchKey("person", attempt)).not.toBe(researchKey("person", { ...attempt, attempt: 2 }));
  });
});
