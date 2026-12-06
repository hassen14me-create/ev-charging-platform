-- Excerpt: at most one session in flight per charging port.
--
-- Trimmed and generalized. It shows the design and is not a runnable migration.
--
-- Nothing enforced this at first. The only guards were an "is the port
-- online?" check in the backend and a disabled button in the UI. Two
-- simultaneous requests (two QR scans, or a double tap) could both pass every
-- check and both insert.
--
-- A partial unique index closes the gap. Postgres enforces it atomically
-- across concurrent transactions, so the second INSERT fails outright
-- (error 23505) and the backend turns that into a clean "port already in
-- use" response.
--
-- It only covers pending and active sessions. Once a session is completed,
-- cancelled, failed or interrupted, the port is free again.
--
-- The index was created per location first, then re-created per port when the
-- location/port split happened (see docs/stations-and-ports.md). Two cars at one
-- location are two sessions on two different ports, and both are allowed.

create unique index sessions_one_active_per_port
  on public.sessions (port_id)
  where status in ('pending', 'active');
