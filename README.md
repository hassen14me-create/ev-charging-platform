# EV Charging Platform: case study

A complete system for running a public EV charging network. Drivers find a
charger, scan its QR code, pay, and watch the charge live. Operators monitor
and control the whole network from a web dashboard. Chargers talk to the
backend over a live connection, so the system can start, stop and shut them
down remotely and react when something goes wrong.

I designed and built this system myself and used AI while building it to move
faster. I made the design decisions and verified the results.

> **Status, stated plainly.** The payment gateway is a stub: the flow around it
> (checkout, webhook, idempotency, refund flagging) is real, but no real money
> ever moved. The system was never launched to the public and the Android app
> was never published to a store. I tested it end to end on one real physical
> charger and on a simulated fleet. The company that commissioned it stopped
> the project midway, so it is unfinished.

## The system

```mermaid
flowchart LR
  D["Driver app<br/>web + Android build"] -->|"scan QR, pay, watch live"| B
  O["Operator dashboard"] -->|"monitor, control, manage content"| B
  B["Backend<br/>edge functions"] <--> DB[("Postgres<br/>security rules, triggers, scheduled jobs")]
  B <-->|"live connection"| C["Chargers<br/>2 independent ports per location"]
  G["Payment gateway"] -->|"webhook"| B
  DB -.->|"realtime updates"| D
  DB -.->|"realtime updates"| O
```

## What it does

**Driver app** (web, with an Android build)
- Map and station list in one view
- Start a charge by scanning the charger's QR code, as a guest or signed in
- Choose how much energy to buy, then pay
- Live charging screen: energy delivered, cost and time remaining
- Sign in with email or Google, password reset, profile
- A request form for businesses that want to advertise on the charger screens

**Operator dashboard** (behind an access gate)
- Locations, ports, live sessions, payments, alerts, audit log
- Per-port emergency controls: force stop, shutdown, reboot, power on
- Manage the content shown on charger screens, with a preview of the loop
- Review advertiser requests through a status workflow

**Backend**
- Start-charge and payment flow for both guest (QR) and signed-in drivers
- A gateway that chargers connect to for status, readings and commands
- Alerts with configurable thresholds, scheduled cleanup jobs, rate limiting,
  push and email notifications
- A simulator that speaks the same protocol as the hardware

## Problems worth a closer look

1. **A payment can't be faked from the app.** Only the gateway's webhook can
   mark a payment successful, the price is always computed on the server, and
   clients have no direct write access to billing tables.
   → [`charge-flow.ts`](code/backend/charge-flow.ts),
   [`row-level-security-examples.sql`](code/database/row-level-security-examples.sql)
2. **QR codes are single-use and can't be raced.** A token is claimed by one
   atomic database update, and the charger port comes from the token, never
   from the caller.
   → [`single-use-qr-tokens.sql`](code/database/single-use-qr-tokens.sql)
3. **Two cars can't be started on the same port.** An application-level check
   leaves a gap, so a database rule closes it.
   → [`one-active-session-per-port.sql`](code/database/one-active-session-per-port.sql)
4. **Paid but the charger never started? The system notices.** A watchdog flags
   the session and raises a critical alert. Commands to safety-critical
   equipment get the same treatment: they must be acknowledged or an alert
   fires. → [`docs/alerting-and-commands.md`](docs/alerting-and-commands.md)
5. **One abandoned payment can't block a port forever.** Stale pending sessions
   are released both lazily and by a scheduled job.
   → [`expire-stale-pending-sessions.sql`](code/database/expire-stale-pending-sessions.sql)
6. **Rate limiting that works on stateless functions,** with the counter in the
   database. → [`rate-limiter.sql`](code/database/rate-limiter.sql)
7. **Splitting "station" into location and port** while the system was live in
   test, without silently breaking any function that referenced the old table.
   → [`docs/stations-and-ports.md`](docs/stations-and-ports.md)
8. **Alerts that are configurable and fire once per crossing,** not on every
   reading. → [`alert-thresholds.sql`](code/database/alert-thresholds.sql)
9. **Realtime connections across stateless instances:** a first design that
   kept connections in memory failed under load, and the fix was routing
   commands through per-port broadcast channels plus a connection-token guard.
   → [`docs/problems-and-fixes.md`](docs/problems-and-fixes.md)
10. **A screen that tells the truth** when its realtime connection drops.
    → [`live-session-screen.tsx`](code/frontend/live-session-screen.tsx)

More, with symptoms, causes and fixes: [`docs/problems-and-fixes.md`](docs/problems-and-fixes.md).

## By the numbers

19 database tables · 63 migrations · 6 edge functions · 30+ row-level security
policies · 2 front ends (driver app, operator dashboard) · a simulator that
runs a fleet of 12 simulated ports

## Stack

React 19 and TanStack Start (Vite, Tailwind CSS) · Supabase (Postgres, Auth,
Realtime, Storage, Edge Functions on Deno, pg_cron, pg_net, Vault) ·
Leaflet for the map · Capacitor for the Android build · Resend for email

## Read next

| | |
|---|---|
| [How it works](docs/how-it-works.md) | The charge flow step by step, with diagrams |
| [Architecture and trust](docs/architecture-and-trust.md) | Who is trusted with what, and the data model |
| [Stations and ports](docs/stations-and-ports.md) | The location/port split and how it was done safely |
| [Alerting and commands](docs/alerting-and-commands.md) | Thresholds, edge-triggered alerts, acknowledgements |
| [Screen content sync](docs/screen-content-sync.md) | How ad content reaches the charger screens |
| [Testing](docs/testing.md) | The simulator, what was tested, and what was not |
| [Problems and fixes](docs/problems-and-fixes.md) | What went wrong and what I changed |
| [Decisions and trade-offs](docs/decisions-and-tradeoffs.md) | Why it is built this way |
| [Infrastructure](docs/infrastructure.md) | What runs where |

## About the code in this repository

The excerpts are short, trimmed and generalized. Names, URLs, keys, prices,
locations and the charger protocol are removed or replaced. They show the
design and are not runnable as they stand. The full project belongs to the
company that commissioned it. This repository does not contain it.

All rights reserved.
