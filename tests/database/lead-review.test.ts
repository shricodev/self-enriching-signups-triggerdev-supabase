import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asRole, createTestDatabase, getSignup, insertSignup, rpc } from "../support/database";

type Outcome = { outcome: string; [key: string]: unknown };

const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString();
const anHourAgo = () => new Date(Date.now() - 3_600_000).toISOString();

// a signup whose enrichment finished the way the test needs
async function enrichedSignup(db: PGlite, classification: string | null = "needs_review", status = "completed") {
  const id = await insertSignup(db);
  await rpc(db, `public.claim_enrichment($1, 1, 1, 'run_enrich')`, [id]);
  await rpc(
    db,
    `public.complete_enrichment($1, 1, 1, 'run_enrich', $2, '{"ok":true}', 'CTO', $3, $4, 'low', '{}', '{}', $5)`,
    [id, status, 70, classification, false],
  );
  return id;
}

const open = (db: PGlite, id: string, runId = "run_review", expiresAt = inAnHour(), attempt = 1) =>
  rpc<Outcome>(db, `public.open_lead_review($1, 1, $2, $3, 'waitpoint_1', $4)`, [id, attempt, runId, expiresAt]);

const decide = (db: PGlite, id: string, decision: string, userId: string | null = null, attempt = 1) =>
  rpc<Outcome>(db, `public.decide_lead_review($1, 1, $2, $3, $4)`, [id, attempt, decision, userId]);

const notifications = async (db: PGlite, id: string) =>
  (await db.query<{ status: string }>(`select status from public.sales_notifications where signup_id = $1`, [id])).rows;

describe("lead reviews", () => {
  let db: PGlite;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  describe("open_lead_review", () => {
    it("opens one review for a needs_review lead", async () => {
      const id = await enrichedSignup(db);

      const first = await open(db, id);
      expect(first).toMatchObject({ outcome: "opened", created: true });
      expect(first.review).toMatchObject({ status: "pending", wait_token_id: "waitpoint_1", trigger_run_id: "run_review" });
    });

    it("gives the same run its review back after a retry, without creating another", async () => {
      const id = await enrichedSignup(db);
      await open(db, id);

      expect(await open(db, id)).toMatchObject({ outcome: "opened", created: false });
    });

    it("turns away a second run while the first is waiting", async () => {
      const id = await enrichedSignup(db);
      await open(db, id);

      expect(await open(db, id, "run_other")).toEqual({ outcome: "in_progress" });
    });

    it("refuses a lead the agent classified on its own", async () => {
      const id = await enrichedSignup(db, "warm");

      expect(await open(db, id)).toEqual({ outcome: "stale" });
    });

    it("refuses a partial result, which should be retried instead", async () => {
      const id = await enrichedSignup(db, "needs_review", "partial");

      expect(await open(db, id)).toEqual({ outcome: "stale" });
    });

    it("refuses an attempt the signup is no longer on", async () => {
      const id = await enrichedSignup(db);

      expect(await open(db, id, "run_review", inAnHour(), 2)).toEqual({ outcome: "stale" });
    });
  });

  describe("decide_lead_review", () => {
    it("approving makes the lead hot and queues the sales alert in the same step", async () => {
      const id = await enrichedSignup(db);
      await open(db, id);

      expect(await decide(db, id, "approved")).toEqual({ outcome: "decided", status: "approved", wait_token_id: "waitpoint_1" });
      expect((await getSignup(db, id)).classification).toBe("hot");
      expect(await notifications(db, id)).toEqual([{ status: "pending" }]);
    });

    it("rejecting makes the lead cold and queues nothing", async () => {
      const id = await enrichedSignup(db);
      await open(db, id);

      expect(await decide(db, id, "rejected")).toMatchObject({ outcome: "decided", status: "rejected" });
      expect((await getSignup(db, id)).classification).toBe("cold");
      expect(await notifications(db, id)).toEqual([]);
    });

    it("only takes the first decision", async () => {
      const id = await enrichedSignup(db);
      await open(db, id);
      await decide(db, id, "rejected");

      // the lead is cold now, so the second click no longer matches a lead waiting for review
      expect(await decide(db, id, "approved")).toEqual({ outcome: "stale" });
      expect((await getSignup(db, id)).classification).toBe("cold");
      expect(await notifications(db, id)).toEqual([]);
    });

    it("refuses a review past its deadline, even before the run has marked it expired", async () => {
      const id = await enrichedSignup(db);
      await open(db, id, "run_review", anHourAgo());

      expect(await decide(db, id, "approved")).toEqual({ outcome: "unavailable", status: "expired" });
      expect((await getSignup(db, id)).classification).toBe("needs_review");
    });

    it("refuses a decision made on an attempt that has been replaced", async () => {
      const id = await enrichedSignup(db);
      await open(db, id);
      // a re-run from scratch moves the signup to version 2
      await rpc(db, `public.request_enrichment_retry($1, true, false, 1, 1)`, [id]);

      expect(await decide(db, id, "approved")).toEqual({ outcome: "stale" });
      expect(await notifications(db, id)).toEqual([]);
    });

    it("has nothing to decide when no review was opened", async () => {
      const id = await enrichedSignup(db);

      expect(await decide(db, id, "approved")).toEqual({ outcome: "not_found" });
    });

    it("accepts approve and reject only", async () => {
      const id = await enrichedSignup(db);
      await open(db, id);

      await expect(decide(db, id, "expired")).rejects.toThrow(/only accepts approved or rejected/);
    });
  });

  describe("access", () => {
    it("keeps both functions and the table away from signed-in users and anon", async () => {
      const id = await enrichedSignup(db);
      await open(db, id);

      for (const role of ["anon", "authenticated"] as const) {
        await asRole(db, role, null, async () => {
          await expect(decide(db, id, "approved")).rejects.toThrow(/permission denied/);
          await expect(open(db, id)).rejects.toThrow(/permission denied/);
          await expect(db.query(`update public.lead_reviews set status = 'approved'`)).rejects.toThrow(/permission denied/);
        });
      }
      expect((await getSignup(db, id)).classification).toBe("needs_review");
    });

    it("lets the service role decide", async () => {
      const id = await enrichedSignup(db);
      await asRole(db, "service_role", null, async () => {
        await open(db, id);
        expect(await decide(db, id, "approved")).toMatchObject({ outcome: "decided" });
      });
    });
  });
});
