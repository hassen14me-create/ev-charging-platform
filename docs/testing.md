# Testing

## The simulator

A command-line simulator speaks the **same protocol as the real hardware**
over a real secure connection, authenticated like a real port. It is not a
mock of the gateway's logic. It:

- runs one port, or a **fleet of 12 ports** (6 locations × 2) with one process
  per port and its own identity, which is also the everyday way to check that
  the two ports at a location are independent
- sends continuous readings with a slow random walk around a realistic
  baseline, plus occasional deliberate excursions past each alert threshold so
  every alert path actually gets exercised
- reacts to every command the gateway can send, including going completely
  silent after a shutdown, as powered-off hardware would
- has an interactive mode to trigger events nothing server-side causes on its
  own: a station-initiated session, a fault, a failed content download, an
  idle power glitch

**One reading drives everything.** The first version computed delivered energy
from its own independent rate, so a low-voltage reading changed nothing about
how much energy that moment delivered, and the two could disagree. Now one loop
draws a reading, reports it, and uses that same reading to compute the energy
it delivered. See [`tick-loop.mjs`](../code/simulator/tick-loop.mjs).

## End-to-end payment test

A script drives the **real** start-charge endpoint, then calls the webhook to
play the gateway confirming payment. Nothing is mocked except the gateway,
which is a stub. Pointed at an online simulated port, it shows the start
command arriving and the port's confirmation coming back.

## What the testing found

Most of the entries in [problems and fixes](problems-and-fixes.md) were found
this way, including bugs that only showed up when the pieces ran together:
the ordering bug in emergency shutdown, duplicate alerts, a rate limiter
window that never reset inside one transaction, and connection flapping from
duplicate connections.

I also ran a load test against the charger gateway. It exposed the
in-memory connection routing problem.

## Tested on real hardware

The system worked end to end on **one real physical charger,** as well as in
simulator sessions.

## Not tested

- A real payment gateway (stubbed) and real refunds (flagged, not executed)
- Real drivers and production traffic
- A full fleet of physical chargers
- The Android build on a store release channel
- Recovery from a charger losing power in the middle of a session. That is
  deliberately not handled automatically, pending a product decision about what
  the right resolution is.
- Per-port credentials (one fleet secret is used)
