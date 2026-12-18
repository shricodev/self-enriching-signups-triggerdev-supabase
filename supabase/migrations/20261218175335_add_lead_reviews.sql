-- A lead the agent classified as needs_review waits here for a person.
-- One review per enrichment attempt, like everything else about an attempt.
-- Only complete enrichments are reviewed: when part of the research failed,
-- the thing to do is retry it, not to decide on half a picture.
create type public.review_status as enum ('pending', 'approved', 'rejected', 'expired');

create table public.lead_reviews (
  id uuid primary key default gen_random_uuid(),
  signup_id uuid not null references public.signups (id) on delete cascade,
  enrichment_version integer not null check (enrichment_version >= 1),
  enrichment_attempt integer not null check (enrichment_attempt >= 1),

  status public.review_status not null default 'pending',
  -- the run that is paused on the token, and the token that wakes it
  trigger_run_id text not null,
  wait_token_id text not null,
  expires_at timestamptz not null,

  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (signup_id, enrichment_version, enrichment_attempt)
);

create trigger lead_reviews_set_updated_at
before update on public.lead_reviews
for each row execute function private.set_updated_at();

alter table public.lead_reviews enable row level security;

create policy "dashboard admins can read lead reviews"
on public.lead_reviews for select to authenticated
using ((select private.is_admin()));

revoke all on table public.lead_reviews from public, anon, authenticated;
grant select on table public.lead_reviews to authenticated;
grant all on table public.lead_reviews to service_role;

-- Lets one review-lead run open the review for an attempt.
--   opened       this run holds the review. created says whether this call made it
--   in_progress  another run is already waiting on it
--   unavailable  it was decided or has expired
--   stale        the signup has moved on, or no longer needs a review
--   not_found    the signup was deleted
create function public.open_lead_review(
  p_signup_id uuid,
  p_version integer,
  p_attempt integer,
  p_run_id text,
  p_wait_token_id text,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_signup public.signups%rowtype;
  v_review public.lead_reviews%rowtype;
begin
  select * into v_signup from public.signups where id = p_signup_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  select * into v_review
  from public.lead_reviews
  where signup_id = p_signup_id and enrichment_version = p_version and enrichment_attempt = p_attempt;

  if found then
    if v_review.status <> 'pending' then
      return jsonb_build_object('outcome', 'unavailable', 'status', v_review.status);
    end if;
    if v_review.trigger_run_id <> p_run_id then
      return jsonb_build_object('outcome', 'in_progress');
    end if;
    -- the same run again, after a retry
    return jsonb_build_object('outcome', 'opened', 'created', false, 'review', to_jsonb(v_review));
  end if;

  if v_signup.enrichment_version <> p_version
    or v_signup.enrichment_attempt <> p_attempt
    or v_signup.enrichment_status <> 'completed'
    or v_signup.classification is distinct from 'needs_review' then
    return jsonb_build_object('outcome', 'stale');
  end if;

  insert into public.lead_reviews (signup_id, enrichment_version, enrichment_attempt, trigger_run_id, wait_token_id, expires_at)
  values (p_signup_id, p_version, p_attempt, p_run_id, p_wait_token_id, p_expires_at)
  returning * into v_review;

  return jsonb_build_object('outcome', 'opened', 'created', true, 'review', to_jsonb(v_review));
end;
$$;

-- Records a person's decision and applies it in the same transaction: the
-- lead's classification changes here, and an approval queues the sales alert
-- here. The waiting run only has to send it, so a run that never wakes up
-- can't lose a decision.
--   decided      the token to complete is returned
--   unavailable  already decided, or expired
--   stale        the lead was re-enriched since the reviewer looked at it
--   not_found    no signup, or no review for this attempt
create function public.decide_lead_review(
  p_signup_id uuid,
  p_version integer,
  p_attempt integer,
  p_decision public.review_status,
  p_user_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_signup public.signups%rowtype;
  v_review public.lead_reviews%rowtype;
begin
  if p_decision not in ('approved', 'rejected') then
    raise exception 'decide_lead_review only accepts approved or rejected, got %', p_decision;
  end if;

  select * into v_signup from public.signups where id = p_signup_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if v_signup.enrichment_version <> p_version
    or v_signup.enrichment_attempt <> p_attempt
    or v_signup.enrichment_status <> 'completed'
    or v_signup.classification is distinct from 'needs_review' then
    return jsonb_build_object('outcome', 'stale');
  end if;

  update public.lead_reviews
  set status = p_decision,
      decided_by = p_user_id,
      decided_at = now()
  where signup_id = p_signup_id
    and enrichment_version = p_version
    and enrichment_attempt = p_attempt
    and status = 'pending'
    and expires_at > now()
  returning * into v_review;

  if not found then
    select * into v_review
    from public.lead_reviews
    where signup_id = p_signup_id and enrichment_version = p_version and enrichment_attempt = p_attempt;

    if not found then
      return jsonb_build_object('outcome', 'not_found');
    end if;
    -- still pending here means the deadline passed before the run marked it
    return jsonb_build_object(
      'outcome', 'unavailable',
      'status', case when v_review.status = 'pending' then 'expired' else v_review.status::text end
    );
  end if;

  if p_decision = 'approved' then
    update public.signups set classification = 'hot' where id = p_signup_id;

    -- same rule as complete_enrichment: sales aren't pinged twice about one lead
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
  else
    update public.signups set classification = 'cold' where id = p_signup_id;
  end if;

  return jsonb_build_object('outcome', 'decided', 'status', p_decision, 'wait_token_id', v_review.wait_token_id);
end;
$$;

revoke execute on function
  public.open_lead_review(uuid, integer, integer, text, text, timestamptz),
  public.decide_lead_review(uuid, integer, integer, public.review_status, uuid)
from public, anon, authenticated;

grant execute on function
  public.open_lead_review(uuid, integer, integer, text, text, timestamptz),
  public.decide_lead_review(uuid, integer, integer, public.review_status, uuid)
to service_role;
