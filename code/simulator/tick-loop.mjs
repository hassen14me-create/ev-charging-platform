// Excerpt: the simulator's core loop.
//
// Trimmed and generalized: the real protocol, field names and electrical
// constants are removed. It shows the design and is not runnable.
//
// The lesson: ONE reading drives everything.
//
// The first version computed delivered energy from its own independent rate,
// completely disconnected from the electrical readings reported at the same
// moment. A low-voltage dip changed nothing about how much energy that moment
// delivered, and the two numbers could disagree arbitrarily. That made the
// simulator useless for testing anything that depends on the relationship.
//
// Now there is exactly one loop. It draws one electrical reading, reports it,
// and, if a session is active, uses that same reading to compute the energy
// that same interval delivered.

const INTERVAL_MS = 3000;
const PHASE_FACTOR = Math.sqrt(3);   // three-phase power, so the numbers are plausible

let session = null;                  // { id, kwh, targetKwh } or null

// Slow random walk with a gentle pull back toward a baseline, so values drift
// realistically instead of jumping.
function randomWalk(value, baseline, step, min, max) {
  const pull = (baseline - value) * 0.05;
  const noise = (Math.random() - 0.5) * step;
  return Math.min(max, Math.max(min, value + pull + noise));
}

// Occasionally cross each alert threshold on purpose, so a running fleet
// exercises every alert path instead of sitting in the safe zone forever. The
// chance is configurable per run.
//
// Idle is 0 V / 0 A. That is the healthy reading, and anything else while idle
// is the "power present while idle" condition the database treats as critical,
// so an occasional idle glitch is worth generating too.
function nextElectrical() {
  /* returns { voltage, amperage } according to the above */
}

function tick() {
  const { voltage, amperage } = nextElectrical();
  send({ type: "readings", voltage, amperage, /* temperatures, timestamp */ });

  if (!session) return;

  // Same reading, same interval: energy is derived, never independent.
  const powerKw = (voltage * amperage * PHASE_FACTOR) / 1000;
  const kwhThisTick = (powerKw * INTERVAL_MS) / 3_600_000;
  session.kwh = Math.round((session.kwh + kwhThisTick) * 100) / 100;

  send({ type: "meter", session_id: session.id, kwh: session.kwh });
  if (session.kwh >= session.targetKwh) endSession("amount_reached");
}

// A shutdown command makes the simulator behave like powered-off hardware:
// it keeps its connection but stops sending readings, then sends one final
// all-zero reading. Power-on restarts the loop.
function onShutdown() {
  clearInterval(timer);
  timer = null;
  send({ type: "readings", voltage: 0, amperage: 0 });
}

// send() writes to the live connection. endSession() reports the end and the reason.
let timer = setInterval(tick, INTERVAL_MS);
