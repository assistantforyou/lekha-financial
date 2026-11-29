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

const load = () => { const ctx = { window: {}, URL, URLSearchParams, atob, btoa, JSON }; vm.runInNewContext(fs.readFileSync(path.join(root, "public", "pt-signin.js"), "utf8"), ctx); return ctx.window.PT_SIGNIN; };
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
  // dot segments collapse AFTER parsing, which can leave "//host": what comes out must stay on this site too
  for (const bad of ["/.//evil.com", "/..//evil.com", "/%2e//evil.com", "/%2E%2E//evil.com", "/a/..//evil.com", "/./.%2e//evil.com/x?y=1#z", "/.//evil.com?demo=1"]) assert.strictEqual(S.safeNext(bad, ORIGIN), "/", bad);
  for (const p of ["/", "/.//evil.com", "/a/../v3", "/x//y", "/?q=//evil.com", "/#//evil.com", "/%2F%2Fevil.com"]) assert.strictEqual(new URL(S.safeNext(p, ORIGIN), ORIGIN).origin, ORIGIN, "stays here: " + p);
  assert.strictEqual(S.safeNext("/?demo=1#/research/company/AAPL", ORIGIN), "/#/research/company/AAPL");
  assert.strictEqual(S.safeNext("/?demo=1&utm_source=fb", ORIGIN), "/?utm_source=fb");
  assert.strictEqual(S.safeNext("/#demo", ORIGIN), "/");

  // a confirmed address lands on the profile; only a plan being bought comes first
  assert.strictEqual(S.PROFILE, "/#/account/profile");
  for (const from of ["/", "/v3", "/#/research/company/AAPL", "/#/account/plans", undefined, "//evil.com"]) assert.strictEqual(S.confirmed(from, box(), box()), S.PROFILE, String(from));
  for (const buying of ["/#/account/plans?plan=paid", "/#/account/plans?plan=premium"]) assert.strictEqual(S.confirmed(buying, box(), box()), buying);
  { const b = box(), tab = box(); b.setItem("ptpub.v1.app.planIntent", JSON.stringify({ plan: "free", at: T }));
    assert.strictEqual(S.confirmed("/#/account/plans?plan=free", b, tab), S.PROFILE); assert.strictEqual(b.getItem("ptpub.v1.app.planIntent"), null, "a free choice must not pull them back to Plans");
    assert.strictEqual(tab.getItem(S.LANDED_KEY), "1", "the tour does not move them off the profile");
    b.setItem("ptpub.v1.app.planIntent", JSON.stringify({ plan: "premium", at: T })); S.confirmed("/", b, box()); assert.ok(b.getItem("ptpub.v1.app.planIntent"), "a paid choice is kept"); }
  assert.doesNotThrow(() => S.confirmed("/", broken, broken));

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
  assert.strictEqual(r.step, "enter"); assert.strictEqual(r.next, S.PROFILE);
  let saved = JSON.parse(s.getItem(S.SESSION_KEY));
  assert.deepStrictEqual(saved, { user_id: "u1", access_token: jwt("u1"), refresh_token: "r1", expires_at: Math.floor((T + 60e3) / 1000) + 3600, email: "reader@example.com" });
  assert.strictEqual(S.pending(s, T + 60e3), null, "used once");

  // a browser that did not start it (mail app, another device, or somebody else's link): ask, showing the address
  s = box(); r = await S.finish(link(), { fetch: server("reader@example.com", { token: jwt("u1") }), store: s, now: T });
  assert.strictEqual(r.step, "ask"); assert.strictEqual(r.email, "reader@example.com"); assert.strictEqual(r.next, S.PROFILE); assert.strictEqual(r.other, null);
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

  s = box(); S.remember("reader@example.com", "/#/account/plans?plan=premium", s, T);
  r = await S.finish(link(), { fetch: server("reader@example.com", { token: jwt("u1") }), store: s, now: T }); assert.strictEqual(r.next, "/#/account/plans?plan=premium", "buying goes on to checkout");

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

  // short copy in every language the app ships
  const I = require("../public/v2/pt-i18n.js"), codes = I.LANGS.map((l) => l.code);
  assert.deepStrictEqual(Array.from(S.LANGS, (l) => l[0]), codes, "same languages as the app");
  const slots = (v) => (v.match(/\{\d\}/g) || []).join();
  for (const key of Object.keys(S.COPY)) {
    const row = S.COPY[key]; assert.strictEqual(row.length, codes.length, key);
    row.forEach((v, i) => { assert.ok(typeof v === "string" && v.trim(), `${codes[i]}.${key}`); assert.strictEqual(slots(v), slots(row[0]), `${codes[i]}.${key} placeholders`);
      assert.ok(!/!|[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(v), `${codes[i]}.${key}: house style`); });
    assert.ok(row[0].length <= 40, `${key}: keep it short (${row[0].length})`);
  }
  // which language: what the visitor chose, else English if they declined the switch, else what their browser asks for
  const { matchLang } = await import(require("url").pathToFileURL(path.join(root, "app", "src", "lib", "langdetect.js")).href);
  for (const tag of ["th-TH", "zh", "zh-CN", "zh-TW", "zh-HK", "zh-Hant", "zh_tw", "ja-JP", "es-419", "fr-CA", "en-GB", "de-DE", "", "*"]) assert.strictEqual(S.matchLang(tag), matchLang(tag), "same rule as the app: " + tag);
  const prefs = (o) => { const b = box(); for (const [k, v] of Object.entries(o)) b.setItem(k, JSON.stringify(v)); return b; };
  assert.strictEqual(S.lang(box(), ["th-TH", "en"]), "th");
  assert.strictEqual(S.lang(box(), ["en-US", "th"]), "en");
  assert.strictEqual(S.lang(box(), ["de-DE"]), "en"); assert.strictEqual(S.lang(box(), []), "en"); assert.strictEqual(S.lang(broken, ["ja"]), "ja");
  assert.strictEqual(S.lang(prefs({ "ptpub.v1.prefs": { lang: "en" } }), ["th"]), "en", "an explicit choice wins");
  assert.strictEqual(S.lang(prefs({ "ptpub.v1.prefs": { lang: "ko" } }), ["th"]), "ko");
  assert.strictEqual(S.lang(prefs({ "ptpub.v1.app.langprompt": { a: "dismissed" } }), ["th"]), "en");
  assert.strictEqual(S.t("continueAs", "th", "a@b.co"), S.COPY.continueAs[1].replace("{0}", "a@b.co"));
  assert.strictEqual(S.t("signin", "xx"), "Sign in");
  // server answers become short messages in the visitor's language
  assert.strictEqual(S.errorKey(429, "email_limit"), "noMail"); assert.strictEqual(S.errorKey(429), "tooMany"); assert.strictEqual(S.errorKey(400, undefined, "login"), "wrong"); assert.strictEqual(S.errorKey(503), "failed"); assert.strictEqual(S.errorKey(0), "offline");
  assert.strictEqual(S.inbox("a@gmail.com"), "https://mail.google.com/"); assert.strictEqual(S.inbox(" A@GoogleMail.com "), "https://mail.google.com/"); assert.strictEqual(S.inbox("a@gmail.com.evil.com"), ""); assert.strictEqual(S.inbox("a@hotmail.com"), "");

  // Google refuses sign-in inside apps' built-in browsers: no button there
  const ANDROID = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36";
  const IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
  for (const ua of [ANDROID, IOS, "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36", IOS.replace("Version/18.0", "CriOS/158.0")]) assert.strictEqual(S.embedded(ua), false, ua);
  for (const ua of [ANDROID.replace("Android 10; K", "Android 16; X; wv"), ANDROID + " [FB_IAB/FB4A;FBAV/500.0]", IOS.replace(" Safari/604.1", "") + " [FBAN/FBIOS]", ANDROID + " Instagram 300.0", IOS.replace(" Safari/604.1", " Safari Line/14.0.0"), IOS.replace("Version/18.0 ", "").replace(" Safari/604.1", "")]) assert.strictEqual(S.embedded(ua), true, ua);

  // Google sign-in: only the browser that started it can finish it (the code is useless without this browser's secret)
  const nodeCrypto = require("crypto");
  s = box(); let sent = "";
  await S.startSSO("google", "/?demo=1#/research/company/AAPL", { store: s, now: T, crypto: nodeCrypto.webcrypto, encoder: new TextEncoder(), go: (u) => { sent = u; } });
  const url = new URL(sent, ORIGIN), kept = JSON.parse(s.getItem(S.SSO_KEY));
  assert.strictEqual(url.pathname, "/api/auth/oauth"); assert.strictEqual(url.searchParams.get("provider"), "google");
  assert.strictEqual(url.searchParams.get("challenge"), nodeCrypto.createHash("sha256").update(kept.v).digest("base64url"));
  assert.ok(kept.v.length >= 43 && !sent.includes(kept.v), "the secret stays here");
  const exchange = (ok, created) => async (u, o) => { assert.strictEqual(u, "/api/auth/exchange"); const b = JSON.parse(o.body); assert.deepStrictEqual([b.code, b.verifier], ["abc", kept.v]); return ok ? reply(200, { session: { access_token: "g", refresh_token: "r", email: "g@gmail.com" }, new_account: created }) : reply(400, {}); };
  let marks = box();
  r = await S.finishSSO("abc", { store: s, tab: marks, now: T + 60e3, fetch: exchange(true, true) });
  assert.strictEqual(r.step, "enter"); assert.strictEqual(r.next, "/#/research/company/AAPL"); assert.strictEqual(JSON.parse(s.getItem(S.SESSION_KEY)).access_token, "g");
  assert.strictEqual(marks.getItem(S.NEW_KEY), "google", "a new account is counted once by the app"); assert.strictEqual(s.getItem(S.SSO_KEY), null);
  r = await S.finishSSO("abc", { store: box(), now: T, fetch: async () => { throw new Error("must not be called"); } });
  assert.strictEqual(r.step, "manual", "a code from somewhere else is ignored");
  s = box(); s.setItem(S.SSO_KEY, JSON.stringify(kept)); r = await S.finishSSO("abc", { store: s, now: T + 11 * 60e3, fetch: exchange(true) }); assert.strictEqual(r.step, "manual", "expired");
  s = box(); s.setItem(S.SSO_KEY, JSON.stringify(kept)); marks = box(); r = await S.finishSSO("abc", { store: s, tab: marks, now: T, fetch: exchange(false) }); assert.strictEqual(r.step, "manual"); assert.strictEqual(marks.size(), 0);

  // every message a screen or the logic can ask for exists (a missing one would show its key to the visitor)
  const used = new Set();
  for (const f of ["login/src/Login.jsx", "app/src/components/PlanSignup.jsx", "public/auth-callback.html", "public/pt-signin.js"]) {
    const text = fs.readFileSync(path.join(root, f), "utf8");
    for (const m of text.matchAll(/\b(?:t|say)\(([^()]*(?:\([^()]*\))?[^()]*)\)/g)) for (const k of m[1].matchAll(/(?<![=!]== )"([a-zA-Z]+)"/g)) used.add(k[1]);
    for (const m of text.matchAll(/\bkey: ([^,}]*?"[a-zA-Z]+"[^,}]*)[,}]/g)) for (const k of m[1].matchAll(/(?<![=!]== )"([a-zA-Z]+)"/g)) used.add(k[1]);
    for (const m of text.matchAll(/return [^;\n]*? \? "([a-zA-Z]+)" : "([a-zA-Z]+)";/g)) if (f.endsWith("pt-signin.js")) { used.add(m[1]); used.add(m[2]); }
  }
  for (const [status, code, action] of [[429, "email_limit"], [429], [400, undefined, "login"], [0], [500]]) used.add(S.errorKey(status, code, action));
  const notCopy = new Set(["login", "signup", "recover", "confirm", "setup", "email_change"]);
  const missing = [...used].filter((k) => !notCopy.has(k) && !S.COPY[k]);
  assert.deepStrictEqual(missing, [], "messages without words: " + missing.join(", "));
  assert.ok(used.size > 25, "the scan found the messages");

  // the pages are wired to it, and the page that receives sign-in tokens runs no third-party script
  const page = (f) => fs.readFileSync(path.join(root, f), "utf8");
  const callback = page("public/auth-callback.html");
  assert.match(callback, /<script src="\/pt-signin\.js"><\/script>/);
  assert.strictEqual((callback.match(/<script[^>]+src=/g) || []).length, 1, "only our own sign-in script");
  assert.match(callback, /history\.replaceState/, "tokens leave the address bar");
  for (const f of ["login/login.html", "app/index.html"]) assert.match(page(f), /src="\/pt-signin\.js/, f);
  for (const f of ["login/src/Login.jsx", "app/src/components/PlanSignup.jsx"]) assert.match(page(f), /PT_SIGNIN\b[\s\S]*waitFor\(|waitFor\(/, f);
  assert.match(page("app/src/lib/account.js"), /PT_SIGNIN/);
  assert.ok(!/Repeat password|type=.repeat|Repeat it/.test(page("login/src/Login.jsx") + callback), "one password field, with a show button");
  for (const f of ["login/src/Login.jsx", "app/src/components/PlanSignup.jsx"]) { assert.match(page(f), /GoogleButton/, f); assert.match(page(f), /\bt\([^()]*"check"/, f + " is translated"); }
  assert.ok(!/LangPrompt|pt-i18n/.test(page("login/src/Login.jsx") + page("login/login.html")), "the sign-in page follows the browser's language by itself");
  assert.match(page("app/src/App.jsx"), /PT_SIGNIN\.NEW_KEY/);
  for (const f of ["login/src/Login.jsx", "app/src/components/PlanSignup.jsx"]) assert.match(page(f), /\.confirmed\(/, f + " lands a confirmed account on the profile");

  // one native-app look on every sign-in surface and the profile
  for (const f of ["login/login.html", "public/auth-callback.html", "app/index.html"]) assert.match(page(f), /<link rel="stylesheet" href="\/pt-signin\.css"/, f);
  for (const f of ["login/src/Login.jsx", "public/auth-callback.html", "app/src/components/PlanSignup.jsx"]) for (const c of ["si-group", "si-btn"]) assert.ok(page(f).includes(c), `${f} uses ${c}`);
  assert.match(page("app/src/components/PlanSignup.jsx"), /si-sheet/, "a bottom sheet on phones");
  const profile = page("app/src/pages/account.jsx");
  assert.ok(/si-profile/.test(profile) && /si-group/.test(profile) && !/function AuthForms/.test(profile), "the profile is a grouped list, and guests get the same sign-in screens");

  console.log("sign-in: ok");
})().catch((e) => { console.error(e); process.exit(1); });
