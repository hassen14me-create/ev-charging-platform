// Excerpt: start-charge and payment-confirmation flow (edge function, Deno).
//
// Trimmed and generalized: names, URLs, prices and the charger protocol are
// removed, so this shows the design and is not a runnable service.
//
// Ideas shown here:
//   - the caller never supplies the amount or the port: the server derives both
//   - identity comes only from a verified login token, never from the body
//   - only the payment gateway's webhook can mark a payment successful
//   - webhooks are idempotent
//   - a missing charger confirmation triggers a refund alert instead of silence
//   - the rate limiter fails open

import { createClient } from "npm:@supabase/supabase-js@2";

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);
const anonAuth = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_ANON_KEY")!,
  { auth: { persistSession: false } },
);

const MAX_KWH_PER_SESSION = 100;      // flat sanity cap, not a per-port figure
const CONFIRM_TIMEOUT_MS = 20_000;    // how long to wait for the charger to confirm
type PaymentMethod = "card" | "wallet";

// Callers disagree on casing and always will. Accept any casing, and only ever
// write the canonical form. (Matching case-sensitively once rejected every real
// request from the app.)
const METHODS = new Map<string, PaymentMethod>([["card", "card"], ["wallet", "wallet"]]);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// --- 1. Rate limit, failing open ---------------------------------------------
async function enforceRateLimit(key: string): Promise<Response | null> {
  const { data: allowed, error } = await admin.rpc("check_rate_limit", {
    p_key: key, p_max_requests: 20, p_window_seconds: 300,
  });
  if (error) { console.error("rate limiter failed, failing open:", error.message); return null; }
  return allowed ? null : json({ error: "Too many requests" }, 429);
}

// --- 2. Identity ---------------------------------------------------------------
// user_id is NEVER read from the request body. Only a verified login token can
// attribute a session to a user. A token that is present but invalid is an
// error, not a reason to quietly fall back to a guest session.
async function resolveUser(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!token) return { ok: true as const, userId: null };       // genuine guest
  const { data, error } = await anonAuth.auth.getUser(token);
  if (error || !data.user) return { ok: false as const, error: "invalid token" };
  return { ok: true as const, userId: data.user.id };
}

// --- 3. Validation -------------------------------------------------------------
function validate(targetKwh: unknown, method: unknown) {
  if (typeof targetKwh !== "number" || !Number.isFinite(targetKwh) || targetKwh <= 0)
    return { ok: false as const, error: "target_kwh must be a positive number" };
  if (targetKwh > MAX_KWH_PER_SESSION)
    return { ok: false as const, error: "target_kwh is over the per-session cap" };
  const canonical = typeof method === "string" ? METHODS.get(method.trim().toLowerCase()) : undefined;
  if (!canonical) return { ok: false as const, error: "unsupported payment method" };
  return { ok: true as const, method: canonical };
}

// --- 4. Single-use QR token ----------------------------------------------------
// One UPDATE decides the winner, so two simultaneous scans cannot both succeed.
// The follow-up SELECT only picks a helpful error message.
async function claimQrToken(token: string) {
  const now = new Date().toISOString();
  const { data: claimed } = await admin
    .from("qr_tokens").update({ used_at: now })
    .eq("token", token).is("used_at", null).gt("expires_at", now)
    .select("port_id").maybeSingle();
  if (claimed) return { ok: true as const, portId: claimed.port_id as string };

  const { data: row } = await admin.from("qr_tokens").select("used_at").eq("token", token).maybeSingle();
  if (!row) return { ok: false as const, status: 404, error: "unknown token" };
  if (row.used_at) return { ok: false as const, status: 409, error: "token already used" };
  return { ok: false as const, status: 410, error: "token expired" };
}

// --- 5. Create the pending session and payment ---------------------------------
// portId is already trusted: it came from a claimed token. The amount is
// computed here and never read from the caller.
async function startChargeAttempt(portId: string, userId: string | null, kwh: number, method: PaymentMethod) {
  const { data: port } = await admin.from("ports")
    .select("is_online, currency, price_per_kwh").eq("id", portId).maybeSingle();
  if (!port) return json({ error: "unknown port" }, 404);
  if (!port.is_online) return json({ error: "port is offline" }, 409);

  // Free a port blocked by an abandoned payment before deciding it is busy.
  // The scheduled sweep does the same fleet-wide, but nobody should wait for it.
  await admin.rpc("expire_stale_pending_sessions", { p_port_id: portId });

  const amount = Math.round(kwh * port.price_per_kwh * 100) / 100;
  if (amount <= 0) return json({ error: "computed amount is zero" }, 400);   // never a free session

  // The partial unique index (one pending/active session per port) is the real
  // guard. A check-then-insert leaves a race window, so a lost race lands here
  // as code 23505 and becomes the same clean 409.
  const { data: session, error } = await admin.from("sessions").insert({
    port_id: portId, user_id: userId, status: "pending",
    target_kwh: kwh, total_cost: amount, currency: port.currency,
  }).select("id").single();
  if (error?.code === "23505") return json({ error: "port already in use" }, 409);
  if (error || !session) return json({ error: "could not create session" }, 500);

  const { data: payment, error: payErr } = await admin.from("payments").insert({
    session_id: session.id, user_id: userId, amount, currency: port.currency,
    payment_method: method, status: "pending",
  }).select("id").single();
  if (payErr || !payment) {
    await admin.from("sessions").update({ status: "failed" }).eq("id", session.id);  // no orphan
    return json({ error: "could not create payment" }, 500);
  }

  const gateway = await initiateGatewayPayment(method, amount, port.currency, payment.id);
  await admin.from("payments").update({ gateway_reference: gateway.reference }).eq("id", payment.id);
  return json({ session_id: session.id, amount, checkout_url: gateway.checkoutUrl, status: "pending" });
}

// --- 6. Webhook: the only place a payment becomes "successful" ------------------
async function handleWebhook(req: Request) {
  if (!verifySignature(req)) return json({ error: "unauthorized" }, 401);

  const { gateway_reference, status } = await req.json();
  const { data: payment } = await admin.from("payments")
    .select("id, status, session_id").eq("gateway_reference", gateway_reference).maybeSingle();
  if (!payment) return json({ error: "unknown reference" }, 404);

  // Gateways retry. Only the first delivery for a payment may do anything.
  if (payment.status !== "pending") return json({ ok: true, note: "already processed" });

  if (status === "failed") {
    await admin.from("payments").update({ status: "failed" }).eq("id", payment.id).eq("status", "pending");
    await admin.from("sessions").update({ status: "failed" }).eq("id", payment.session_id).eq("status", "pending");
    return json({ ok: true });
  }

  // Compare-and-set: losing a race to a concurrent delivery returns no row, so we stop.
  const { data: won } = await admin.from("payments")
    .update({ status: "successful", paid_at: new Date().toISOString() })
    .eq("id", payment.id).eq("status", "pending").select("id").maybeSingle();
  if (!won) return json({ ok: true, note: "already processed" });

  const { data: session } = await admin.from("sessions")
    .select("id, port_id, target_kwh").eq("id", payment.session_id).maybeSingle();
  if (!session) return json({ ok: true, warning: "payment not linked to a session" });

  const sent = await dispatchStartToPort(session.port_id, session.id, session.target_kwh);
  if (!sent) {
    await flagForRefund(session.id, session.port_id, payment.id, "start command could not be sent");
    return json({ ok: true, dispatched: false });
  }

  // Answer the gateway now. Keep watching in the background.
  EdgeRuntime.waitUntil(watchForConfirmation(session.id, session.port_id, payment.id));
  return json({ ok: true, dispatched: true });
}

// --- 7. Paid, but did the charger actually start? --------------------------------
async function watchForConfirmation(sessionId: string, portId: string, paymentId: string) {
  await new Promise((r) => setTimeout(r, CONFIRM_TIMEOUT_MS));
  const { data: s } = await admin.from("sessions").select("status").eq("id", sessionId).maybeSingle();
  if (s?.status !== "pending") return;      // confirmed, or it ended another way
  await flagForRefund(sessionId, portId, paymentId, "the charger never confirmed the start");
}

async function flagForRefund(sessionId: string, portId: string, paymentId: string, reason: string) {
  await admin.from("sessions").update({ status: "failed", ended_at: new Date().toISOString() })
    .eq("id", sessionId).eq("status", "pending");   // never overwrite a session that just confirmed

  await admin.from("alerts").insert({
    port_id: portId, session_id: sessionId, type: "payment_failed", severity: "critical",
    title: "Payment captured but the session never started: refund needed",
    message: reason, data: { payment_id: paymentId },
  });
}

// --- Seams and stubs -------------------------------------------------------------
// Only these two functions change when a real gateway arrives:
declare function initiateGatewayPayment(m: PaymentMethod, amount: number, currency: string, paymentId: string):
  Promise<{ reference: string; checkoutUrl: string }>;
declare function verifySignature(req: Request): boolean;   // placeholder: shared secret today
declare function dispatchStartToPort(portId: string, sessionId: string, kwh: number): Promise<boolean>;
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

export { enforceRateLimit, resolveUser, validate, claimQrToken, startChargeAttempt, handleWebhook };
