import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

const root = path.resolve(import.meta.dirname, "../..");
const migrationsDir = path.join(root, "supabase/migrations");

// Real migrations on an in-memory Postgres. Good for the SQL functions, grants
// and policies. It has one connection, so it can't exercise lock contention.
export async function createTestDatabase() {
  const db = new PGlite();
  await db.exec(readFileSync(path.join(import.meta.dirname, "supabase-stubs.sql"), "utf8"));
  for (const file of readdirSync(migrationsDir).sort()) {
    await db.exec(readFileSync(path.join(migrationsDir, file), "utf8"));
  }
  return db;
}

type Role = "anon" | "authenticated" | "service_role";

export async function asRole<T>(db: PGlite, role: Role, userId: string | null, run: () => Promise<T>): Promise<T> {
  const claims = JSON.stringify(userId ? { sub: userId, role } : { role });
  await db.exec(`set role ${role}; select set_config('request.jwt.claims', '${claims}', false);`);
  try {
    return await run();
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claims', '', false);`);
  }
}

let signupCount = 0;

export async function insertSignup(db: PGlite, email = `lead-${++signupCount}@example.com`) {
  const result = await db.query<{ id: string }>(
    `insert into public.signups (full_name, email, company_name, use_case)
     values ('Ada Lovelace', $1, 'Example Co', 'background jobs')
     returning id`,
    [email],
  );
  return result.rows[0].id;
}

export async function rpc<T = Record<string, unknown>>(db: PGlite, sql: string, params: unknown[] = []): Promise<T> {
  const result = await db.query<{ result: T }>(`select ${sql} as result`, params);
  return result.rows[0].result;
}

export async function getSignup(db: PGlite, id: string) {
  const result = await db.query<Record<string, unknown>>(`select * from public.signups where id = $1`, [id]);
  return result.rows[0];
}
