import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asRole, createTestDatabase, insertSignup } from "../support/database";

const tables = ["signups", "enrichment_runs", "enrichment_events", "sales_notifications"];

const serviceFunctions = [
  "public.claim_enrichment(gen_random_uuid(), 1, 1, 'run_x')",
  "public.complete_enrichment(gen_random_uuid(), 1, 1, 'run_x', 'completed', '{}', null, null, null, null, '{}', '{}', false)",
  "public.fail_enrichment(gen_random_uuid(), 1, 1, 'run_x', 'boom')",
  "public.request_enrichment_retry(gen_random_uuid(), true, false, 1, 1)",
  "public.claim_sales_notification(gen_random_uuid(), 1, 'slack', 'run_x')",
];

describe("access control", () => {
  let db: PGlite;
  let adminId: string;
  let otherId: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    const users = await db.query<{ id: string }>(
      `insert into auth.users (email) values ('admin@example.com'), ('someone@example.com') returning id`,
    );
    [adminId, otherId] = users.rows.map((row) => row.id);
    await db.query(`insert into private.dashboard_admins (user_id) values ($1)`, [adminId]);
    await insertSignup(db);
  });

  it.each(tables)("anon cannot read %s", async (table) => {
    await expect(asRole(db, "anon", null, () => db.query(`select * from public.${table}`))).rejects.toThrow(
      /permission denied/,
    );
  });

  it("anon cannot insert a signup directly", async () => {
    await expect(
      asRole(db, "anon", null, () =>
        db.query(
          `insert into public.signups (full_name, email, company_name, use_case) values ('a', 'a@example.com', 'c', 'u')`,
        ),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it.each(tables)("a signed-in user who is not an admin sees no rows in %s", async (table) => {
    const result = await asRole(db, "authenticated", otherId, () => db.query(`select * from public.${table}`));
    expect(result.rows).toHaveLength(0);
  });

  it("an admin can read signups", async () => {
    const result = await asRole(db, "authenticated", adminId, () => db.query(`select * from public.signups`));
    expect(result.rows).toHaveLength(1);
  });

  it("an admin still cannot write", async () => {
    await expect(
      asRole(db, "authenticated", adminId, () => db.query(`update public.signups set fit_score = 100`)),
    ).rejects.toThrow(/permission denied/);
  });

  it("is_admin reflects the allowlist", async () => {
    const check = (userId: string) =>
      asRole(db, "authenticated", userId, async () => {
        const result = await db.query<{ is_admin: boolean }>(`select public.is_admin()`);
        return result.rows[0].is_admin;
      });
    expect(await check(adminId)).toBe(true);
    expect(await check(otherId)).toBe(false);
  });

  it("an account that merely shares an admin's email is not an admin", async () => {
    const lookalike = await db.query<{ id: string }>(
      `insert into auth.users (email) values ('admin@example.com') returning id`,
    );
    const result = await asRole(db, "authenticated", lookalike.rows[0].id, () =>
      db.query<{ is_admin: boolean }>(`select public.is_admin()`),
    );
    expect(result.rows[0].is_admin).toBe(false);
  });

  it("the allowlist itself is not readable", async () => {
    await expect(
      asRole(db, "authenticated", adminId, () => db.query(`select * from private.dashboard_admins`)),
    ).rejects.toThrow(/permission denied/);
  });

  describe.each(["anon", "authenticated"] as const)("%s", (role) => {
    it.each(serviceFunctions)("cannot call %s", async (call) => {
      await expect(asRole(db, role, role === "anon" ? null : adminId, () => db.query(`select ${call}`))).rejects.toThrow(
        /permission denied/,
      );
    });
  });

  it("anon cannot call is_admin or get_lead_stats", async () => {
    await expect(asRole(db, "anon", null, () => db.query(`select public.is_admin()`))).rejects.toThrow(
      /permission denied/,
    );
    await expect(asRole(db, "anon", null, () => db.query(`select * from public.get_lead_stats()`))).rejects.toThrow(
      /permission denied/,
    );
  });

  it("lead stats are zero for a non-admin and real for an admin", async () => {
    const stats = (userId: string) =>
      asRole(db, "authenticated", userId, async () => {
        const result = await db.query<{ total: number }>(`select * from public.get_lead_stats()`);
        return Number(result.rows[0].total);
      });
    expect(await stats(otherId)).toBe(0);
    expect(await stats(adminId)).toBe(1);
  });

  it("service_role can use every state function", async () => {
    for (const call of serviceFunctions) {
      await expect(asRole(db, "service_role", null, () => db.query(`select ${call}`))).resolves.toBeDefined();
    }
  });
});
