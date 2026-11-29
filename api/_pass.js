// A QR (PromptPay) payment buys a plan once, for one of the terms in _data/passes.json (30 days to 1 year). Stripe cannot charge PromptPay again by itself, so there is no
// subscription: the plan simply ends (api/_tiers.js reads period_end). The Checkout session id sits in
// pt_profiles.stripe_subscription_id, which marks the row as a pass and keeps a late event of an old card subscription
// from touching it.
const { sb } = require("./_lib");
const { PRICING, isPass } = require("./_tiers");

const TERMS = require("./_data/passes.json").terms;
const DAY = 864e5, PLANS = ["paid", "premium"];
// the term asked for; none means 30 days, an unknown one is null
const termOf = (id) => TERMS.find((t) => t.id === (id == null ? "30d" : id)) || null;
const running = (p, now = Date.now()) => !!p && isPass(p.stripe_subscription_id) && p.sub_status === "active" && Date.parse(p.period_end) > now;
const cardSubscriber = (p, now = Date.now()) => !!p.stripe_subscription_id && !isPass(p.stripe_subscription_id) && ["active", "trialing"].includes(p.sub_status) && Date.parse(p.period_end) + DAY > now;

// What the profile holds after paying for `plan`. Unused days are never lost: they are carried over at their money value,
// into the higher of the two plans.
function extend(p, plan, days, now = Date.now()) {
  const held = running(p, now) ? p.plan : null, result = held === "premium" ? "premium" : plan;
  const left = held ? Date.parse(p.period_end) - now : 0;
  const ms = (left * (held ? PRICING[held].thb : 0) + days * DAY * PRICING[plan].thb) / PRICING[result].thb;
  return { plan: result, period_end: new Date(now + ms).toISOString() };
}

// Applied sessions are kept for good (pt_av_cache is never pruned; its primary key makes a repeat a no-op), because
// Stripe can resend an event days later.
async function record(sessionId) {
  const r = await sb("pt_av_cache", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=minimal" }, body: JSON.stringify({ key: "pass/" + sessionId, payload: { applied: true }, fetched_at: new Date().toISOString() }) });
  if (!r.ok) throw new Error(`Pass record not stored (HTTP ${r.status})`);
}

// A paid Checkout session -> the plan. Safe to call any number of times for the same session; throws to make Stripe retry.
async function applyPass(session) {
  if (session.mode !== "payment" || !session.metadata || session.metadata.kind !== "pass") return null;   // somebody else's payment
  if (session.payment_status !== "paid") return null;   // checkout.session.async_payment_succeeded follows
  const plan = session.metadata.plan, userId = session.client_reference_id || session.metadata.user_id;
  const term = termOf(session.metadata.term);
  if (!PLANS.includes(plan) || !term || !userId || session.currency !== "thb" || session.amount_total !== term.thb[plan] * 100) throw new Error("Pass payment does not match a plan");
  const read = async (path) => { const r = await sb(path); if (!r.ok) throw new Error(`Pass lookup failed (HTTP ${r.status})`); return r.json(); };
  const p = (await read(`pt_profiles?user_id=eq.${encodeURIComponent(userId)}&select=*`))[0];
  if (!p) throw new Error("Pass payment has no profile");
  if ((await read(`pt_av_cache?key=eq.${encodeURIComponent("pass/" + session.id)}&select=key`)).length) return null;
  // applied but not yet on record (the write below failed): record it now
  if (p.stripe_subscription_id === session.id) { await record(session.id); return null; }
  if (cardSubscriber(p)) { console.error(JSON.stringify({ event: "billing_pass_needs_refund", session: session.id, reason: "card_subscription_active" })); return null; }
  // the profile only remembers the latest session, so the one about to be replaced must be on record first
  if (isPass(p.stripe_subscription_id)) await record(p.stripe_subscription_id);
  const next = extend(p, plan, term.days);
  // written only if nobody else changed the profile meanwhile: two deliveries at once cannot both add days
  const guard = p.updated_at ? `&updated_at=eq.${encodeURIComponent(p.updated_at)}` : "";
  const w = await sb(`pt_profiles?user_id=eq.${encodeURIComponent(userId)}${guard}&select=user_id`, { method: "PATCH", headers: { Prefer: "return=representation" },
    body: JSON.stringify({ ...next, sub_status: "active", stripe_subscription_id: session.id, stripe_customer_id: session.customer || p.stripe_customer_id, updated_at: new Date().toISOString() }) });
  const rows = w.ok ? await w.json() : [];
  if (rows.length !== 1) throw new Error(`Pass update did not confirm (HTTP ${w.status})`);
  await record(session.id);   // throws, so Stripe retries until it is stored
  return { userId, plan: next.plan };
}

module.exports = { TERMS, termOf, isPass, running, cardSubscriber, extend, applyPass };
