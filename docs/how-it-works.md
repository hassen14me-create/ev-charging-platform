# How it works

## 1. Starting a charge

```mermaid
sequenceDiagram
  participant P as Charger port
  participant D as Driver app
  participant B as Backend
  participant DB as Database
  participant G as Payment gateway

  P->>B: ask for a single-use QR token over its live connection
  B->>DB: store token (short expiry)
  P-->>D: shows the QR code
  D->>B: start charge (token, energy amount, payment method)
  B->>DB: claim token atomically, create pending session + pending payment
  B-->>D: checkout link
  D->>G: pays
  G->>B: webhook: payment successful
  B->>DB: mark payment successful (first delivery only)
  B->>P: start command
  P->>B: confirms the session started
  B->>DB: session becomes active
  DB-->>D: realtime updates (energy, cost, time left)
  Note over B,DB: No confirmation within about 20 s:<br/>session fails, critical alert asks for a refund
```

1. **The port asks for a token** over its existing live connection and shows
   it as a QR code. Tokens are single-use and expire after minutes.
2. **The driver scans.** The app sends the token, the energy amount and the
   payment method. A guest can do this. If the driver is signed in, the app
   also sends a login token, which must be valid, and the session is attributed
   to that user. A login token that is present but invalid is an error, not a
   reason to quietly fall back to a guest session.
3. **The backend claims the token** with one database update. Whether it wins
   is decided by that statement alone. A follow-up lookup only chooses the
   error message (unknown, already used, expired).
4. **The port comes from the token,** never from the request, so a caller
   cannot target a different port than the one whose screen showed the code.
5. **The price is computed on the server** from the port's own price. The
   caller picks how much energy they want, never how much they pay. A request
   that would round to a free session is rejected.
6. **A pending session and a pending payment are created.** If the port is
   already busy, a database rule rejects the second session.
7. **The driver pays.** Only the gateway's webhook can mark a payment
   successful or failed. The app never gets to claim a result.
8. **The backend tells the port to start,** then waits for the port's own
   confirmation. No confirmation means the session is marked failed and a
   critical alert asks for a refund.
9. **The app updates live** from the database while the charge runs.

## 2. Stopping a charge

| Who stops it | What happens |
|---|---|
| The port itself (amount reached, car full, fault) | The port reports the end and the reason. The reason decides whether the session counts as completed or failed. An unknown or missing reason is stored as interrupted and raises a warning for review instead of looking like a normal success. |
| The driver | A security rule allows exactly one transition on their own session: active to cancelled. A trigger locks every other column, and a backend function sends the stop command to the port. |
| An operator | Force stop, shutdown, reboot and power on are per port. The backend cancels the session first, then dispatches the command, then finalizes the port's state. See [problems and fixes](problems-and-fixes.md) for why that order matters. |

## 3. Staying honest about connectivity

- Ports send readings continuously. A port that has been silent for about 75
  seconds is swept offline. A clean close is handled immediately.
- Online status is guarded by a **connection token** stored on the port row.
  Two connections for the same port can land on different instances, and
  without the guard, closing the older one would mark a still-connected port
  offline.
- A session is never touched by a disconnect. Only an explicit end closes it,
  so a port that reconnects after a network drop simply resumes.

## 4. Background jobs

- **Every minute:** release sessions that stayed pending past the payment
  window. The same function also runs on demand when a driver tries to start a
  charge, so nobody is ever told to wait for the schedule.
- **Scheduled alert digest:** critical alerts are batched into a summary for
  operators, with a cooldown per port and alert type so a flapping port does
  not flood them.

## 5. Failure handling

| Failure | Behavior |
|---|---|
| Rate limiter database error | The request is let through. A broken limiter must not stop real charging. |
| Duplicate gateway webhooks | Only the first delivery has an effect. |
| Payment succeeded but the port never confirmed | Session fails, critical refund alert. |
| Start command could not be sent | Same, immediately. |
| Realtime connection drops on the driver's screen | The screen says live updates are paused and keeps polling instead of showing stale numbers as live. |
| A safety-critical command is never acknowledged | Alert after a short timeout. |
