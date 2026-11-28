// Run: node api/_auth-sso.test.js
// Google sign-in through Supabase with PKCE. The button exists only while the provider is switched on in Supabase.
const assert = require("assert");
Object.assign(process.env, { SUPABASE_URL: "https://fixture.invalid", SUPABASE_SERVICE_ROLE_KEY: "fixture", SITE_URL: "https://www.fixture.invalid", AUDIT_DISABLED: "1" });
let settings = { external: { google: false, email: true } }, token, asked = [];
global.fetch = async (url, o = {}) => {
  const u = String(url);
  if (u.includes("/rpc/pt_rate_hit")) return Response.json(true);
  if (u.endsWith("/auth/v1/settings")) { asked.push(u); return Response.json(settings); }
  if (u.includes("/auth/v1/token?grant_type=pkce")) { asked.push(JSON.parse(o.body)); return Response.json(token.body, { status: token.status }); }
  return Response.json({}, { status: 404 });
};
const route = require("./auth/[action].js");
const call = async (method, action, { query = {}, body } = {}) => {
  const out = { status: 200, body: null, headers: {} };
  const res = { statusCode: 200, setHeader(k, v) { out.headers[k.toLowerCase()] = v; }, status(c) { out.status = c; this.statusCode = c; return this; }, json(j) { out.body = j; return this; }, end() { out.status = this.statusCode; return this; } };
  await route({ method, query: { action, ...query }, body, headers: {} }, res);
  return out;
};
(async () => {
  let r = await call("GET", "providers"); assert.deepStrictEqual(r.body, { google: false });
  route._resetProviders(); settings = { external: { google: true } };
  r = await call("GET", "providers"); assert.deepStrictEqual(r.body, { google: true });
  const before = asked.length; await call("GET", "providers"); assert.strictEqual(asked.length, before, "remembered briefly");

  const challenge = "A".repeat(43);
  r = await call("GET", "oauth", { query: { provider: "google", challenge } });
  assert.strictEqual(r.status, 302);
  const to = new URL(r.headers.location);
  assert.strictEqual(to.origin + to.pathname, "https://fixture.invalid/auth/v1/authorize");
  assert.strictEqual(to.searchParams.get("provider"), "google");
  assert.strictEqual(to.searchParams.get("redirect_to"), "https://www.fixture.invalid/auth-callback.html");
  assert.strictEqual(to.searchParams.get("code_challenge"), challenge); assert.strictEqual(to.searchParams.get("code_challenge_method"), "s256");
  for (const query of [{ provider: "evil", challenge }, { provider: "google" }, { provider: "google", challenge: "short" }, { provider: "google", challenge: challenge + "&x=1" }]) assert.strictEqual((await call("GET", "oauth", { query })).status, 400, JSON.stringify(query));

  token = { status: 200, body: { access_token: "a", refresh_token: "r", expires_in: 3600, user: { id: "u1", email: "g@gmail.com", created_at: new Date().toISOString() } } };
  r = await call("POST", "exchange", { body: { code: "the-code", verifier: "v".repeat(43) } });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.session.email, "g@gmail.com"); assert.strictEqual(r.body.new_account, true);
  assert.deepStrictEqual(asked.at(-1), { auth_code: "the-code", code_verifier: "v".repeat(43) });
  token.body.user.created_at = "2020-01-01T00:00:00Z"; assert.strictEqual((await call("POST", "exchange", { body: { code: "c", verifier: "v".repeat(43) } })).body.new_account, false);
  token = { status: 400, body: { error_code: "bad_code_verifier" } }; assert.strictEqual((await call("POST", "exchange", { body: { code: "c", verifier: "v".repeat(43) } })).status, 400);
  for (const body of [{}, { code: "c" }, { code: "c", verifier: "short" }]) assert.strictEqual((await call("POST", "exchange", { body })).status, 400);
  console.log("auth sso: ok");
})().catch((e) => { console.error(e); process.exit(1); });
