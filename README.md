# trigger.dev <> supabase

Self-enriching signups. A new row in a Supabase table starts an agent on Trigger.dev that researches the person and their company on the web, scores how well they fit an ideal customer profile, writes the result back to the row, and alerts sales in Slack about hot leads. When the agent can't tell, it asks a person and waits for the answer.

The point of the project is Trigger.dev's [native Supabase webhook integration](https://trigger.dev/docs/webhooks/providers/supabase): the database insert itself starts the workflow. There is no API route, Edge Function or queue in between.

## How it works

```mermaid
flowchart TD
    form[Public signup form] -->|insert| signups[(signups table)]
    editor[Table Editor or any SQL client] -->|insert| signups
    signups -->|Supabase Database Webhook, INSERT only| endpoint[Trigger.dev webhook endpoint]
    endpoint --> subscriber[signup-inserted]
    subscriber -->|idempotency key: signup + version + attempt| enrich[enrich-signup]
    enrich --> person[research-person]
    enrich --> company[research-company]
    person --> combine[Combine findings, evaluate fit]
    company --> combine
    combine --> score[Score and classify in code]
    score -->|guarded update| signups
    signups -->|Supabase Realtime| dashboard[Leads dashboard]
    score -->|hot leads only| notify[notify-sales]
    score -->|needs review| review[review-lead]
    review -->|pauses on a wait token| decision{Admin decides on the lead page}
    decision -->|approved| notify
    notify --> slack[Slack Incoming Webhook]
```

1. The signup form validates input and inserts a row into `signups` with status `pending`. That is all the Next.js app does.
2. A Supabase Database Webhook on `INSERT` posts the row to a Trigger.dev webhook endpoint.
3. `signup-inserted` (the webhook subscriber) checks the event and triggers `enrich-signup`.
4. `enrich-signup` claims the attempt in Postgres, then runs `research-person` and `research-company` in parallel and waits for both. While it waits it is checkpointed and uses no compute.
5. Each research task is a bounded agent: Claude (through the Vercel AI SDK) calls four read-only Exa tools, then the collected sources are turned into structured findings. That extraction is two parallel requests, each for half of the schema: Claude rejects the full schema as one structured output ("the compiled grammar is too large"). Every finding cites a retrieved source by id and a quote; code checks the quote against the retrieved text before anything is stored.
6. Claude scores four criteria from the findings. The overall score, research confidence and classification are calculated in TypeScript.
7. The result is written back through a SQL function that only succeeds if this run still owns the attempt.
8. Hot leads get a row in `sales_notifications`, and `notify-sales` posts to Slack.
9. A fully enriched lead that ends as `needs_review` goes to `review-lead`. It tells Slack, creates a wait token and pauses. The run uses no compute while it waits. When an admin clicks "Send to sales" or "Not a fit" on the lead page, the decision is saved, the token is completed and the run resumes. An approval makes the lead hot and sends the alert.

### Why the form doesn't call Trigger.dev

Because then only signups that came through the form would be enriched. With the webhook on the table, a row inserted from the Table Editor, a script, or another service gets exactly the same treatment, and the form has no knowledge of the workflow at all. The only place the Next.js app triggers a task is the manual retry button on a lead, which is an explicit action by a signed-in admin.

### Tasks

| Task | What it does | Retries |
| --- | --- | --- |
| `signup-inserted` | Webhook subscriber. Filters to `INSERT` on `public.signups` with status `pending`, validates the payload, triggers `enrich-signup`. | 3, none for a malformed payload |
| `enrich-signup` | Orchestrates one attempt: claim, research, score, write back, queue the alert. At most 5 at a time. | 3 |
| `research-person` | Finds and validates the person's professional identity. No database access. | 3 for rate limits, timeouts and 5xx. None for bad keys, exhausted credits or refusals. |
| `research-company` | Researches the company. Same shape, its own retry budget. | same |
| `notify-sales` | Claims the notification row, posts to Slack, records the outcome. | 4 for 429, 5xx and network errors |
| `review-lead` | Opens a review for a `needs_review` lead and waits on a token for a person's decision, up to `REVIEW_TTL_HOURS`. | 3 |

### Research limits

Enforced in code (`src/config/research.ts`), not only in the prompt:

- 4 searches for a person, 5 for a company, 5 results each
- 3 page retrievals per task, only for sources a search returned or pages on the signup's company domain
- 8 model steps per task

### Observed usage

From three real enrichments with `claude-opus-5-5` in December 2026. These are measurements from a handful of runs, not a pricing estimate:

| | Input tokens | Output tokens | Exa searches | Exa cost reported by the API |
| --- | --- | --- | --- | --- |
| Person research | 24k to 45k | 2k to 3k | 1 to 2 | $0.007 to $0.014 |
| Company research | 85k to 107k | 10k | 4 to 5 | $0.028 to $0.035 |
| Qualification | 7k | 1.5k | none | none |

An enrichment took 100 to 110 seconds end to end, with both research tasks running in parallel. No run needed a page retrieval; the search results carried enough text. Input tokens dominate because each model step and both extraction requests read the collected sources again. The attempt's usage is stored in `enrichment_runs.usage` and shown on the lead page.

### Scoring

The signups belong to Larkspur AI, a company made up for this example that sells a call notes API. Its ideal customer profile is in `src/config/ideal-customer-profile.ts`: software companies of roughly 20 to 500 people that build products around customer calls and want notes, summaries and action items from them. Replace it with your own.

| Criterion | Weight |
| --- | --- |
| Industry relevance | 35% |
| Product need | 25% |
| Company size fit | 20% |
| Professional role relevance | 20% |

- A criterion with no evidence is **unknown**, not zero. It is left out and the remaining weights are rescaled.
- Coverage is the share of the weights that is backed by evidence. Under 60% no score is shown and the lead is `needs_review`.
- `hot` needs a score of at least `HOT_LEAD_THRESHOLD` (80), at least 80% coverage, medium or high research confidence, a complete enrichment and at least one finding from a source other than the company's own site. A high score that misses any of those is `needs_review`.
- `warm` is 50 up to the threshold, `cold` is below 50.
- The model also reports contradictions between findings and marks each as material or not. A material one (the form names one employer and the profile shows another) makes the lead `needs_review` at any score. The others are listed on the lead page as worth checking.
- The four criterion scores come from the model, so re-evaluating the same research can move the total by a few points.
- `needs_review` is not a dead end. The lead waits for a person, and their decision turns it into `hot` (with a Slack alert) or `cold`. The agent's own verdict and its reasons stay in the stored result. A partial result is not reviewed; retry the research that failed instead.

## Stack

Next.js 16 (App Router), TypeScript, Tailwind CSS 4, shadcn/ui, Supabase (Postgres, Auth, Realtime), Trigger.dev 4.9, Vercel AI SDK 7 with `@ai-sdk/anthropic`, `exa-js`, Zod 4, Vitest, pnpm.

## Prerequisites

- Node.js 22 or newer and pnpm 10
- A [Supabase](https://supabase.com) project
- A [Trigger.dev](https://trigger.dev) project (cloud is fine)
- An [Anthropic](https://console.anthropic.com) API key
- An [Exa](https://exa.ai) API key
- Optional: a Slack workspace where you can create an Incoming Webhook

## Setup

### 1. Install

```bash
git clone <this repository>
cd self-enriching-signups-triggerdev-supabase
pnpm install
cp .env.example .env.local
```

### 2. Environment variables

Next.js and `trigger dev` both read `.env.local` on your machine. Deployed tasks read their variables from the Trigger.dev dashboard instead.

| Variable | Next.js | Tasks | Notes |
| --- | :-: | :-: | --- |
| `NEXT_PUBLIC_APP_URL` | yes | yes | Used for the lead link in Slack alerts |
| `NEXT_PUBLIC_SUPABASE_URL` | yes | yes | |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | yes | | `sb_publishable_...` |
| `SUPABASE_SECRET_KEY` | yes | yes | `sb_secret_...`. Bypasses RLS. Server only. |
| `TRIGGER_SECRET_KEY` | yes | | Only used by the manual retry action. Use the key of the environment you are working in. |
| `TRIGGER_PROJECT_REF` | | | Read by `trigger.config.ts` |
| `ANTHROPIC_API_KEY` | | yes | |
| `ANTHROPIC_MODEL` | | yes | Optional. Defaults to `claude-opus-5-5`. |
| `AI_TRACE_CONTENT` | | yes | Optional. Defaults to `false`. `true` records prompts and model outputs on the run trace. |
| `EXA_API_KEY` | | yes | |
| `SLACK_WEBHOOK_URL` | | yes | Optional. Without it alerts are recorded as `skipped`. |
| `HOT_LEAD_THRESHOLD` | | yes | Optional. Defaults to 80. |
| `REVIEW_TTL_HOURS` | | yes | Optional. Defaults to 72. How long a `needs_review` lead waits for a person. |
| `TRIGGER_DASHBOARD_URL` | | yes | Optional. Only for self-hosted Trigger.dev, for run links. |

Each part of the app validates only the variables it needs, so the Next.js app starts without an Exa key and the tasks run without the publishable key.

### 3. Supabase

Apply the migrations to your project:

```bash
pnpm supabase login
pnpm supabase link --project-ref <your-project-ref>
pnpm db:push
```

This creates `signups`, `enrichment_runs`, `enrichment_events`, `sales_notifications` and `lead_reviews`, turns on row level security for all of them, adds `signups` and `enrichment_events` to the Realtime publication, and creates the functions that guard every state change. `pnpm db:types` regenerates `src/lib/supabase/database.types.ts` if you change the schema.

**Auth.** The dashboard uses email and password. In the Supabase dashboard:

1. Authentication > Sign In / Providers: keep Email enabled and turn off "Allow new users to sign up".
2. Authentication > Users > Add user: create your account with a password.
3. Add that user to the admin allowlist in the SQL editor:

```sql
insert into private.dashboard_admins (user_id)
select id from auth.users where email = 'you@example.com';
```

Signing in is not enough to see leads. Row level security only returns rows to users in `private.dashboard_admins`, and that check happens in Postgres, so it also applies to Realtime and to anyone calling the API directly with the publishable key.

**Database Webhooks.** Install the integration under Integrations > Database Webhooks if your project hasn't used it before. The webhook itself is created in step 5, once Trigger.dev has given you a URL.

### 4. Trigger.dev

Put your project ref and dev secret key in `.env.local`, then start the dev worker:

```bash
pnpm trigger:dev
```

The first run registers the tasks and the webhook endpoint (`supabase`, defined in `src/trigger/supabase.ts`). Then, in the Trigger.dev dashboard for the **Development** environment:

1. Open Webhooks and select the `supabase` endpoint.
2. Copy the endpoint URL.
3. Open the endpoint's settings and generate a secret. It is shown once.

Supabase database webhooks are not signed. Trigger.dev authenticates them with this shared secret, which Supabase sends as a bearer token. Deliveries are rejected until a secret exists.

Each environment has its own URL and secret. The dev endpoint is reachable from Supabase without a tunnel; deliveries wait for `trigger dev` if it isn't running.

### 5. Supabase Database Webhook

In the Supabase dashboard, Integrations > Database Webhooks > Create a new hook:

| Field | Value |
| --- | --- |
| Name | `signups-to-trigger` |
| Table | `public.signups` |
| Events | `Insert` only |
| Type | HTTP Request |
| Method | `POST` |
| URL | the endpoint URL from step 4 |
| HTTP header | `Authorization`: `Bearer <the secret from step 4>` |
| HTTP header | `Content-Type`: `application/json` |

Leave `Update` and `Delete` unchecked. The workflow updates the same row several times, and those updates must not start it again. The subscriber also filters on the event type as a second check.

The webhook is deliberately not part of the migrations: its definition contains the URL and the secret.

### 6. Anthropic and Exa

Set `ANTHROPIC_API_KEY` and `EXA_API_KEY` in `.env.local`. The model defaults to `claude-opus-5-5`; set `ANTHROPIC_MODEL` to use another one. Research uses Exa's `people` and `company` search categories, general search, and page contents.

### 7. Slack (optional)

Create an [Incoming Webhook](https://api.slack.com/messaging/webhooks) for the channel that should get alerts and set `SLACK_WEBHOOK_URL`. Without it everything else still works and each alert is recorded as `skipped` on the lead.

## Running locally

Two terminals:

```bash
pnpm dev           # Next.js on http://localhost:3000
pnpm trigger:dev   # Trigger.dev dev worker
```

- `/signup` is the public form.
- `/dashboard` is the leads dashboard (sign in at `/login`).

Other commands:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## Trying it end to end

1. Submit the form at `/signup`. Research looks up real people and companies, so use your own details or someone who has agreed.
2. In Supabase, the new row is in `signups` with `enrichment_status = pending`.
3. In Trigger.dev, the delivery appears under Webhooks, followed by a `signup-inserted` run, an `enrich-signup` run and its two research child runs. The research runs' logs show each Exa tool call.
4. Keep `/dashboard` open: the row moves from Pending to Enriching to Completed on its own.
5. Open the lead to see findings with their sources, the score breakdown, the activity timeline and a link to the run.
6. If the lead is hot and Slack is configured, the alert arrives in your channel.
7. If the lead needs review, Slack gets a "Needs review" message and the lead page shows a Review panel. In Trigger.dev the `review-lead` run is waiting on its token. Click "Send to sales": the run resumes and the hot-lead alert follows.
8. Insert a row directly in the Table Editor (`full_name`, `email`, `company_name`, `use_case`; leave the rest at their defaults). The same workflow runs without the Next.js app being involved.
9. Replay the first delivery from the Trigger.dev Webhooks page. `enrich-signup` is not run again: the idempotency key returns the existing run, and if the key has expired the claim in Postgres answers `already_done`.

## Replays, retries and stale runs

- **Idempotency key.** `enrich-signup:<signup id>:v<version>:a<attempt>`, global scope. A redelivered or replayed webhook carries the same row, so it maps to the same key.
- **Database guard.** Trigger.dev keeps idempotency keys for a limited time, and two deliveries can race. `claim_enrichment` locks the row and only one run gets `claimed`; a finished attempt answers `already_done`.
- **Guarded write-back.** `complete_enrichment` and `fail_enrichment` only update the row if the version, attempt, run id and `processing` status all still match. A run that was superseded while it worked has its result discarded.
- **Partial results.** If one research branch fails, the other is stored and the lead is marked `partial`. A partial lead is never classified as hot.
- **Manual retry.** "Retry failed research" starts the next attempt of the same version and reuses the research that succeeded. "Re-run from scratch" starts a new version. Both are server actions that check the admin allowlist, and the database refuses a retry that was decided on an attempt that has since been replaced.
- **Stuck rows.** A run cancelled while its code is executing marks its lead Failed through the task's `onCancel` hook. A run that crashes, or is cancelled while it is suspended waiting on the research tasks, gets no hook and cannot update its row, so the lead keeps saying Enriching. When you restart a lead that still says Enriching, the app asks Trigger.dev for the run's real status; if the run is still active you are asked before it is cancelled. Research results are stored when both branches have returned, so a run cancelled while it waits loses what its research tasks had found, and the new attempt runs both again.
- **Reviews.** One review per attempt. The decision and what it does to the lead (the new classification, the queued alert) are one SQL function, `decide_lead_review`, so a decision can't be half applied, and a second click finds nothing left to decide. The wait token only wakes the run; the run reads the decision from the database. If the token can't be completed, the decision is still saved and the run acts on it when the token times out. A review nobody answers expires and the lead stays `needs_review`.
- **Slack alerts.** One row per signup, version and channel, claimed by a single run before anything is sent. Once Slack has accepted a message the run never fails, even if recording that fails, because a failed run would be retried and post again. An alert that is queued, failed or stuck can be sent again from the lead page without repeating any research.

## Project structure

```text
src/
  app/
    signup/                 public form and its server action
    login/, not-authorized/
    (dashboard)/dashboard/  leads table
    (dashboard)/leads/[id]/ lead details and the retry action
  components/               ui (shadcn), signup, dashboard, leads
  config/                   ideal customer profile, research limits
  hooks/use-realtime-leads.ts
  lib/
    ai/                     model client, prompts, schemas, agent loop, tools
    exa/client.ts
    leads/                  scoring, qualification, evidence, identity, repository, retry, review
    notifications/slack.ts
    supabase/               browser, server and admin clients, generated types
    env.ts
  trigger/                  supabase.ts (endpoint + subscriber), enrich-signup,
                            research-person, research-company, notify-sales,
                            review-lead
supabase/migrations/        schema, access control, state functions, reviews
tests/
```

## Deploying

**Tasks.** Set the variables marked "Tasks" in the Trigger.dev dashboard for the Production environment, then:

```bash
pnpm trigger:deploy
```

Production has its own webhook endpoint URL and secret. Generate the secret there and point the Supabase webhook of your production database at that URL. If dev and prod share one database, only one of the two webhooks should exist at a time, otherwise every signup is delivered to both.

**Next.js.** Deploy anywhere that runs Next.js. Set the variables marked "Next.js", with `TRIGGER_SECRET_KEY` set to the production key and `NEXT_PUBLIC_APP_URL` set to the public URL (also in Trigger.dev, since the Slack alert links to it).

## Troubleshooting

**A signup stays Pending and then shows as Stalled.** The delivery never became a run. Check, in this order:

- Supabase's side of the request:

  ```sql
  select id, status_code, error_msg, created
  from net._http_response
  order by created desc
  limit 20;
  ```

  A 400 with `{"error":"Bad request"}` means the `Authorization` header is missing or doesn't match the endpoint's secret. Supabase keeps these rows for a few hours.
- The Trigger.dev Webhooks page. A delivery marked as filtered didn't match the subscriber's filter (for example, the row wasn't inserted as `pending`).
- Whether `pnpm trigger:dev` is running. Dev runs expire if the worker stays offline.

Once the cause is fixed, open the lead and use "Start enrichment".

**The dashboard doesn't update live.** Check that `signups` is in the `supabase_realtime` publication (the migration adds it) and that your user is in `private.dashboard_admins`. Realtime applies row level security, and a user who may not read a row receives nothing useful.

**Signed in, but "You don't have access".** The account isn't in `private.dashboard_admins`. See step 3.

**Research fails immediately.** A wrong or missing `ANTHROPIC_API_KEY` or `EXA_API_KEY`, or exhausted Exa credits. These are not retried. The lead page shows the sanitised error, and the run's logs have the detail.

**Inserting from the Table Editor fails.** `email` must be unique (a trigger trims and lowercases it first), and the text columns have length limits. The constraint name in the error says which one.

## Known limitations

- **Supabase delivers each webhook once.** Database Webhooks are a `pg_net` call with no retry. If the request never reaches Trigger.dev (network failure, wrong secret, Trigger.dev unavailable), nothing redelivers it. The row stays `pending`, the dashboard marks it Stalled after a minute, and an admin starts it by hand. There is no background sweeper.
- **Slack alerts are at-least-once.** An Incoming Webhook returns no message id and accepts no idempotency key. If Slack accepts a message but the response never arrives (a timeout, or the run dying right after the request), the retry or a manual resend posts it again. That window can't be closed from this side.
- **The webhook sends the whole row to Trigger.dev.** Supabase Database Webhooks post the full record, so the name, email and stated use case of each signup are stored in Trigger.dev's webhook delivery history and run payloads for as long as your plan retains them. The research tasks themselves are not given the email address.
- **A crashed run is only noticed when someone looks.** Trigger.dev doesn't call `onFailure` for crashed or cancelled runs, so the row keeps saying Enriching until an admin retries it.
- **Identity matching is conservative.** Common names, people with little public professional presence and personal email addresses often end as `ambiguous` or `unresolved`. That keeps two people from being merged, at the cost of more leads landing in `needs_review`.
- **Research reflects what search returns.** Employee counts and similar figures are marked as estimates. Every finding links to its source so it can be checked.
- **The signup form has basic abuse protection only:** a honeypot field, one row per email address and a global hourly cap. There is no CAPTCHA or per-IP rate limit.
- **The leads table loads the most recent 500 signups** and filters them in the browser. There is no pagination.
- **Native webhooks are in public beta** in Trigger.dev (SDK 4.8.1 and later), so the API may still change.
