-- Excerpt: row-level security examples. Who can see and change what.
--
-- Trimmed and generalized. It shows the design and is not a runnable migration.
--
-- Rules these follow:
--   * Regular users get no INSERT policy on sessions or payments. Every new row
--     is created by the backend using the service role, which bypasses RLS.
--   * A user may read only their own rows. Admins may read all.
--   * Users may change a session in exactly one way: cancel their own ACTIVE
--     session. USING limits which rows they can touch. WITH CHECK limits what
--     the row may become.
--   * A row policy alone cannot stop a user changing other columns in the same
--     update, because the base role has a table-wide UPDATE grant. A BEFORE
--     UPDATE trigger restores every other column to its old value for ordinary
--     signed-in callers, and lets admins and the service role through.
--   * `(select auth.uid())` is wrapped in a subquery so Postgres evaluates it
--     once per statement instead of once per row.
--
-- is_admin() is a small helper that checks the roles table. Defined elsewhere.

alter table public.sessions enable row level security;
alter table public.payments enable row level security;

-- An early version of this schema had broad "users can update their own rows"
-- policies on both tables. Anyone could mark their own payment completed
-- without paying. They were dropped:
--   drop policy "Users can update own sessions" on public.sessions;
--   drop policy "Users can update own payments" on public.payments;

create policy "sessions_select" on public.sessions
  for select
  using ((select auth.uid()) = user_id or public.is_admin());

-- A user may only move their own ACTIVE session to CANCELLED.
create policy "users_cancel_own_active_session" on public.sessions
  for update to authenticated
  using ((select auth.uid()) = user_id and status = 'active')
  with check ((select auth.uid()) = user_id and status = 'cancelled');

create or replace function public.lock_session_columns_on_self_cancel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Admins and backend writes (no user identity) are unrestricted.
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;

  -- Ordinary signed-in callers: everything except the status transition is
  -- restored to its old value, whatever the UPDATE asked for.
  new.port_id             := old.port_id;
  new.user_id             := old.user_id;
  new.energy_consumed_kwh := old.energy_consumed_kwh;
  new.total_cost          := old.total_cost;
  new.target_kwh          := old.target_kwh;
  new.started_at          := old.started_at;
  -- ...every other billing-relevant column, same pattern
  return new;
end;
$$;

create trigger lock_session_columns_on_self_cancel
  before update on public.sessions
  for each row execute function public.lock_session_columns_on_self_cancel();

create policy "payments_select" on public.payments
  for select
  using ((select auth.uid()) = user_id or public.is_admin());

-- A user may mark their own successful payment REFUNDED only when the session
-- behind it failed or was interrupted. A normal completed charge or a voluntary
-- cancel is deliberately not refundable this way. Self-refunding a successful
-- charge would be free electricity. The same column-locking trigger pattern
-- protects amount, reference and every other field.
create policy "users_refund_own_failed_session_payments" on public.payments
  for update to authenticated
  using (
    (select auth.uid()) = user_id
    and status = 'successful'
    and exists (
      select 1 from public.sessions s
      where s.id = payments.session_id
        and s.status in ('failed', 'interrupted')
    )
  )
  with check ((select auth.uid()) = user_id and status = 'refunded');
