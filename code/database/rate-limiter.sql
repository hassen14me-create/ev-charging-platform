-- Excerpt: a small, reusable rate limiter for public backend functions.
--
-- Trimmed and generalized. It shows the design and is not a runnable migration.
--
-- Why it lives in the database: backend functions are stateless and
-- short-lived. An in-memory counter would under-count under concurrency and
-- after restarts, which looks like protection without enforcing anything. One
-- atomic UPSERT per request is the right primitive. Postgres' own row lock on
-- the key serializes concurrent requests for the same key, so the count stays
-- accurate however many function instances are running.
--
-- Design choices:
--   * A plain fixed window: one row per key, reset when the window has passed.
--     No cleanup job is needed, because the table grows with the number of
--     distinct keys, not with traffic.
--   * Accepted trade-off: a burst of up to 2x the limit can pass at a window
--     boundary. This caps abuse. It does not meter exactly.
--   * No policies. Only the backend's service role calls it. Row-level
--     security stays enabled as a safety net.
--   * The caller decides what to do on a database error. Here it lets the
--     request through (fail open), because a limiter outage must not stop
--     real charging.
--
-- A bug fixed later: the first version used now(), which returns the start of
-- the enclosing TRANSACTION, so the window never reset inside a multi-statement
-- transaction. clock_timestamp() always returns the true current time.

create table public.rate_limits (
  key          text primary key,
  window_start timestamptz not null default now(),
  count        integer not null default 1
);

alter table public.rate_limits enable row level security;

create or replace function public.check_rate_limit(
  p_key text,
  p_max_requests integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
  v_now timestamptz := clock_timestamp();
begin
  insert into public.rate_limits as rl (key, window_start, count)
  values (p_key, v_now, 1)
  on conflict (key) do update set
    count = case
      when rl.window_start <= v_now - make_interval(secs => p_window_seconds) then 1
      else rl.count + 1
    end,
    window_start = case
      when rl.window_start <= v_now - make_interval(secs => p_window_seconds) then v_now
      else rl.window_start
    end
  returning count into v_count;

  return v_count <= p_max_requests;
end;
$$;

-- Usage from the backend: one bucket per route and client address, e.g.
--   select check_rate_limit('charge:' || $client_ip, 20, 300);  -- 20 per 5 minutes
-- Separate buckets per route, so busy public traffic cannot starve the
-- signed-in path's budget.
