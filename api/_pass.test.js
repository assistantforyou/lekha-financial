// Run: node api/_pass.test.js
// QR (PromptPay) payment. Stripe cannot renew PromptPay, so it buys 30 days of a plan once. Offline: Stripe and Supabase are
// fixtures at global fetch. MOCKED: proves the handlers, not the Stripe account.
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { Readable } = require("node:stream");
Object.assign(process.env, { VERCEL_ENV: "preview", SITE_URL: "https://fixture.invalid", SUPABASE_URL: "https://fixture.invalid", SUPABASE_SERVICE_ROLE_KEY: "fixture",
  STRIPE_SECRET_KEY: "sk_test_fixture", STRIPE_WEBHOOK_SECRET: "whsec_fixture", STRIPE_PRICE_PAID: "price_paid", STRIPE_PRICE_PREMIUM: "price_premium" });
const DAY = 864e5;
let profile, marks, sent, listed = [], patchFails = false, markFails = false, sub = null;
global.fetch = async (url, o = {}) => {
  const u = new URL(url), path = u.pathname;
  if (u.hostname === "fixture.invalid") {
    if (path === "/auth/v1/user") return Response.json({ id: "a", email: "a@example.test", email_confirmed_at: "2026-01-01" });
    if (path.endsWith("/pt_rate_hit")) return Response.json(true);
    assert.ok(!path.endsWith("/pt_rate"), "pt_rate rows are deleted after two days: never a record of payments");
    if (path.endsWith("/pt_av_cache")) {
      if (o.method === "POST") { if (markFails) return Response.json({}, { status: 500 }); assert.ok(o.headers.Prefer.includes("ignore-duplicates")); marks.add(JSON.parse(o.body).key); return new Response(null, { status: 201 }); }
      const k = u.searchParams.get("key").slice(3); return Response.json(marks.has(k) ? [{ key: k }] : []);
    }
    if (path.endsWith("/pt_profiles")) {
      if (o.method === "PATCH") {
        const was = u.searchParams.get("updated_at");
        if (was && was !== "eq." + profile.updated_at) return Response.json([]);   // somebody else wrote first
        const or = u.searchParams.get("or"); if (or && profile.stripe_subscription_id && !or.includes("eq." + profile.stripe_subscription_id)) return Response.json([]);
        if (patchFails) return Response.json({}, { status: 500 });
        Object.assign(profile, JSON.parse(o.body)); return Response.json([{ user_id: "a", stripe_customer_id: profile.stripe_customer_id }]);
      }
      return Response.json([{ ...profile }]);
    }
    return Response.json([]);
  }
  if (u.hostname === "api.stripe.com") {
    if (path.startsWith("/v1/prices/")) return Response.json({ id: path.split("/").pop(), active: true, currency: "thb", unit_amount: path.endsWith("price_paid") ? 39900 : 59900, recurring: { interval: "month", interval_count: 1 } });
    if (path === "/v1/customers") return Response.json({ id: "cus_a" });
    if (path === "/v1/checkout/sessions") { sent = Object.fromEntries(new URLSearchParams(o.body)); return Response.json({ url: "https://checkout.stripe.test/x" }); }
    if (path === "/v1/subscriptions") return Response.json({ data: listed });
    if (path.startsWith("/v1/subscriptions/")) return Response.json(sub);
  }
  throw new Error("unexpected request " + url);
};
const checkout = require("./_h/billing/checkout"), webhook = require("./_h/billing/webhook");
const { tierOf } = require("./_tiers"), { publicProfile } = require("./_auth");
const call = async (body) => { const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(d) { this.data = d; return this; } }; await checkout({ method: "POST", headers: { authorization: "Bearer t", host: "fixture.invalid" }, body }, res); return res; };
const event = async (type, object) => {
  const payload = JSON.stringify({ id: "evt_" + Math.random(), livemode: false, type, data: { object } }), t = Math.floor(Date.now() / 1000);
  const req = Readable.from([Buffer.from(payload)]);
  Object.assign(req, { method: "POST", headers: { "stripe-signature": `t=${t},v1=` + createHmac("sha256", "whsec_fixture").update(t + "." + payload).digest("hex") } });
  const res = { setHeader() {}, status(c) { this.code = c; return this; }, json() { return this; }, end() { return this; } };
  await webhook(req, res); return res.code;
};
const session = (id, plan, over = {}) => ({ id, mode: "payment", payment_status: "paid", currency: "thb", amount_total: plan === "premium" ? 59900 : 39900, client_reference_id: "a", customer: "cus_a", metadata: { kind: "pass", plan, user_id: "a" }, ...over });
const termSession = (id, plan, term, thb) => session(id, plan, { amount_total: thb * 100, metadata: { kind: "pass", plan, user_id: "a", term } });
const fresh = (extra = {}) => { profile = { user_id: "a", email: "a@example.test", plan: "free", updated_at: "2026-01-01T00:00:00+00:00", ...extra }; marks = new Set(); sent = null; listed = []; patchFails = false; markFails = false; checkout._resetPriceCache(); };
const daysLeft = () => (Date.parse(profile.period_end) - Date.now()) / DAY;
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} !~ ${b}`);

(async () => {
  // checkout: a one-off PromptPay page named for this product, with the server's price
  fresh(); let r = await call({ plan: "paid", method: "qr" });
  assert.equal(r.code, 200); assert.equal(sent.mode, "payment"); assert.equal(sent["payment_method_types[0]"], "promptpay");
  assert.equal(sent["line_items[0][price_data][unit_amount]"], "39900"); assert.equal(sent["line_items[0][price_data][currency]"], "thb");
  assert.equal(sent["line_items[0][price_data][product_data][name]"], "LEKHA Financials Paid, 30 days");
  assert.equal(sent["metadata[kind]"], "pass"); assert.equal(sent["metadata[plan]"], "paid"); assert.equal(sent.client_reference_id, "a");
  assert.ok(!Object.keys(sent).some((k) => k.startsWith("subscription_data")));
  assert.equal(sent["metadata[term]"], "30d", "no choice means 30 days");
  // longer terms: the server's price for each, named on the Stripe page; anything else is refused
  const TERMS = require("./_data/passes.json").terms, { PRICING } = require("./_tiers");
  assert.deepEqual(TERMS.map((t) => [t.id, t.days]), [["30d", 30], ["90d", 90], ["180d", 180], ["365d", 365]]);
  for (const [i, months] of [1, 3, 6, 12].entries()) for (const plan of ["paid", "premium"]) {
    const t = TERMS[i]; assert.ok(Number.isInteger(t.thb[plan]) && t.thb[plan] > 0 && t.thb[plan] <= months * PRICING[plan].thb, `${plan} ${t.id} never costs more than paying monthly`);
    fresh(); assert.equal((await call({ plan, method: "qr", term: t.id })).code, 200);
    assert.equal(sent["line_items[0][price_data][unit_amount]"], String(t.thb[plan] * 100)); assert.equal(sent["metadata[term]"], t.id);
    assert.equal(sent["line_items[0][price_data][product_data][name]"], `LEKHA Financials ${plan === "paid" ? "Paid" : "Premium"}, ${t.label}`);
  }
  for (const bad of ["7d", "toString", 30]) { fresh(); assert.equal((await call({ plan: "paid", method: "qr", term: bad })).code, 400); assert.equal(sent, null); }
  // the card button is unchanged
  fresh(); await call({ plan: "paid" }); assert.equal(sent.mode, "subscription"); assert.ok(!("payment_method_types[0]" in sent));

  // a card subscriber cannot also buy by QR
  fresh({ stripe_subscription_id: "sub_a", sub_status: "active", plan: "paid", stripe_customer_id: "cus_a" });
  assert.equal((await call({ plan: "premium", method: "qr" })).code, 409); assert.equal(sent, null);
  fresh({ stripe_customer_id: "cus_a" }); listed = [{ status: "active" }];
  assert.equal((await call({ plan: "paid", method: "qr" })).code, 409);

  // payment grants the plan: only when paid, once, for exactly 30 days
  fresh();
  assert.equal(await event("checkout.session.completed", session("cs_1", "paid", { payment_status: "unpaid" })), 200); assert.equal(tierOf(profile), "free");
  assert.equal(await event("checkout.session.completed", session("cs_1", "paid")), 200);
  assert.equal(tierOf(profile), "paid"); near(daysLeft(), 30); assert.equal(profile.stripe_subscription_id, "cs_1");
  const end = profile.period_end;
  await event("checkout.session.completed", session("cs_1", "paid")); await event("checkout.session.async_payment_succeeded", session("cs_1", "paid"));
  assert.equal(profile.period_end, end, "a repeated event adds nothing");
  assert.equal(publicProfile(profile).pass, true); assert.equal(publicProfile({ ...profile, stripe_customer_id: "cus_a" }).can_manage_billing, false);
  // paying again before it ends adds 30 days; an earlier session replayed afterwards adds nothing
  await event("checkout.session.completed", session("cs_2", "paid")); near(daysLeft(), 60);
  await event("checkout.session.completed", session("cs_1", "paid")); near(daysLeft(), 60);
  // upgrading carries the unused days over at their money value
  await event("checkout.session.completed", session("cs_3", "premium")); assert.equal(tierOf(profile), "premium"); near(daysLeft(), 30 + 60 * 399 / 599);
  // Premium is not sold down to Paid while it runs; a stale Paid page that is paid anyway adds Premium time of equal value
  assert.equal((await call({ plan: "paid", method: "qr" })).code, 409);
  const before = daysLeft(); await event("checkout.session.completed", session("cs_4", "paid")); assert.equal(profile.plan, "premium"); near(daysLeft(), before + 30 * 399 / 599);
  // a running pass blocks a second charge by card; an ended one does not
  r = await call({ plan: "premium" }); assert.equal(r.code, 409); assert.equal(r.data.code, "pass_running"); assert.equal(sent, null);
  profile.period_end = new Date(Date.now() - 3 * DAY).toISOString(); assert.equal(tierOf(profile), "free", "it ends by itself");
  assert.equal((await call({ plan: "premium" })).code, 200);
  await event("checkout.session.completed", session("cs_5", "paid")); assert.equal(profile.plan, "paid"); near(daysLeft(), 30);

  // a late cancellation of an old card subscription leaves the pass alone
  sub = { id: "sub_old", status: "canceled", customer: "cus_a", metadata: { user_id: "a" }, items: { data: [{ price: { id: "price_paid" }, current_period_end: 1 }] } };
  assert.equal(await event("customer.subscription.deleted", sub), 200); assert.equal(tierOf(profile), "paid"); near(daysLeft(), 30);

  // never granted: a wrong amount, a wrong currency, another product's payment, or an account that holds a card subscription
  fresh();
  assert.equal(await event("checkout.session.completed", session("cs_6", "premium", { amount_total: 39900 })), 500);
  assert.equal(await event("checkout.session.completed", session("cs_7", "paid", { currency: "usd" })), 500);
  assert.equal(await event("checkout.session.completed", session("cs_8", "paid", { metadata: {} })), 200);
  assert.equal(tierOf(profile), "free"); assert.equal(profile.stripe_subscription_id, undefined);
  fresh({ stripe_subscription_id: "sub_a", sub_status: "active", plan: "premium", period_end: new Date(Date.now() + 20 * DAY).toISOString() });
  assert.equal(await event("checkout.session.completed", session("cs_9", "paid")), 200); assert.equal(profile.stripe_subscription_id, "sub_a");
  // a failed write is retried by Stripe, and the retry grants it
  fresh(); patchFails = true; assert.equal(await event("checkout.session.completed", session("cs_10", "paid")), 500);
  patchFails = false; assert.equal(await event("checkout.session.completed", session("cs_10", "paid")), 200); assert.equal(tierOf(profile), "paid");

  // a payment that cannot be recorded is retried until it is, and is never counted twice
  fresh(); markFails = true;
  assert.equal(await event("checkout.session.completed", session("cs_11", "paid")), 500); near(daysLeft(), 30);
  assert.equal(await event("checkout.session.completed", session("cs_11", "paid")), 500, "still unrecorded: keep retrying"); near(daysLeft(), 30);
  assert.equal(await event("checkout.session.completed", session("cs_12", "paid")), 500, "a later payment waits until the earlier one is on record"); near(daysLeft(), 30);
  markFails = false;
  assert.equal(await event("checkout.session.completed", session("cs_12", "paid")), 200); near(daysLeft(), 60);
  assert.equal(await event("checkout.session.completed", session("cs_11", "paid")), 200); near(daysLeft(), 60);

  // a longer term grants its own number of days, only for its own price
  fresh(); assert.equal(await event("checkout.session.completed", termSession("cs_20", "paid", "365d", TERMS[3].thb.paid)), 200); near(daysLeft(), 365);
  assert.equal(await event("checkout.session.completed", termSession("cs_21", "paid", "90d", TERMS[1].thb.paid)), 200); near(daysLeft(), 455);
  await event("checkout.session.completed", termSession("cs_22", "premium", "180d", TERMS[2].thb.premium)); near(daysLeft(), 180 + 455 * 399 / 599); assert.equal(profile.plan, "premium");
  fresh();
  assert.equal(await event("checkout.session.completed", termSession("cs_23", "paid", "365d", 399)), 500, "30 days' money does not buy a year");
  assert.equal(await event("checkout.session.completed", termSession("cs_24", "paid", "10y", 399)), 500);
  assert.equal(tierOf(profile), "free");

  // the one-day grace covers a late card renewal; a pass has none
  const ago = (h) => new Date(Date.now() - h * 36e5).toISOString(), row = (id) => ({ plan: "paid", sub_status: "active", period_end: ago(1), stripe_subscription_id: id });
  assert.equal(tierOf(row("sub_a")), "paid"); assert.equal(tierOf(row("cs_x")), "free");
  fresh(row("cs_x")); assert.equal(publicProfile(profile).pass, false);

  // the browser: a picked plan remembers that it was to be paid by QR
  const P = await import("../app/src/lib/planIntent.js"), m = new Map(), store = { getItem: (k) => m.get(k) || null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  P.rememberPlan("paid", { method: "qr" }, store, 1); P.rememberPlan("paid", { email: "a@x.test" }, store, 2); P.awaitEmail("a@x.test", store, 3);
  assert.equal(P.pendingMethod(store, 4), "qr"); P.rememberPlan("premium", {}, store, 5); assert.equal(P.pendingMethod(store, 6), "card", "another plan starts again");
  P.rememberPlan("premium", { method: "qr" }, store, 7); P.rememberPlan("premium", { method: "card" }, store, 8); assert.equal(P.pendingMethod(store, 9), "card");
  P.rememberPlan("paid", { method: "qr", term: "180d" }, store, 10); P.rememberPlan("paid", { email: "a@x.test" }, store, 11); assert.equal(P.pendingTerm(store, 12), "180d");
  P.rememberPlan("premium", { method: "qr" }, store, 13); assert.equal(P.pendingTerm(store, 14), "30d", "another plan starts again");
  const me = (tier, extra) => ({ tier, ...extra });
  assert.equal(P.nextStep("paid", me("paid", { pass: true }), "qr"), "checkout", "extending a pass");
  assert.equal(P.nextStep("premium", me("paid", { pass: true }), "qr"), "checkout");
  assert.equal(P.nextStep("paid", me("premium", { pass: true }), "qr"), "covered");
  assert.equal(P.nextStep("premium", me("paid", { can_manage_billing: true }), "qr"), "portal", "a card subscriber stays on the card");
  assert.equal(P.nextStep("paid", me("paid"), "qr"), "current");
  assert.equal(P.nextStep("paid", me("free"), "qr"), "checkout");
  console.log("ok pass"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
