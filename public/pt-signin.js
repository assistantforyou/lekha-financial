/* Getting a new or returning visitor signed in with as few steps as possible. One script, shared by the e-mail
   landing page (auth-callback.html), the sign-in page and the app; tested by api/_signin.test.js.

   The rule: a browser that asked for an e-mail (sign-up or password reset) is signed in as soon as that link is opened
   in it, and goes back to where it was. Any other browser is shown the address and asked first, and a signed-in account
   is never replaced without a click. Otherwise a link sent by somebody else could silently put the reader into the
   sender's account. Nothing here is security: the server verifies every token. */
(function (root) {
  "use strict";
  var KEY = "ptpub.v1.signup.pending";     // {email, next, at}: what this browser is waiting for
  var SESSION_KEY = "ptpub.v1.session";    // read by public/pt-datasource.js
  var TTL_MS = 24 * 36e5;
  var MAX_TRIES = 6, GAP_MS = 5000, TIMES = [20e3, 60e3, 150e3];   // the sign-in rate limit is small and shared

  function norm(email) { return String(email || "").trim().toLowerCase(); }
  function local() { try { return root.localStorage || null; } catch (e) { return null; } }
  function get(store, key) { try { return JSON.parse(store.getItem(key) || "null"); } catch (e) { return null; } }
  function set(store, key, value) { try { store.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; } }
  function del(store, key) { try { store.removeItem(key); } catch (e) {} }
  function opts(o) {
    o = o || {};
    return { store: o.store || local(), now: o.now || Date.now(), fetch: o.fetch || function (u, i) { return root.fetch(u, i); } };
  }

  /* A path on this site, outside the demo and the sign-in pages; anything else becomes "/". */
  function safeNext(next, origin) {
    var s = String(next == null ? "" : next);
    if (s.charAt(0) !== "/" || s.charAt(1) === "/" || /[\u0000-\u001f\\]/.test(s)) return "/";
    try {
      var base = new URL(origin || "https://site.invalid"), u = new URL(s, base);
      if (u.origin !== base.origin || /^\/(?:login|auth-callback)(?:\.html)?$/.test(u.pathname)) return "/";
      var query = u.search;
      if (u.searchParams.has("demo")) { u.searchParams.delete("demo"); query = u.searchParams.toString(); query = query ? "?" + query : ""; }
      return u.pathname + query + (/^#demo/.test(u.hash) ? "" : u.hash);
    } catch (e) { return "/"; }
  }

  function forget(store) { del(store || local(), KEY); }
  function pending(store, now) {
    store = store || local(); now = now || Date.now();
    var r = get(store, KEY);
    if (r && typeof r.email === "string" && typeof r.at === "number" && now - r.at <= TTL_MS) return { email: r.email, next: safeNext(r.next), at: r.at };
    del(store, KEY); return null;
  }
  /* Call when an account e-mail has been asked for. `next` left out keeps the earlier return address of the same account. */
  function remember(email, next, store, now) {
    store = store || local(); now = now || Date.now();
    var e = norm(email); if (!e) return;
    var was = pending(store, now);
    var back = next !== undefined ? safeNext(next) : was && was.email === e ? was.next : "/";
    set(store, KEY, { email: e, next: back, at: now });
  }

  function session(store) { var s = get(store || local(), SESSION_KEY); return s && s.access_token ? s : null; }
  function enter(s, store) { store = store || local(); if (!set(store, SESSION_KEY, s)) return false; forget(store); return true; }

  function subject(token) {
    try { return JSON.parse(root.atob ? root.atob(b64(token)) : atob(b64(token))).sub || null; } catch (e) { return null; }
  }
  function b64(token) { var p = String(token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); while (p.length % 4) p += "="; return p; }
  /* The session carried by an e-mail link (the part after #). */
  function fromLink(params, now) {
    var access = params.get("access_token"), refresh = params.get("refresh_token");
    if (!access || !refresh) return null;
    var at = Number(params.get("expires_at")) || Math.floor(now / 1000) + (Number(params.get("expires_in")) || 3600);
    return { user_id: subject(access), access_token: access, refresh_token: refresh, expires_at: at };
  }

  /* The account a token belongs to, as the server verifies it. This also creates the account's profile. */
  async function whose(token, fetch) {
    try {
      var r = await fetch("/api/auth/me", { headers: { Authorization: "Bearer " + token } });
      if (!r.ok) return "";
      return norm((await r.json()).email);
    } catch (e) { return ""; }
  }
  function decide(s, rec, o) {
    var current = session(o.store), mine = !!rec && rec.email === s.email, next = mine ? rec.next : "/";
    if ((current && norm(current.email) === s.email) || (mine && !current)) {
      if (enter(s, o.store)) return { step: "enter", email: s.email, next: next };
      return { step: "manual", email: s.email };
    }
    return { step: "ask", email: s.email, session: s, next: next, other: current ? current.email || "another account" : null };
  }

  /* An opened sign-up link. -> {step:"enter", next} | {step:"ask", email, session, next, other} | {step:"manual", email} */
  async function finish(params, o) {
    o = opts(o);
    var rec = pending(o.store, o.now), manual = { step: "manual", email: rec ? rec.email : "" };
    var s = fromLink(params, o.now); if (!s) return manual;
    s.email = await whose(s.access_token, o.fetch); if (!s.email) return manual;
    return decide(s, rec, o);
  }
  /* A new password was just saved with the reset link's token: sign in with it, under the same rule. */
  async function afterReset(token, password, o) {
    o = opts(o);
    var rec = pending(o.store, o.now), email = await whose(token, o.fetch);
    if (!email) return { step: "manual", email: rec ? rec.email : "" };
    try {
      var r = await o.fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: email, password: password }) });
      var j = r.ok ? await r.json() : null;
      if (j && j.session) { j.session.email = email; return decide(j.session, rec, o); }
    } catch (e) {}
    return { step: "manual", email: email };
  }

  /* Someone already signed in here: true when that session still works, renewing it if the access token has expired.
     Only a refusal clears it; an outage leaves it for next time. */
  async function restore(o) {
    o = opts(o);
    var s = session(o.store); if (!s) return false;
    try {
      if ((await o.fetch("/api/auth/me", { headers: { Authorization: "Bearer " + s.access_token } })).ok) return true;
      var r = await o.fetch("/api/auth/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refresh_token: s.refresh_token }) });
      if (r.status === 401) { del(o.store, SESSION_KEY); return false; }
      var j = r.ok ? await r.json() : null;
      return !!(j && j.session && set(o.store, SESSION_KEY, j.session));
    } catch (e) { return false; }
  }

  /* While a confirmation e-mail is outstanding: call `tryOnce` (resolving true once signed in) when the visitor comes
     back to this page, and a few times on its own for a link opened on another device. Returns stop(). */
  function waitFor(tryOnce, env) {
    env = env || { window: root, document: root.document, now: Date.now, setTimeout: function (f, ms) { return root.setTimeout(f, ms); }, clearTimeout: function (id) { root.clearTimeout(id); } };
    var tries = 0, last = -Infinity, busy = false, done = false, timers = [];
    async function attempt() {
      if (done || busy || tries >= MAX_TRIES || env.document.visibilityState !== "visible" || env.now() - last < GAP_MS) return;
      busy = true; tries++; last = env.now();
      var ok = false; try { ok = await tryOnce(); } catch (e) {}
      busy = false;
      if (ok || tries >= MAX_TRIES) stop();
    }
    function stop() {
      done = true;
      env.window.removeEventListener("focus", attempt); env.window.removeEventListener("pageshow", attempt);
      env.document.removeEventListener("visibilitychange", attempt);
      timers.forEach(function (t) { env.clearTimeout(t); });
    }
    env.window.addEventListener("focus", attempt); env.window.addEventListener("pageshow", attempt);
    env.document.addEventListener("visibilitychange", attempt);
    TIMES.forEach(function (ms) { timers.push(env.setTimeout(attempt, ms)); });
    return stop;
  }

  root.PT_SIGNIN = { KEY: KEY, SESSION_KEY: SESSION_KEY, TTL_MS: TTL_MS, MAX_TRIES: MAX_TRIES, safeNext: safeNext, remember: remember, pending: pending,
    forget: forget, session: session, enter: enter, finish: finish, afterReset: afterReset, restore: restore, waitFor: waitFor };
})(typeof window !== "undefined" ? window : this);
