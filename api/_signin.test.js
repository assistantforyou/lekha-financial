// Run: node api/_signin.test.js
// Confirming a sign-up e-mail signs the person in and returns them to where they were (public/pt-signin.js).
// A link opened in a browser that did not ask for it never signs anyone in silently: that would let someone send a
// link that puts the reader into the sender's account.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const box = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), size: () => m.size }; };
const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); }, removeItem: () => { throw new Error("denied"); } };
const jwt = (sub) => "h." + Buffer.from(JSON.stringify({ sub })).toString("base64url") + ".s";
const T = 1_800_000_000_000, HOUR = 36e5, ORIGIN = "https://www.lekhafinancial.com";

const load = () => { const ctx = { window: {}, URL, URLSearchParams, atob, JSON }; vm.runInNewContext(fs.readFileSync(path.join(root, "public", "pt-signin.js"), "utf8"), ctx); return ctx.window.PT_SIGNIN; };
const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
/* a server that knows one token and one password */
const server = (email, { token, password } = {}) => { const calls = []; const f = async (url, o = {}) => {
  calls.push([url, o.method || "GET"]);
  if (url === "/api/auth/me") return o.headers.Authorization === "Bearer " + token ? reply(200, { email }) : reply(401, { error: "Not signed in." });
  if (url === "/api/auth/login") { const b = JSON.parse(o.body); return b.email === email && b.password === password ? reply(200, { session: { user_id: "u1", access_token: "fresh", refresh_token: "r2", expires_at: 1, email } }) : reply(400, { error: "no" }); }
  return reply(404, {});
}; f.calls = calls; return f; };
const link = (extra = "") => new URLSearchParams(`access_token=${jwt("u1")}&refresh_token=r1&expires_in=3600&type=signup${extra}`);

(async () => {
  const S = load();
  assert.strictEqual(S.SESSION_KEY, "ptpub.v1.session", "the key the app reads (public/pt-datasource.js)");

  // where to go afterwards: this site only, never back into the demo or the sign-in pages
  for (const good of ["/", "/v3", "/#/account/plans?plan=premium", "/#/research/company/AAPL", "/?utm_source=fb#/portfolio/overview"]) assert.strictEqual(S.safeNext(good, ORIGIN), good, good);
  for (const bad of [null, "", "x", "//evil.com", "/\\evil.com", "\\/evil.com", "https://evil.com/", "javascript:alert(1)", "/\t/evil.com", "/\n/evil.com", "/login.html", "/login.html?next=%2F", "/auth-callback.html"]) assert.strictEqual(S.safeNext(bad, ORIGIN), "/", String(bad));
  assert.strictEqual(S.safeNext("/?demo=1#/research/company/AAPL", ORIGIN), "/#/research/company/AAPL");
  assert.strictEqual(S.safeNext("/?demo=1&utm_source=fb", ORIGIN), "/?utm_source=fb");
  assert.strictEqual(S.safeNext("/#demo", ORIGIN), "/");

  // the sign-up this browser started
  let s = box();
  assert.strictEqual(S.pending(s, T), null);
  S.remember(" Reader@Example.COM ", "/#/research/company/AAPL", s, T);
  assert.deepStrictEqual({ ...S.pending(s, T + HOUR) }, { email: "reader@example.com", next: "/#/research/company/AAPL", at: T });
  S.remember("reader@example.com", undefined, s, T + HOUR);
  assert.strictEqual(S.pending(s, T + HOUR).next, "/#/research/company/AAPL", "a password reset or resend keeps the return address");
  S.remember("other@example.com", undefined, s, T + HOUR);
  assert.strictEqual(S.pending(s, T + HOUR).next, "/", "another address does not inherit it");
  assert.strictEqual(S.pending(s, T + HOUR + S.TTL_MS + 1), null); assert.strictEqual(s.size(), 0, "expired record removed");
  for (const junk of ["{", "null", "5", '{"email":5,"at":1}']) { s.setItem(S.KEY, junk); assert.strictEqual(S.pending(s, T), null, junk); }
  assert.doesNotThrow(() => { S.remember("a@b.co", "/", broken, T); S.forget(broken); });
  assert.strictEqual(S.pending(broken, T), null);

  // same browser: signed in at once and sent back
  s = box(); S.remember("reader@example.com", "/#/research/company/AAPL", s, T);
  let f = server("reader@example.com", { token: jwt("u1") });
  let r = await S.finish(link(), { fetch: f, store: s, now: T + 60e3 });
  assert.strictEqual(r.step, "enter"); assert.strictEqual(r.next, "/#/research/company/AAPL");
  let saved = JSON.parse(s.getItem(S.SESSION_KEY));
  assert.deepStrictEqual(saved, { user_id: "u1", access_token: jwt("u1"), refresh_token: "r1", expires_at: Math.floor((T + 60e3) / 1000) + 3600, email: "reader@example.com" });
  assert.strictEqual(S.pending(s, T + 60e3), null, "used once");

  // a browser that did not start it (mail app, another device, or somebody else's link): ask, showing the address
  s = box(); r = await S.finish(link(), { fetch: server("reader@example.com", { token: jwt("u1") }), store: s, now: T });
  assert.strictEqual(r.step, "ask"); assert.strictEqual(r.email, "reader@example.com"); assert.strictEqual(r.next, "/"); assert.strictEqual(r.other, null);
  assert.strictEqual(s.getItem(S.SESSION_KEY), null, "nothing stored until the person agrees");
  S.enter(r.session, s);
  assert.strictEqual(JSON.parse(s.getItem(S.SESSION_KEY)).email, "reader@example.com");
  // somebody waiting for their own link is not switched into a different account
  s = box(); S.remember("me@example.com", "/", s, T);
  r = await S.finish(link(), { fetch: server("sender@example.com", { token: jwt("u1") }), store: s, now: T });
  assert.strictEqual(r.step, "ask"); assert.strictEqual(r.email, "sender@example.com"); assert.strictEqual(s.getItem(S.SESSION_KEY), null);
  // an account already signed in here is never replaced without a click
  s = box(); S.remember("reader@example.com", "/", s, T); S.enter({ access_token: "mine", email: "me@example.com" }, box()); s.setItem(S.SESSION_KEY, JSON.stringify({ access_token: "mine", email: "me@example.com" }));
  r = await S.finish(link(), { fetch: server("reader@example.com", { token: jwt("u1") }), store: s, now: T });
  assert.strictEqual(r.step, "ask"); assert.strictEqual(r.other, "me@example.com"); assert.strictEqual(JSON.parse(s.getItem(S.SESSION_KEY)).access_token, "mine");

  // an unverifiable token, a missing refresh token or no network: sign in by hand, with the address filled in
  s = box(); S.remember("reader@example.com", "/v3", s, T);
  r = await S.finish(link(), { fetch: server("reader@example.com", { token: "another" }), store: s, now: T });
  assert.strictEqual(r.step, "manual"); assert.strictEqual(r.email, "reader@example.com"); assert.strictEqual(s.getItem(S.SESSION_KEY), null);
  r = await S.finish(link(), { fetch: async () => { throw new Error("offline"); }, store: s, now: T }); assert.strictEqual(r.step, "manual");
  r = await S.finish(new URLSearchParams(`access_token=${jwt("u1")}&type=signup`), { fetch: server("reader@example.com", { token: jwt("u1") }), store: s, now: T }); assert.strictEqual(r.step, "manual");
  assert.strictEqual(S.pending(s, T).email, "reader@example.com", "kept so the sign-in page can use it");

  // after choosing a new password: signed in with it, under the same rule
  s = box(); S.remember("reader@example.com", undefined, s, T);
  f = server("reader@example.com", { token: "reset-token", password: "new-password-1" });
  r = await S.afterReset("reset-token", "new-password-1", { fetch: f, store: s, now: T });
  assert.strictEqual(r.step, "enter"); assert.strictEqual(JSON.parse(s.getItem(S.SESSION_KEY)).access_token, "fresh");
  s = box(); r = await S.afterReset("reset-token", "new-password-1", { fetch: server("reader@example.com", { token: "reset-token", password: "new-password-1" }), store: s, now: T });
  assert.strictEqual(r.step, "ask"); assert.strictEqual(s.getItem(S.SESSION_KEY), null);
  r = await S.afterReset("reset-token", "wrong", { fetch: server("reader@example.com", { token: "reset-token", password: "new-password-1" }), store: box(), now: T });
  assert.strictEqual(r.step, "manual");

  // coming back later: an expired access token is renewed instead of asking for the password again
  const stored = () => { const b = box(); b.setItem(S.SESSION_KEY, JSON.stringify({ user_id: "u1", access_token: "old", refresh_token: "r1", email: "reader@example.com" })); return b; };
  const renew = (me, refresh, body) => async (url) => (url === "/api/auth/me" ? reply(me, {}) : url === "/api/auth/refresh" ? reply(refresh, body || {}) : reply(404, {}));
  s = stored(); assert.strictEqual(await S.restore({ fetch: renew(200, 500), store: s }), true);
  s = stored(); assert.strictEqual(await S.restore({ fetch: renew(401, 200, { session: { access_token: "new", refresh_token: "r2" } }), store: s }), true);
  assert.strictEqual(JSON.parse(s.getItem(S.SESSION_KEY)).access_token, "new");
  s = stored(); assert.strictEqual(await S.restore({ fetch: renew(401, 401), store: s }), false); assert.strictEqual(s.getItem(S.SESSION_KEY), null, "a dead session is cleared");
  s = stored(); assert.strictEqual(await S.restore({ fetch: renew(503, 503), store: s }), false); assert.ok(s.getItem(S.SESSION_KEY), "an outage does not sign anyone out");
  assert.strictEqual(await S.restore({ fetch: renew(200, 200), store: box() }), false);

  // the page left open while the visitor reads their e-mail: tries when they come back, a few times on its own, then stops
  const env = () => { const on = {}, timers = []; let clock = T; const add = (n, fn) => { (on[n] = on[n] || []).push(fn); }, remove = (n, fn) => { on[n] = (on[n] || []).filter((x) => x !== fn); };
    return { window: { addEventListener: add, removeEventListener: remove }, document: { visibilityState: "visible", addEventListener: add, removeEventListener: remove },
      setTimeout: (fn, ms) => { timers.push({ fn, at: clock + ms }); return timers.length; }, clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].fn = null; }, now: () => clock,
      async fire(n) { for (const fn of on[n] || []) await fn(); }, async advance(ms) { clock += ms; for (const t of timers) if (t.fn && t.at <= clock) { const fn = t.fn; t.fn = null; await fn(); } },
      listeners: () => Object.values(on).reduce((a, l) => a + l.length, 0) }; };
  let e = env(), tries = 0, ok = false;
  S.waitFor(async () => { tries++; return ok; }, e);
  assert.strictEqual(tries, 0, "nothing before the visitor does anything");
  await e.advance(6e3); await e.fire("focus"); assert.strictEqual(tries, 1);
  await e.fire("visibilitychange"); assert.strictEqual(tries, 1, "two events at once make one attempt");
  e.document.visibilityState = "hidden"; await e.advance(20e3); assert.strictEqual(tries, 1, "never from a hidden tab");
  e.document.visibilityState = "visible"; ok = true; await e.fire("visibilitychange"); assert.strictEqual(tries, 2);
  assert.strictEqual(e.listeners(), 0, "stops once signed in");
  e = env(); tries = 0; S.waitFor(async () => { tries++; return false; }, e);
  for (let i = 0; i < 40; i++) { await e.advance(30e3); await e.fire("focus"); }
  assert.strictEqual(tries, S.MAX_TRIES, "bounded: the sign-in rate limit is shared and small");
  assert.ok(S.MAX_TRIES <= 8);
  e = env(); tries = 0; const stop = S.waitFor(async () => { tries++; return false; }, e); stop(); await e.advance(600e3); await e.fire("focus"); assert.strictEqual(tries, 0);

  // the pages are wired to it, and the page that receives sign-in tokens runs no third-party script
  const page = (f) => fs.readFileSync(path.join(root, f), "utf8");
  const callback = page("public/auth-callback.html");
  assert.match(callback, /<script src="\/pt-signin\.js"><\/script>/);
  assert.strictEqual((callback.match(/<script[^>]+src=/g) || []).length, 1, "only our own sign-in script");
  assert.match(callback, /history\.replaceState/, "tokens leave the address bar");
  for (const f of ["login/login.html", "app/index.html"]) assert.match(page(f), /src="\/pt-signin\.js/, f);
  for (const f of ["login/src/Login.jsx", "app/src/components/PlanSignup.jsx"]) assert.match(page(f), /PT_SIGNIN\b[\s\S]*waitFor\(|waitFor\(/, f);
  assert.match(page("app/src/lib/account.js"), /PT_SIGNIN/);

  console.log("sign-in: ok");
})().catch((e) => { console.error(e); process.exit(1); });
