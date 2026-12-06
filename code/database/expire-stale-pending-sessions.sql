-- Excerpt: release sessions abandoned at the payment step.
--
-- Trimmed and generalized. It shows the design and is not a runnable migration.
--
-- The problem: a driver taps "charge" and leaves. The pending session occupies
-- the one-session-per-port rule, so every later attempt on that port, from
-- anyone, is refused. The only timeout in the system ran after a successful
-- payment, so it never saw this case.
--
-- Two callers, one function:
--   * Lazy: the start-charge function calls it for the one port in front of the
--     driver, so nobody ever waits for the schedule.
--   * Scheduled: every minute for the whole fleet, so the dashboard does not
--     show abandoned sessions as occupied ports.
--
-- Deliberately limited to PENDING sessions. A session stuck at ACTIVE because a
-- charger lost power involves energy that may have been delivered and money
-- already captured, so its resolution is a business decision. Widening this
-- WHERE clause would silently cancel real charging sessions.
--
-- No refund is involved: by definition no payment ever succeeded here.

create or replace function public.expire_stale_pending_sessions(
  p_port_id uuid default null,        -- null = sweep the whole fleet
  p_older_than interval default interval '5 minutes'
)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_count integer;
begin
  -- A data-modifying CTE always runs to completion, so the session and its
  -- payment move together in one statement.
  with stale as (
    update public.sessions
       set status = 'cancelled', stop_reason = 'expired', ended_at = now(), updated_at = now()
     where status = 'pending'
       and created_at < now() - p_older_than   -- created_at is the honest "waiting for payment" clock
       and (p_port_id is null or port_id = p_port_id)
    returning id
  ),
  expired_payments as (
    update public.payments p
       set status = 'failed',
           error_message = 'Payment was not completed in time; the session expired.',
           updated_at = now()
      from stale
     where p.session_id = stale.id and p.status = 'pending'
    returning p.id
  )
  select count(*) into v_count from stale;

  return v_count;
end;
$$;

-- Only the backend and the scheduler call this.
revoke execute on function public.expire_stale_pending_sessions(uuid, interval)
  from public, anon, authenticated;

select cron.schedule(
  'expire-stale-pending-sessions',
  '* * * * *',
  $cron$select public.expire_stale_pending_sessions()$cron$
);
