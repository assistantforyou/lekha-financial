/* The plan a visitor picked before they were ready to pay for it (no session yet, or signed in but inside the demo).
   The route carries it (#/account/plans?plan=paid); this record lets it survive the reload after sign-in and the e-mail
   confirmation round trip, which ends on a different URL. It is a convenience only: the server decides who may check out
   and what they pay, and checkout still happens on Stripe's page. Pure functions (storage and clock are arguments) so
   api/_planintent.test.js can run them. */
export const KEY = "ptpub.v1.app.planIntent"
export const TTL_MS = 60 * 60e3   // long enough to open a confirmation e-mail; short enough that nobody is sent to checkout the next day
const PLANS = ["free", "paid", "premium"]
const local = () => { try { return window.localStorage } catch (e) { return null } }
const norm = (email) => String(email || "").trim().toLowerCase()

export const planFromQuery = (query) => { const p = query ? query.get("plan") : null; return PLANS.includes(p) ? p : null }
export const planPath = (plan) => (plan ? `account/plans?plan=${plan}` : "account/plans")

function drop(store) { try { store.removeItem(KEY) } catch (e) {} }
function read(store, now) {
  try {
    const raw = store.getItem(KEY); if (!raw) return null
    const j = JSON.parse(raw)
    if (j && PLANS.includes(j.plan) && now - j.at <= TTL_MS) return j
  } catch (e) {}
  drop(store); return null
}
function write(store, rec) { try { store.setItem(KEY, JSON.stringify(rec)) } catch (e) {} }

/* `email` (when known) limits the choice to that account. An e-mail link already on its way stays expected. */
/* `method` is how they chose to pay ("card" or "qr") and `term` how long a QR payment is for (api/_data/passes.json);
   left out, the choice already made for this plan stands. */
export function rememberPlan(plan, { email, method, term } = {}, store = local(), now = Date.now()) {
  if (!PLANS.includes(plan)) return
  const was = read(store, now)
  const same = was && was.plan === plan ? was : null, how = method || (same && same.method) || "card", long = term || (same && same.term) || "30d"
  write(store, { plan, at: now, email: norm(email) || (was && was.email) || "", awaiting: !!(was && was.awaiting), method: how, term: long })
}
export const pendingTerm = (store = local(), now = Date.now()) => { const r = read(store, now); return (r && r.term) || "30d" }
export const pendingMethod = (store = local(), now = Date.now()) => { const r = read(store, now); return r && r.method === "qr" ? "qr" : "card" }
/* a confirmation (or password reset) e-mail was sent: closing the dialog must no longer forget the choice */
export function awaitEmail(email, store = local(), now = Date.now()) {
  const was = read(store, now); if (was) write(store, { ...was, email: norm(email), awaiting: true, at: now })
}
export const awaitingEmail = (store = local(), now = Date.now()) => { const r = read(store, now); return r && r.awaiting ? r.email : null }
export function abandonPlan(store = local(), now = Date.now()) { const r = read(store, now); if (r && !r.awaiting) drop(store) }
export const pendingPlan = (store = local(), now = Date.now()) => { const r = read(store, now); return r ? r.plan : null }
export const forgetPlan = (store = local()) => drop(store)
/* someone is on the way to a plan: nothing should navigate them elsewhere */
export const planInProgress = (hash, store = local(), now = Date.now()) => /[?&]plan=/.test(String(hash || "")) || !!pendingPlan(store, now)
/* Whether this page load began on the way to a plan. Read once at boot: lazily loaded parts (the Quick Tour) start after the choice may already be used. */
export const arrivedForPlan = typeof location !== "undefined" && planInProgress(location.hash)
/* is this plan still waiting, for this signed-in account? Looks only. */
export function isPicked(plan, email, store = local(), now = Date.now()) {
  const r = read(store, now); return !!r && r.plan === plan && (!r.email || r.email === norm(email))
}
/* Consume the choice, at the moment of leaving for checkout (a reload before then must find it again). True once, and only
   for the plan and account it was made for; another account asking for that plan clears it. */
export function takePlan(plan, email, store = local(), now = Date.now()) {
  const r = read(store, now); if (!r || r.plan !== plan) return false
  const mine = isPicked(plan, email, store, now)
  drop(store)
  return mine
}

/* Run `job` only if no other tab of this site is running it (resolves false for the tab that stands back). Two visible
   tabs can wake up signed in together, and two checkout requests at once cancel each other out. */
export function oneTab(job, locks = typeof navigator !== "undefined" ? navigator.locks : null) {
  if (!locks) return Promise.resolve(job())
  return locks.request("lekha-plan-resume", { ifAvailable: true }, (lock) => (lock ? job() : false))
}

/* What the signed-in account does with the picked plan: the same rules as the buttons on the Plans page.
   `me` is the verified record from /api/auth/me. */
export function nextStep(plan, me, method) {
  if (plan === "free") return "included"
  const tier = me && me.tier
  // QR buys 30 more days, also of the plan already held; a card subscriber stays with the card (server rules: api/_pass.js)
  if (method === "qr") {
    if (tier === "premium" && plan !== "premium") return "covered"
    if (me && me.pass) return "checkout"
    if (tier === plan) return "current"
    return tier === "paid" || tier === "premium" ? "portal" : "checkout"
  }
  if (tier === plan) return "current"
  if (tier === "premium") return "covered"
  const lapsed = ["past_due", "unpaid", "incomplete"].includes(me && me.sub_status)
  // Checkout refuses a second subscription: an existing subscriber changes plan (or fixes the card) in the billing portal
  if (me && me.can_manage_billing && (lapsed || tier === "paid")) return "portal"
  return "checkout"
}
