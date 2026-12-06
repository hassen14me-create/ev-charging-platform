-- Excerpt: single-use QR tokens.
--
-- Trimmed and generalized. It shows the design and is not a runnable migration.
--
-- A charger port asks the backend for a token over its live connection and
-- shows it as a QR code. A public endpoint redeems the token to start a
-- charge, so the public caller needs no login and never sees a shared secret.
--
-- Security notes:
--   * The port comes from this row, never from the caller.
--   * Redeeming is one atomic UPDATE (see charge-flow.ts):
--         update qr_tokens set used_at = now()
--         where token = $1 and used_at is null and expires_at > now()
--     The WHERE clause decides the winner, so there is no SELECT-then-UPDATE
--     race. Two simultaneous scans cannot both succeed.
--   * No policies are defined. Only the backend's service role touches this
--     table. Row-level security is still enabled so a future mistake cannot
--     silently expose it.

create table public.qr_tokens (
  token       text primary key,
  port_id     uuid not null references public.ports(id) on delete cascade,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);

create index qr_tokens_port_id_idx    on public.qr_tokens (port_id);
create index qr_tokens_expires_at_idx on public.qr_tokens (expires_at);

alter table public.qr_tokens enable row level security;
