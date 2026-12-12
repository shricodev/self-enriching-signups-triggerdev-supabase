-- State transitions for an enrichment attempt. Each one is a single
-- transaction that locks the signup row first, so concurrent webhook
-- deliveries, task retries and manual retries can't interleave.
--
-- All of them run as the caller (security invoker) and are only executable
-- by service_role, i.e. the tasks and the Next.js server.

-- Lets a task run start (or re-enter) an attempt.
--   claimed       this run owns the attempt; the attempt row is returned
--   already_done  the attempt already finished (replay, expired idempotency key)
--   in_progress   another run owns it (concurrent delivery)
--   stale         the signup has moved on to a newer version or attempt
--   not_found     the signup was deleted
create function public.claim_enrichment(
  p_signup_id uuid,
  p_version integer,
  p_attempt integer,
  p_run_id text,
  p_run_url text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_signup public.signups%rowtype;
  v_previous public.enrichment_runs%rowtype;
  v_run public.enrichment_runs%rowtype;
begin
  select * into v_signup from public.signups where id = p_signup_id for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if v_signup.enrichment_version <> p_version or v_signup.enrichment_attempt <> p_attempt then
    return jsonb_build_object('outcome', 'stale');
  end if;

  if v_signup.enrichment_status = 'processing' then
    -- the same run coming back after Trigger.dev retried it is fine
    if v_signup.trigger_run_id is distinct from p_run_id then
      return jsonb_build_object('outcome', 'in_progress');
    end if;
  elsif v_signup.enrichment_status <> 'pending' then
    return jsonb_build_object('outcome', 'already_done', 'status', v_signup.enrichment_status);
  else
    update public.signups
    set enrichment_status = 'processing',
        trigger_run_id = p_run_id,
        enrichment_error = null
    where id = p_signup_id
    returning * into v_signup;

    -- carry finished research forward from the latest earlier attempt of this
    -- version. the one right before may never have got as far as claiming.
    select * into v_previous
    from public.enrichment_runs
    where signup_id = p_signup_id
      and enrichment_version = p_version
      and enrichment_attempt < p_attempt
    order by enrichment_attempt desc
    limit 1;

    insert into public.enrichment_runs (
      signup_id, enrichment_version, enrichment_attempt, trigger_run_id, trigger_run_url,
      person_status, person_result, company_status, company_result
    )
    values (
      p_signup_id, p_version, p_attempt, p_run_id, p_run_url,
      case when v_previous.person_result is not null and v_previous.person_status in ('completed', 'reused')
        then 'reused'::public.research_status else 'pending'::public.research_status end,
      case when v_previous.person_status in ('completed', 'reused') then v_previous.person_result end,
      case when v_previous.company_result is not null and v_previous.company_status in ('completed', 'reused')
        then 'reused'::public.research_status else 'pending'::public.research_status end,
      case when v_previous.company_status in ('completed', 'reused') then v_previous.company_result end
    )
    on conflict (signup_id, enrichment_version, enrichment_attempt) do nothing;
  end if;

  select * into v_run
  from public.enrichment_runs
  where signup_id = p_signup_id
    and enrichment_version = p_version
    and enrichment_attempt = p_attempt;

  return jsonb_build_object('outcome', 'claimed', 'signup', to_jsonb(v_signup), 'run', to_jsonb(v_run));
end;
$$;

-- Writes the result back, but only if this run still owns the attempt.
-- The notification row is created in the same transaction so a crash between
-- "row updated" and "alert triggered" can't lose the alert.
create function public.complete_enrichment(
  p_signup_id uuid,
  p_version integer,
  p_attempt integer,
  p_run_id text,
  p_status public.enrichment_status,
  p_enrichment jsonb,
  p_job_title text,
  p_fit_score smallint,
  p_classification public.lead_classification,
  p_research_confidence public.research_confidence,
  p_qualification jsonb,
  p_usage jsonb,
  p_notify boolean,
  p_error text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_notification public.notification_status;
begin
  if p_status not in ('completed', 'partial') then
    raise exception 'complete_enrichment only accepts completed or partial, got %', p_status;
  end if;

  update public.signups
  set enrichment_status = p_status,
      enrichment = p_enrichment,
      job_title = p_job_title,
      fit_score = p_fit_score,
      classification = p_classification,
      research_confidence = p_research_confidence,
      enrichment_error = p_error,
      enriched_at = now()
  where id = p_signup_id
    and enrichment_version = p_version
    and enrichment_attempt = p_attempt
    and trigger_run_id = p_run_id
    and enrichment_status = 'processing';

  if not found then
    return jsonb_build_object('outcome', 'stale');
  end if;

  update public.enrichment_runs
  set stage = 'completed',
      qualification = p_qualification,
      usage = p_usage,
      finished_at = now()
  where signup_id = p_signup_id
    and enrichment_version = p_version
    and enrichment_attempt = p_attempt;

  if p_notify then
    -- a deliberate re-run of a lead sales already heard about shouldn't ping them again
    if exists (
      select 1 from public.sales_notifications
      where signup_id = p_signup_id and channel = 'slack' and status = 'sent'
    ) then
      insert into public.sales_notifications (signup_id, enrichment_version, channel, status, error)
      values (p_signup_id, p_version, 'slack', 'skipped', 'already notified for an earlier enrichment version')
      on conflict (signup_id, enrichment_version, channel) do nothing;
    else
      insert into public.sales_notifications (signup_id, enrichment_version, channel, status)
      values (p_signup_id, p_version, 'slack', 'pending')
      on conflict (signup_id, enrichment_version, channel) do nothing;
    end if;
  end if;

  select status into v_notification
  from public.sales_notifications
  where signup_id = p_signup_id and enrichment_version = p_version and channel = 'slack';

  return jsonb_build_object('outcome', 'completed', 'notification', v_notification);
end;
$$;

-- Marks the attempt failed. Same ownership guard as complete_enrichment, so a
-- late failure hook can't overwrite a finished or superseded attempt.
create function public.fail_enrichment(
  p_signup_id uuid,
  p_version integer,
  p_attempt integer,
  p_run_id text,
  p_error text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.signups
  set enrichment_status = 'failed',
      enrichment_error = p_error
  where id = p_signup_id
    and enrichment_version = p_version
    and enrichment_attempt = p_attempt
    and trigger_run_id = p_run_id
    and enrichment_status = 'processing';

  if not found then
    return jsonb_build_object('outcome', 'stale');
  end if;

  update public.enrichment_runs
  set stage = 'failed',
      error = p_error,
      finished_at = now()
  where signup_id = p_signup_id
    and enrichment_version = p_version
    and enrichment_attempt = p_attempt;

  return jsonb_build_object('outcome', 'failed');
end;
$$;

-- Puts a signup back to pending for a manual retry.
--   p_fresh = false  resume: same version, next attempt, finished research is reused
--   p_fresh = true   start over: next version, attempt 1
-- p_takeover lets the caller retry a signup that still looks pending or
-- processing. The caller must have confirmed with Trigger.dev that no run is
-- working on it (or cancelled it) before passing true.
-- That check happens outside this transaction, so the caller also says which
-- attempt it looked at. If the signup has moved on since (two people pressing
-- retry), the second request is refused instead of abandoning the new attempt.
create function public.request_enrichment_retry(
  p_signup_id uuid,
  p_fresh boolean,
  p_takeover boolean,
  p_expected_version integer,
  p_expected_attempt integer
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_signup public.signups%rowtype;
  v_version integer;
  v_attempt integer;
begin
  select * into v_signup from public.signups where id = p_signup_id for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if v_signup.enrichment_version <> p_expected_version or v_signup.enrichment_attempt <> p_expected_attempt then
    return jsonb_build_object('outcome', 'changed');
  end if;

  if v_signup.enrichment_status in ('pending', 'processing') then
    if not p_takeover then
      return jsonb_build_object('outcome', 'in_progress');
    end if;
  elsif v_signup.enrichment_status = 'completed' and not p_fresh then
    -- nothing failed, so there is nothing to resume
    return jsonb_build_object('outcome', 'not_resumable');
  end if;

  update public.enrichment_runs
  set stage = 'abandoned',
      finished_at = now()
  where signup_id = p_signup_id
    and enrichment_version = v_signup.enrichment_version
    and enrichment_attempt = v_signup.enrichment_attempt
    and stage not in ('completed', 'failed');

  if p_fresh then
    v_version := v_signup.enrichment_version + 1;
    v_attempt := 1;
  else
    v_version := v_signup.enrichment_version;
    v_attempt := v_signup.enrichment_attempt + 1;
  end if;

  update public.signups
  set enrichment_status = 'pending',
      enrichment_version = v_version,
      enrichment_attempt = v_attempt,
      trigger_run_id = null,
      enrichment_error = null
  where id = p_signup_id;

  return jsonb_build_object('outcome', 'queued', 'version', v_version, 'attempt', v_attempt);
end;
$$;

-- Lets one notify-sales run take the notification. A run that already holds
-- it may take it again (its own retry); nothing else can while it is sending.
create function public.claim_sales_notification(
  p_signup_id uuid,
  p_version integer,
  p_channel text,
  p_run_id text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_notification public.sales_notifications%rowtype;
begin
  update public.sales_notifications
  set status = 'sending',
      trigger_run_id = p_run_id,
      attempts = attempts + 1,
      error = null
  where signup_id = p_signup_id
    and enrichment_version = p_version
    and channel = p_channel
    and (status in ('pending', 'failed') or (status = 'sending' and trigger_run_id = p_run_id))
  returning * into v_notification;

  if found then
    return jsonb_build_object('outcome', 'claimed', 'notification', to_jsonb(v_notification));
  end if;

  select * into v_notification
  from public.sales_notifications
  where signup_id = p_signup_id and enrichment_version = p_version and channel = p_channel;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  return jsonb_build_object('outcome', 'unavailable', 'status', v_notification.status);
end;
$$;

-- Dashboard summary. Runs as the caller, so RLS applies: a signed-in user
-- who isn't an admin gets zeros.
create function public.get_lead_stats()
returns table (
  total bigint,
  hot bigint,
  in_progress bigint,
  average_score numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    count(*),
    count(*) filter (where classification = 'hot'),
    count(*) filter (where enrichment_status in ('pending', 'processing')),
    round(avg(fit_score) filter (where enrichment_status = 'completed'), 1)
  from public.signups;
$$;

revoke execute on function
  public.claim_enrichment(uuid, integer, integer, text, text),
  public.complete_enrichment(uuid, integer, integer, text, public.enrichment_status, jsonb, text, smallint,
    public.lead_classification, public.research_confidence, jsonb, jsonb, boolean, text),
  public.fail_enrichment(uuid, integer, integer, text, text),
  public.request_enrichment_retry(uuid, boolean, boolean, integer, integer),
  public.claim_sales_notification(uuid, integer, text, text)
from public, anon, authenticated;

grant execute on function
  public.claim_enrichment(uuid, integer, integer, text, text),
  public.complete_enrichment(uuid, integer, integer, text, public.enrichment_status, jsonb, text, smallint,
    public.lead_classification, public.research_confidence, jsonb, jsonb, boolean, text),
  public.fail_enrichment(uuid, integer, integer, text, text),
  public.request_enrichment_retry(uuid, boolean, boolean, integer, integer),
  public.claim_sales_notification(uuid, integer, text, text)
to service_role;

revoke execute on function public.get_lead_stats() from public, anon;
grant execute on function public.get_lead_stats() to authenticated, service_role;
