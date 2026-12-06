# Problems and fixes

Each of these was found while building or testing, and fixed. Written at the
level of pattern: what was wrong, why, what I changed, and what I took from it.

## 1. Billing tables were writable by their owners

- **Symptom:** an audit of row-level policies showed signed-in users could, by
  calling the API directly, rewrite their own session and payment rows. One
  policy had no restriction at all.
- **Cause:** policies scoped only by row ownership, with no column
  restrictions, on tables holding billing state.
- **Fix:** removed those policies. Every write now goes through the backend with
  the service role. Two narrow exceptions exist (cancel your own active
  session, refund your own failed one), and each is paired with a trigger that
  locks every other column.
- **Lesson:** "own your row" is not the same as "may change any column of it".
  Check which writes a client genuinely needs before granting any.

## 2. Every real request was rejected, and nothing said why

- **Symptom:** at the time of a system audit, the charge flow had never
  completed a real charge.
- **Cause:** the app and the test script sent the same value with different
  casing, and the backend matched case-sensitively. A second bug: the public QR
  handler dropped the driver's identity token entirely.
- **Fix:** normalize at the boundary and write only the canonical form to the
  database. Attribute the session to a verified token when one is present.
- **Side effect worth noting:** the dropped identity meant sessions were
  unattributed, which silently disabled push notifications, because the
  notification trigger returns early when there is no user.
- **Lesson:** test with the real client, not just the test script. And treat a
  token that is present but invalid as an error. Quietly downgrading to a guest
  is the same silent failure.

## 3. One abandoned payment took a port out of service

- **Symptom:** a driver taps "charge", then leaves. Every later attempt on that
  port, from anyone, returned "already in use", indefinitely.
- **Cause:** the pending session occupied the one-active-session rule, and the
  only timeout in the system ran after a successful payment, so it never saw
  this case.
- **Fix:** a function that expires stale pending sessions and fails their
  payments in one statement. It runs lazily when a driver tries to charge (so
  nobody waits) and on a schedule every minute (so the dashboard stays honest).
  It is deliberately limited to **pending** sessions: an active session whose
  charger lost power involves energy that may have been delivered and money
  already captured, so that resolution is a business decision, not a cleanup.
- **Lesson:** every state that blocks a resource needs a way out that does not
  depend on the happy path.

## 4. Emergency shutdown sabotaged itself

- **Symptom:** every shutdown on a connected port failed to dispatch, 100% of
  the time. The mirror-image "power on" always worked.
- **Cause:** the shutdown routine first marked the port offline, then the
  dispatcher checked whether the port was online, read the value it had just
  written, and refused to send. Power on "worked" for the mirror-image reason.
- **Fix:** split the routine in three: cancel the session, dispatch, then mark
  offline and alert. Each runs in the order its dependencies need.
- **Lesson:** one column meant two things (a live connection, and operational
  availability). That overload is why ordering conflicts were possible at all.
  I documented the root cause and left it, rather than pretending the patch
  resolved it.

## 5. A rate limiter that never reset

- **Symptom:** while testing several calls plus a sleep in one transaction, the
  window never expired.
- **Cause:** `now()` returns the transaction's start time, not the real time.
- **Fix:** `clock_timestamp()`.
- **Lesson:** a time-window check must not depend on how its caller structures
  transactions. In production each call was its own transaction, so it was
  probably unreachable. I fixed it anyway.

## 6. Connection routing worked locally and failed under load

- **Symptom:** commands returned "not connected" for ports that were clearly
  online.
- **Cause:** I tracked live connections in an in-memory map. The platform
  routed the command request to a different instance than the one holding the
  port's connection.
- **Fix:** each port subscribes to its own broadcast channel and commands are
  sent on it, so the instance does not matter.
- **Lesson:** stateless instances mean no in-memory routing tables. Anything
  that has to be shared goes through a shared layer.

## 7. Ports flapping offline while connected

- **Symptom:** closing an old duplicate connection marked the port offline
  while a newer connection was alive.
- **Fix:** a connection token stored on the port row. Marking offline succeeds
  only if the token still matches.

## 8. Overwritten provenance

- **Symptom:** every session that went through the payment flow showed the
  wrong "started by" value.
- **Cause:** one upsert handled both "update the existing row" and "create a new
  one", and unconditionally set the field.
- **Fix:** try the update first, never touch that field, and set it only when
  inserting a row that did not exist.

## 9. Controls that did nothing

Covered in [alerting and commands](alerting-and-commands.md): the dashboard's
shutdown and reboot only changed database columns, and a cross-origin
misconfiguration later silently broke the real dispatch. The fix was the
proxy, plus acknowledgements so the system knows a command actually arrived.

## 10. Early tables had no migration

The core tables were created directly against the hosted database and never
captured in migrations, so the repository could not say what shape they had.
I generated a **baseline** of the live schema from the system catalogs and
committed it, and every later migration builds on it.
