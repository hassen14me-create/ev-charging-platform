# Alerting and commands

## Alerts are produced by the database, not by the gateway

The charger gateway writes raw readings to the port row and does no judging.
Three triggers on those columns decide what counts as abnormal (voltage and
two temperature readings). Offline and session-failed alerts are triggers
too. Putting the logic in the database means every writer, present and future,
gets the same behavior, and the gateway code stays simple.

A bug that taught me this: an earlier version of the gateway also raised its
own offline and failure alerts, and the triggers raised them as well, so every
event produced two alerts. The gateway's copy was removed.

### Configurable thresholds

Every threshold lives in a **single-row configuration table,** not in function
bodies. Changing one is a plain `UPDATE`: no migration, no redeploy. The row
is forced to be unique with a primary key on a constant boolean plus a check
constraint, so every trigger can read it without a `WHERE` clause.

This replaced hardcoded numbers that had been tuned for the simulator's
fictional electrical model, which was wrong for real mains power. See
[`alert-thresholds.sql`](../code/database/alert-thresholds.sql).

### Edge-triggered, not level-triggered

An alert fires when a reading **crosses** a threshold (old value on one side,
new value on the other), not on every reading while it stays there. A port
sending readings every few seconds would otherwise produce hundreds of
identical alerts for one event.

### Context-aware: voltage depends on what the port is doing

- **While charging,** voltage below the critical floor is a critical alert.
- **While idle,** any voltage or current at all is the alert. Power present at a
  connector nothing is plugged into suggests a stuck relay.
- Both are scoped **per port,** not per location. Otherwise a car charging on
  one port would suppress the idle-power alert on its sibling.
- Temperatures are unconditional: they exist whether or not a car is plugged in.

I also removed a current ceiling I had added as a placeholder. Once the
hardware team confirmed there was no real limit to enforce, an alert on an
invented number was worse than no alert.

### Getting alerts to people

A scheduled sweep picks up critical alerts that have not been sent, groups
them by port and type, applies a cooldown per group (a flapping connection
should not send a message per flap), and sends one digest. Suppressed counts
carry over so the next message says how many were held back.

## Commands to equipment

Dispatching a command used to return "success" the moment a broadcast was
**sent.** The broadcast channel has no delivery acknowledgement. A port that
never received a shutdown looked identical to one that executed it. For
safety-critical commands, that gap matters most.

The fix is the same pattern used elsewhere in the system (the start-charge
watchdog, the content sync reports):

1. Before dispatching, record the command in a table with a generated id and
   include the id in the broadcast.
2. The port replies with that id and a result. A reported failure raises an
   alert immediately.
3. A watchdog waits a few seconds. If the command is still unacknowledged, it
   raises an alert. Shutdown is **critical;** the others are warnings.

Two commands are deliberately excluded because each already has its own
resolution path: starting a session (the start-charge watchdog) and stopping
one (the port's own end report).

### Operator commands never expose the key

The browser never holds the key that authorizes commands. It calls an
authenticated proxy function, which checks the caller's role. Operators can
issue any command. A driver can only stop the session they own, on the port
where it is running. Starting a session is not available through the proxy at
all, because that belongs to the payment path.

### A bug worth remembering

Before the proxy existed, "Emergency Shutdown" and "Reboot" in the dashboard
only updated database columns and inserted an alert. Nothing was ever sent to a
port. Even after wiring it up, a cross-origin misconfiguration silently broke
every real dispatch. The lesson: a control that looks like it works is not
evidence that it does. The checks that count are the ones that watch the
actual effect.
