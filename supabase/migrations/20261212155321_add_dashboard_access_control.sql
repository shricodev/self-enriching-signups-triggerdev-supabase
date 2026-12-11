-- Who may use the internal dashboard. Keyed on the auth user rather than an
-- email address, so creating an account with a listed email grants nothing.
create table private.dashboard_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Security definer because the caller can't read the allowlist itself.
-- Lives in a schema the API doesn't expose.
create function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.dashboard_admins
    where user_id = (select auth.uid())
  );
$$;

-- What the app calls. Runs as the caller and only forwards.
create function public.is_admin()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select private.is_admin();
$$;

revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

revoke all on all tables in schema private from public, anon, authenticated;
grant all on table private.dashboard_admins to service_role;

-- Supabase's default privileges grant execute on new public functions to anon
-- and authenticated directly, so revoking from public alone is not enough.
revoke execute on function private.is_admin() from public, anon;
grant execute on function private.is_admin() to authenticated, service_role;

revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;

alter table public.signups enable row level security;
alter table public.enrichment_runs enable row level security;
alter table public.enrichment_events enable row level security;
alter table public.sales_notifications enable row level security;

-- No policies for anon and no write policies for anyone: the form and the
-- tasks write with the secret key, which bypasses RLS.
create policy "dashboard admins can read signups"
on public.signups for select to authenticated
using ((select private.is_admin()));

create policy "dashboard admins can read enrichment runs"
on public.enrichment_runs for select to authenticated
using ((select private.is_admin()));

create policy "dashboard admins can read enrichment events"
on public.enrichment_events for select to authenticated
using ((select private.is_admin()));

create policy "dashboard admins can read sales notifications"
on public.sales_notifications for select to authenticated
using ((select private.is_admin()));

revoke all on table
  public.signups,
  public.enrichment_runs,
  public.enrichment_events,
  public.sales_notifications
from public, anon, authenticated;

grant select on table
  public.signups,
  public.enrichment_runs,
  public.enrichment_events,
  public.sales_notifications
to authenticated;

grant all on table
  public.signups,
  public.enrichment_runs,
  public.enrichment_events,
  public.sales_notifications
to service_role;

-- Realtime only delivers rows the subscriber may select, so the policies
-- above also decide who receives changes.
alter publication supabase_realtime add table public.signups, public.enrichment_events;
