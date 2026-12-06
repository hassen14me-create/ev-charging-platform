# Infrastructure

| Piece | Used for |
|---|---|
| **Postgres** (Supabase) | All data, row-level security, triggers, functions |
| **Auth** (Supabase) | Email and password, Google sign-in, password reset, role checks via a roles table |
| **Realtime** | Live updates to the driver app and dashboard, and per-port command channels |
| **Storage** | Advertiser media, with upload rules and public read |
| **Edge functions** (Deno) | Six functions. Some turn off the platform's JWT check and authenticate in code. See [architecture and trust](architecture-and-trust.md). |
| **pg_cron** | The every-minute cleanup of stale pending sessions and the alert sweep |
| **pg_net** | Triggers call edge functions over HTTP, asynchronously |
| **Vault** | The secret that database triggers send as their bearer token, kept out of migration files |
| **Resend** | Transactional email, set up as the project's SMTP, with the sending domain authenticated |
| **GitHub** | Source of truth. The front ends deploy from it. |
| **Capacitor** | Wraps the driver app as an Android build, with a push notification plugin |
| **Leaflet** | The map, on free map tiles |

## Practices

- **Migrations, with a baseline.** 63 migrations, plus a generated baseline of
  the live schema for the tables that predate them.
- **Secrets are never in the repository.** Function secrets are set through the
  platform's secret store, and database-side secrets through the vault. Local
  environment files are ignored. Examples use placeholders.
- **A security advisor pass** was run on the database and its findings fixed:
  function search paths pinned, execute rights revoked from public roles,
  missing foreign-key indexes added, row-level policies consolidated for
  performance and explicit deny policies added for backend-only tables.
- **A full database backup** was taken and verified during a system audit.
- **Sign-in redirect handling** was tested end to end, including the allow-list
  for redirect URLs. A wrong base URL there once sent a driver to the wrong
  host after a successful login.
- **The operator dashboard sits behind an access gate** on a hard-to-guess
  address, with its own login on top.
