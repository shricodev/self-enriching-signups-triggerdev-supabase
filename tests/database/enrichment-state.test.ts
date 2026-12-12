import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase, getSignup, insertSignup, rpc } from "../support/database";

type Outcome = { outcome: string; [key: string]: unknown };

const claim = (db: PGlite, id: string, version: number, attempt: number, runId: string) =>
  rpc<Outcome>(db, `public.claim_enrichment($1, $2, $3, $4)`, [id, version, attempt, runId]);

const complete = (
  db: PGlite,
  id: string,
  version: number,
  attempt: number,
  runId: string,
  options: { status?: string; notify?: boolean; classification?: string | null; score?: number | null } = {},
) =>
  rpc<Outcome>(
    db,
    `public.complete_enrichment($1, $2, $3, $4, $5, '{"ok":true}', 'CTO', $6, $7, 'high', '{}', '{}', $8)`,
    [
      id,
      version,
      attempt,
      runId,
      options.status ?? "completed",
      options.score === undefined ? 90 : options.score,
      options.classification === undefined ? "hot" : options.classification,
      options.notify ?? false,
    ],
  );

const fail = (db: PGlite, id: string, version: number, attempt: number, runId: string) =>
  rpc<Outcome>(db, `public.fail_enrichment($1, $2, $3, $4, 'research failed')`, [id, version, attempt, runId]);

// expects the attempt the signup is on right now, unless the test says otherwise
async function retry(
  db: PGlite,
  id: string,
  fresh: boolean,
  takeover = false,
  expected?: { version: number; attempt: number },
) {
  const seen =
    expected ??
    (
      await db.query<{ version: number; attempt: number }>(
        `select enrichment_version as version, enrichment_attempt as attempt from public.signups where id = $1`,
        [id],
      )
    ).rows[0] ?? { version: 1, attempt: 1 };
  return rpc<Outcome>(db, `public.request_enrichment_retry($1, $2, $3, $4, $5)`, [
    id,
    fresh,
    takeover,
    seen.version,
    seen.attempt,
  ]);
}

describe("enrichment state transitions", () => {
  let db: PGlite;
  let id: string;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  beforeEach(async () => {
    id = await insertSignup(db);
  });

  describe("claim_enrichment", () => {
    it("claims a pending signup and creates the attempt row", async () => {
      const result = await claim(db, id, 1, 1, "run_a");
      expect(result.outcome).toBe("claimed");

      const signup = await getSignup(db, id);
      expect(signup.enrichment_status).toBe("processing");
      expect(signup.trigger_run_id).toBe("run_a");

      const runs = await db.query(`select * from public.enrichment_runs where signup_id = $1`, [id]);
      expect(runs.rows).toHaveLength(1);
    });

    it("refuses a second run while the first holds the attempt", async () => {
      await claim(db, id, 1, 1, "run_a");
      expect((await claim(db, id, 1, 1, "run_b")).outcome).toBe("in_progress");
      expect((await getSignup(db, id)).trigger_run_id).toBe("run_a");
    });

    it("lets the same run back in after a task retry without a second attempt row", async () => {
      await claim(db, id, 1, 1, "run_a");
      await db.query(
        `update public.enrichment_runs set company_status = 'completed', company_result = '{"name":"Example Co"}' where signup_id = $1`,
        [id],
      );

      const again = await claim(db, id, 1, 1, "run_a");
      expect(again.outcome).toBe("claimed");
      expect((again.run as Record<string, unknown>).company_status).toBe("completed");

      const runs = await db.query(`select * from public.enrichment_runs where signup_id = $1`, [id]);
      expect(runs.rows).toHaveLength(1);
    });

    it("is a no-op for a replay after the attempt finished", async () => {
      await claim(db, id, 1, 1, "run_a");
      await complete(db, id, 1, 1, "run_a");

      const replay = await claim(db, id, 1, 1, "run_replay");
      expect(replay.outcome).toBe("already_done");
      expect((await getSignup(db, id)).trigger_run_id).toBe("run_a");
    });

    it("reports a failed attempt as already done rather than restarting it", async () => {
      await claim(db, id, 1, 1, "run_a");
      await fail(db, id, 1, 1, "run_a");
      expect((await claim(db, id, 1, 1, "run_b")).outcome).toBe("already_done");
    });

    it("rejects an old version or attempt", async () => {
      await claim(db, id, 1, 1, "run_a");
      await fail(db, id, 1, 1, "run_a");
      await retry(db, id, false);

      expect((await claim(db, id, 1, 1, "run_late")).outcome).toBe("stale");
      expect((await claim(db, id, 1, 2, "run_b")).outcome).toBe("claimed");
    });

    it("returns not_found for a deleted signup", async () => {
      await db.query(`delete from public.signups where id = $1`, [id]);
      expect((await claim(db, id, 1, 1, "run_a")).outcome).toBe("not_found");
    });
  });

  describe("complete_enrichment", () => {
    it("writes the result back for the run that owns the attempt", async () => {
      await claim(db, id, 1, 1, "run_a");
      expect((await complete(db, id, 1, 1, "run_a")).outcome).toBe("completed");

      const signup = await getSignup(db, id);
      expect(signup).toMatchObject({
        enrichment_status: "completed",
        fit_score: 90,
        classification: "hot",
        job_title: "CTO",
      });
      expect(signup.enriched_at).not.toBeNull();
    });

    it("ignores a run that no longer owns the attempt", async () => {
      await claim(db, id, 1, 1, "run_a");
      expect((await complete(db, id, 1, 1, "run_other")).outcome).toBe("stale");
      expect((await getSignup(db, id)).enrichment_status).toBe("processing");
    });

    it("drops a late result from a superseded attempt", async () => {
      await claim(db, id, 1, 1, "run_a");
      await retry(db, id, true, true);
      await claim(db, id, 2, 1, "run_b");

      expect((await complete(db, id, 1, 1, "run_a", { notify: true })).outcome).toBe("stale");

      const signup = await getSignup(db, id);
      expect(signup.enrichment_status).toBe("processing");
      expect(signup.fit_score).toBeNull();
      const notifications = await db.query(`select * from public.sales_notifications where signup_id = $1`, [id]);
      expect(notifications.rows).toHaveLength(0);
    });

    it("accepts a null score for a lead that needs review", async () => {
      await claim(db, id, 1, 1, "run_a");
      await complete(db, id, 1, 1, "run_a", { score: null, classification: "needs_review" });
      expect((await getSignup(db, id)).fit_score).toBeNull();
    });

    it("rejects statuses other than completed or partial", async () => {
      await claim(db, id, 1, 1, "run_a");
      await expect(complete(db, id, 1, 1, "run_a", { status: "failed" })).rejects.toThrow(/only accepts/);
    });

    it("creates the notification in the same call when asked to notify", async () => {
      await claim(db, id, 1, 1, "run_a");
      const result = await complete(db, id, 1, 1, "run_a", { notify: true });
      expect(result.notification).toBe("pending");
    });

    it("creates no notification when not asked to", async () => {
      await claim(db, id, 1, 1, "run_a");
      const result = await complete(db, id, 1, 1, "run_a", { notify: false });
      expect(result.notification).toBeNull();
    });

    it("skips the alert when an earlier version was already sent", async () => {
      await claim(db, id, 1, 1, "run_a");
      await complete(db, id, 1, 1, "run_a", { notify: true });
      await db.query(`update public.sales_notifications set status = 'sent' where signup_id = $1`, [id]);

      await retry(db, id, true);
      await claim(db, id, 2, 1, "run_b");
      const result = await complete(db, id, 2, 1, "run_b", { notify: true });

      expect(result.notification).toBe("skipped");
    });
  });

  describe("fail_enrichment", () => {
    it("marks the owning attempt failed", async () => {
      await claim(db, id, 1, 1, "run_a");
      expect((await fail(db, id, 1, 1, "run_a")).outcome).toBe("failed");
      expect(await getSignup(db, id)).toMatchObject({
        enrichment_status: "failed",
        enrichment_error: "research failed",
      });
    });

    it("cannot overwrite a completed attempt", async () => {
      await claim(db, id, 1, 1, "run_a");
      await complete(db, id, 1, 1, "run_a");
      expect((await fail(db, id, 1, 1, "run_a")).outcome).toBe("stale");
      expect((await getSignup(db, id)).enrichment_status).toBe("completed");
    });

    it("cannot fail a newer attempt that hasn't been claimed yet", async () => {
      await claim(db, id, 1, 1, "run_a");
      await retry(db, id, false, true);
      expect((await fail(db, id, 1, 1, "run_a")).outcome).toBe("stale");
      expect((await getSignup(db, id)).enrichment_status).toBe("pending");
    });
  });

  describe("request_enrichment_retry", () => {
    it("resumes a failed attempt on the same version", async () => {
      await claim(db, id, 1, 1, "run_a");
      await fail(db, id, 1, 1, "run_a");

      expect(await retry(db, id, false)).toEqual({ outcome: "queued", version: 1, attempt: 2 });
      expect(await getSignup(db, id)).toMatchObject({
        enrichment_status: "pending",
        trigger_run_id: null,
        enrichment_error: null,
      });
    });

    it("carries finished research into the resumed attempt and nothing else", async () => {
      await claim(db, id, 1, 1, "run_a");
      await db.query(
        `update public.enrichment_runs
         set company_status = 'completed', company_result = '{"name":"Example Co"}',
             person_status = 'failed', person_error = 'exa rate limited'
         where signup_id = $1`,
        [id],
      );
      await fail(db, id, 1, 1, "run_a");
      await retry(db, id, false);

      const resumed = await claim(db, id, 1, 2, "run_b");
      expect(resumed.run).toMatchObject({
        company_status: "reused",
        company_result: { name: "Example Co" },
        person_status: "pending",
        person_result: null,
      });
    });

    it("reuses research from the last attempt that actually ran", async () => {
      await claim(db, id, 1, 1, "run_a");
      await db.query(
        `update public.enrichment_runs set person_status = 'completed', person_result = '{"title":"CTO"}' where signup_id = $1`,
        [id],
      );
      await fail(db, id, 1, 1, "run_a");
      await retry(db, id, false);
      // attempt 2 never claims (its run was lost), so a takeover moves on to attempt 3
      await retry(db, id, false, true);

      const third = await claim(db, id, 1, 3, "run_c");
      expect(third.run).toMatchObject({ person_status: "reused", person_result: { title: "CTO" } });
    });

    it("starts a new version for fresh research and does not reuse old results", async () => {
      await claim(db, id, 1, 1, "run_a");
      await db.query(
        `update public.enrichment_runs set person_status = 'completed', person_result = '{"title":"CTO"}' where signup_id = $1`,
        [id],
      );
      await complete(db, id, 1, 1, "run_a");

      expect(await retry(db, id, true)).toEqual({ outcome: "queued", version: 2, attempt: 1 });
      const fresh = await claim(db, id, 2, 1, "run_b");
      expect(fresh.run).toMatchObject({ person_status: "pending", person_result: null });
    });

    it("won't resume a completed signup", async () => {
      await claim(db, id, 1, 1, "run_a");
      await complete(db, id, 1, 1, "run_a");
      expect((await retry(db, id, false)).outcome).toBe("not_resumable");
    });

    it("resumes a partial signup", async () => {
      await claim(db, id, 1, 1, "run_a");
      await complete(db, id, 1, 1, "run_a", { status: "partial", classification: "needs_review", score: null });
      expect((await retry(db, id, false)).outcome).toBe("queued");
    });

    it("refuses while a run is in progress unless told it is a takeover", async () => {
      expect((await retry(db, id, false)).outcome).toBe("in_progress");

      await claim(db, id, 1, 1, "run_a");
      expect((await retry(db, id, false)).outcome).toBe("in_progress");
      expect((await retry(db, id, false, true)).outcome).toBe("queued");

      const abandoned = await db.query<{ stage: string }>(
        `select stage from public.enrichment_runs where signup_id = $1 and enrichment_attempt = 1`,
        [id],
      );
      expect(abandoned.rows[0].stage).toBe("abandoned");
    });

    it("refuses a takeover decided on an attempt that has since been replaced", async () => {
      // two people look at the same crashed run and both press restart
      await claim(db, id, 1, 1, "run_a");
      const seen = { version: 1, attempt: 1 };

      expect(await retry(db, id, false, true, seen)).toEqual({ outcome: "queued", version: 1, attempt: 2 });
      await claim(db, id, 1, 2, "run_b");

      expect((await retry(db, id, false, true, seen)).outcome).toBe("changed");
      // the run that picked up the first retry is left alone
      expect(await getSignup(db, id)).toMatchObject({
        enrichment_status: "processing",
        enrichment_attempt: 2,
        trigger_run_id: "run_b",
      });
    });

    it("refuses a fresh run requested against an older version", async () => {
      await claim(db, id, 1, 1, "run_a");
      await complete(db, id, 1, 1, "run_a");
      const seen = { version: 1, attempt: 1 };

      expect((await retry(db, id, true, false, seen)).outcome).toBe("queued");
      expect((await retry(db, id, true, true, seen)).outcome).toBe("changed");
      expect((await getSignup(db, id)).enrichment_version).toBe(2);
    });
  });

  describe("claim_sales_notification", () => {
    const claimNotification = (runId: string) =>
      rpc<Outcome>(db, `public.claim_sales_notification($1, 1, 'slack', $2)`, [id, runId]);

    beforeEach(async () => {
      await claim(db, id, 1, 1, "run_a");
      await complete(db, id, 1, 1, "run_a", { notify: true });
    });

    it("hands the notification to one run", async () => {
      expect((await claimNotification("notify_a")).outcome).toBe("claimed");
      expect(await claimNotification("notify_b")).toEqual({ outcome: "unavailable", status: "sending" });
    });

    it("lets the holder claim again on its own retry and counts attempts", async () => {
      await claimNotification("notify_a");
      const again = await claimNotification("notify_a");
      expect(again.outcome).toBe("claimed");
      expect((again.notification as Record<string, unknown>).attempts).toBe(2);
    });

    it("can be claimed again after a failure but never after it was sent", async () => {
      await claimNotification("notify_a");
      await db.query(`update public.sales_notifications set status = 'failed' where signup_id = $1`, [id]);
      expect((await claimNotification("notify_b")).outcome).toBe("claimed");

      await db.query(`update public.sales_notifications set status = 'sent' where signup_id = $1`, [id]);
      expect(await claimNotification("notify_c")).toEqual({ outcome: "unavailable", status: "sent" });
    });

    it("reports a missing notification", async () => {
      const other = await insertSignup(db);
      expect(
        (await rpc<Outcome>(db, `public.claim_sales_notification($1, 1, 'slack', 'notify_a')`, [other])).outcome,
      ).toBe("not_found");
    });
  });

  describe("signups table", () => {
    it("normalises rows inserted outside the form", async () => {
      const result = await db.query<Record<string, unknown>>(
        `insert into public.signups (full_name, email, company_name, company_website, use_case)
         values ('  Grace Hopper ', ' Grace@Example.COM ', ' Example Co ', '  ', ' queues ')
         returning *`,
      );
      expect(result.rows[0]).toMatchObject({
        full_name: "Grace Hopper",
        email: "grace@example.com",
        company_name: "Example Co",
        company_website: null,
        use_case: "queues",
        enrichment_status: "pending",
        enrichment_version: 1,
        enrichment_attempt: 1,
      });
    });

    it("allows one signup per email regardless of case", async () => {
      await insertSignup(db, "ada@example.com");
      await expect(insertSignup(db, "ADA@example.com")).rejects.toThrow(/signups_email_key/);
    });

    it("rejects an out-of-range score", async () => {
      await expect(db.query(`update public.signups set fit_score = 101 where id = $1`, [id])).rejects.toThrow(
        /fit_score/,
      );
    });
  });
});
