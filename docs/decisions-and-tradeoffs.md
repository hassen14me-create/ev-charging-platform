# Decisions and trade-offs

| Decision | Why | What it costs |
|---|---|---|
| **The server computes the price.** The caller picks energy, never amount. | Nobody can pay less or more than the listed price, and the amount cannot be tampered with. | A flat sanity cap on energy per session instead of a per-port one, because the schema has a power rating, not an energy limit. The README of that function says so. |
| **The port comes from the QR token, not the request.** | A caller cannot claim a different port than the one that showed the code. | A token is burned the moment it is claimed, even if the attempt then fails. A retry needs a new QR code. Simple, single-use semantics over a "put it back" mechanism. |
| **Guest checkout is supported.** Browsing, paying and watching a charge work without an account. | Scanning a code at a charger should not require signing up. | Sessions can be unattributed, so features that need a user (push, refunds) only work for signed-in drivers. |
| **Race protection in the database, not in code.** | A check-then-insert in application code always leaves a gap. A partial unique index closes it atomically. | The application still pre-checks for a clean error message. The index is the real guard. |
| **A fixed-window rate limiter in a table.** | One atomic statement, no cleanup job, accurate across stateless instances. | A burst of up to double the limit can pass at a window boundary. It caps abuse. It does not meter exactly. |
| **The limiter fails open.** | A limiter outage must not stop real charging. | Briefly lost protection if the database errors. |
| **Rename the table instead of adding a child.** | Every foreign key already meant "port", so no value had to change. | Every function referencing the old table had to be rewritten in the same migration. |
| **Alert logic lives in database triggers.** | Every writer gets the same behavior. | Harder to unit test than application code. The simulator covers it. |
| **Global alert thresholds in one table.** | Tunable without a deploy. | No per-port overrides. Reconciling those with the global table is a bigger design question I left open on purpose. |
| **Full-list content pushes.** | The port cleans itself up, with no delete protocol to get wrong. | Larger messages. No delivery acknowledgement at the transport level, so reports back from the port carry that job. |
| **Hard cutover for the renamed identifier.** | Silently accepting an old name for something that now means two boards is the wrong kind of compatible. | Nothing was deployed, so no compatibility window was needed. |
| **Keep the payment gateway behind two seams.** | Only two functions change when the real gateway arrives: initiating a payment and verifying the webhook signature. | The webhook uses a placeholder shared secret, and the docs say plainly not to trust it against a real gateway. |
| **Refunds are flagged, not executed.** | The gateway's refund API was unknown. A critical alert for a human beats a guess. | Manual work per incident. |
| **Defer per-port credentials.** | One fleet secret is a known gap. I kept it out of the schema split so the credential model and the rename were not reviewed as one change. | A real gap. Documented as the next step. |

## What I would do with more time

- Real gateway integration, with signature verification per gateway
- Per-port credentials, stored hashed on the port row
- Automatic recovery for a port that loses power mid-session, once the business
  rule for refunds is decided
- Reconcile the two meanings of the online flag
- Automated tests for the database triggers
