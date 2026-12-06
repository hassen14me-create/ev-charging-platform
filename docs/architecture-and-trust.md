# Architecture and trust

## Parts

```mermaid
flowchart TB
  subgraph Clients
    D["Driver app"]
    O["Operator dashboard"]
    P["Charger ports"]
    G["Payment gateway"]
  end
  subgraph Backend
    F1["start-charge + webhook function"]
    F2["charger gateway function"]
    F3["operator command function"]
    F4["screen content sync function"]
    F5["push + alert notification functions"]
  end
  DB[("Postgres<br/>tables, policies, triggers,<br/>scheduled jobs")]
  D --> F1
  G --> F1
  P <--> F2
  O --> F3
  F1 --> DB
  F2 --> DB
  F3 --> F2
  DB -->|"trigger"| F4
  DB -->|"trigger or schedule"| F5
  F4 --> F2
  DB -.->|"realtime"| D
  DB -.->|"realtime"| O
```

Six edge functions: start-charge and payment webhook, the charger gateway, an
operator command proxy, screen content sync, push notifications and operator
alert notifications.

## Who is trusted with what

| Caller | How it proves itself | What it can do |
|---|---|---|
| Driver app | The driver's login token, limited by row-level security | Read its own sessions and payments, cancel its own active session, claim a refund for its own failed session |
| Public QR page | A single-use token | Start one charge attempt on the port the token belongs to |
| Charger port | A fleet secret over its live connection | Report status and readings, request QR tokens, confirm sessions and commands. It can only write rows for the port it authenticated as, whatever the message says. |
| Payment gateway | Webhook secret (a placeholder for real per-gateway signatures) | Mark a payment successful or failed |
| Operator | Login with an admin role, behind an access gate | Everything in the dashboard |
| Database triggers | Their own secret, held in a vault | Call the sync and notification functions |
| Backend functions | Service role | All writes to sessions, payments and alerts |

Principles:

- **Clients have no write access to billing tables.** Early on, row-level
  policies on sessions and payments allowed any signed-in user to rewrite their
  own rows. Those were removed, and every write now goes through the backend.
  The only exceptions are two narrow, column-locked policies: cancel your own
  active session and refund your own failed one.
- **Identity comes from verified tokens, never from request bodies.**
- **Functions that authenticate in their own way** (chargers, gateway webhook,
  trigger-called functions) turn off the platform's JWT check explicitly and do
  the check in code. Functions that serve real logged-in users keep the check
  on as a first gate.
- **Row-level security stays enabled on every table,** even those only the
  backend touches, so a future mistake cannot silently expose them. Tables with
  no client access get explicit deny policies.
- **Execute rights on internal functions are revoked** from public roles.

Known gap, deliberately deferred: one fleet secret authenticates every
charger. Per-port credentials are the right next step and the schema split was
done first so that change can be reviewed on its own.

## Data model (simplified)

```mermaid
erDiagram
  stations ||--|{ ports : "has two"
  ports ||--o{ sessions : hosts
  sessions ||--o| payments : "paid by"
  ports ||--o{ qr_tokens : issues
  ports ||--o{ alerts : raises
  ports ||--o{ station_commands : receives
  sessions ||--o{ notifications : triggers
  users ||--o{ sessions : owns
  users ||--o{ user_roles : has
```

Other tables: advertiser requests, screen content, device tokens for push,
saved payment methods (deferred), admin audit log, alert thresholds, alert
cooldowns, rate limits, profiles. 19 tables in total.
