create type public.enrichment_status as enum ('pending', 'processing', 'completed', 'partial', 'failed');
create type public.lead_classification as enum ('hot', 'warm', 'cold', 'needs_review');
create type public.research_confidence as enum ('high', 'medium', 'low');
create type public.research_status as enum ('pending', 'completed', 'failed', 'reused');
create type public.enrichment_stage as enum ('claimed', 'researching', 'qualifying', 'completed', 'failed', 'abandoned');
create type public.notification_status as enum ('pending', 'sending', 'sent', 'failed', 'skipped');

create schema if not exists private;

create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Rows can come from the Table Editor or any other client, not only the form,
-- so the same normalisation the form does has to happen here too.
create function private.normalize_signup()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.full_name := btrim(new.full_name);
  new.email := lower(btrim(new.email));
  new.company_name := btrim(new.company_name);
  new.company_website := nullif(btrim(new.company_website), '');
  new.use_case := btrim(new.use_case);
  return new;
end;
$$;

-- The webhook event source. Enrichment writes its result back to the same row.
create table public.signups (
  id uuid primary key default gen_random_uuid(),

  full_name text not null check (char_length(full_name) between 1 and 120),
  email text not null check (char_length(email) between 3 and 254 and email like '%_@_%'),
  company_name text not null check (char_length(company_name) between 1 and 160),
  company_website text check (char_length(company_website) between 4 and 300),
  use_case text not null check (char_length(use_case) between 1 and 2000),

  enrichment_status public.enrichment_status not null default 'pending',
  -- version changes when research is deliberately started from scratch,
  -- attempt changes when the same version is resumed after a failure
  enrichment_version integer not null default 1 check (enrichment_version >= 1),
  enrichment_attempt integer not null default 1 check (enrichment_attempt >= 1),
  trigger_run_id text,

  enrichment jsonb,
  job_title text,
  -- null when there isn't enough evidence to score, which is not the same as 0
  fit_score smallint check (fit_score between 0 and 100),
  classification public.lead_classification,
  research_confidence public.research_confidence,
  enrichment_error text,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  enriched_at timestamptz
);

create unique index signups_email_key on public.signups (email);
create index signups_created_at_idx on public.signups (created_at desc);
create index signups_enrichment_status_idx on public.signups (enrichment_status);
create index signups_classification_idx on public.signups (classification);

create trigger signups_normalize
before insert or update of full_name, email, company_name, company_website, use_case
on public.signups
for each row execute function private.normalize_signup();

create trigger signups_set_updated_at
before update on public.signups
for each row execute function private.set_updated_at();

-- One row per attempt. Research results are stored as soon as each branch
-- finishes so a later attempt can reuse them.
create table public.enrichment_runs (
  id uuid primary key default gen_random_uuid(),
  signup_id uuid not null references public.signups (id) on delete cascade,
  enrichment_version integer not null check (enrichment_version >= 1),
  enrichment_attempt integer not null check (enrichment_attempt >= 1),

  trigger_run_id text,
  trigger_run_url text,
  stage public.enrichment_stage not null default 'claimed',

  person_status public.research_status not null default 'pending',
  company_status public.research_status not null default 'pending',
  person_result jsonb,
  company_result jsonb,
  qualification jsonb,
  usage jsonb,

  person_error text,
  company_error text,
  error text,

  started_at timestamptz not null default now(),
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- also serves lookups by signup_id
  unique (signup_id, enrichment_version, enrichment_attempt)
);

create trigger enrichment_runs_set_updated_at
before update on public.enrichment_runs
for each row execute function private.set_updated_at();

-- Append-only. Written by the tasks when a stage actually starts or ends.
create table public.enrichment_events (
  id bigint generated always as identity primary key,
  signup_id uuid not null references public.signups (id) on delete cascade,
  enrichment_version integer not null check (enrichment_version >= 1),
  enrichment_attempt integer not null check (enrichment_attempt >= 1),
  trigger_run_id text,
  type text not null check (char_length(type) between 1 and 64),
  message text not null check (char_length(message) between 1 and 500),
  created_at timestamptz not null default now()
);

create index enrichment_events_signup_id_idx on public.enrichment_events (signup_id, id);

create table public.sales_notifications (
  id uuid primary key default gen_random_uuid(),
  signup_id uuid not null references public.signups (id) on delete cascade,
  enrichment_version integer not null check (enrichment_version >= 1),
  channel text not null default 'slack' check (channel in ('slack')),

  status public.notification_status not null default 'pending',
  attempts integer not null default 0 check (attempts >= 0),
  trigger_run_id text,
  error text,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz,

  -- one notification per enrichment version and channel, however many
  -- times the task that sends it is triggered
  unique (signup_id, enrichment_version, channel)
);

create trigger sales_notifications_set_updated_at
before update on public.sales_notifications
for each row execute function private.set_updated_at();
