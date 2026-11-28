// Run: node api/_auth-email-limit.test.js
// Supabase limits how many account e-mails it sends. When that limit is hit, the visitor is told no e-mail was sent
// (not "too many attempts", which blames them) and the server logs it so the owner can find it.
const assert = require("assert");
Object.assign(process.env, { SUPABASE_URL: "https://fixture.invalid", SUPABASE_SERVICE_ROLE_KEY: "fixture", SITE_URL: "https://fixture.invalid", AUDIT_DISABLED: "1" });
let upstream;
global.fetch = async (url) => {
  const u = String(url);
  if (u.includes("/rpc/pt_rate_hit")) return Response.json(true);
  if (u.includes("/auth/v1/signup") || u.includes("/auth/v1/recover")) return Response.json(upstream, { status: 429 });
  return Response.json({}, { status: 404 });
};
const route = require("./auth/[action].js");
const call = async (action, body) => {
  const out = { status: 200, body: null };
  const res = { setHeader() {}, status(c) { out.status = c; this.statusCode = c; return this; }, json(j) { out.body = j; return this; }, end() { return this; } };
  await route({ method: "POST", query: { action }, body, headers: {} }, res);
  return out;
};
(async () => {
  const logged = [], error = console.error; console.error = (...a) => logged.push(a.join(" "));
  const creds = { email: "reader@example.com", password: "long-enough-1" };
  upstream = { code: 429, error_code: "over_email_send_rate_limit", msg: "email rate limit exceeded" };
  for (const action of ["signup", "recover"]) {
    const r = await call(action, creds);
    assert.strictEqual(r.status, 429, action); assert.strictEqual(r.body.code, "email_limit", action);
    assert.match(r.body.error, /could not send the e-?mail/i, action);
  }
  assert.strictEqual(logged.filter((l) => l.includes("auth_email_limit")).length, 2);
  assert.ok(!logged.join(" ").includes(creds.email), "no address in the log");
  upstream = { code: 429, error_code: "over_request_rate_limit", msg: "slow down" };
  for (const action of ["signup", "recover"]) { const r = await call(action, creds); assert.strictEqual(r.status, 429); assert.notStrictEqual(r.body.code, "email_limit"); assert.match(r.body.error, /Too many/); }
  console.error = error;
  console.log("auth e-mail limit: ok");
})().catch((e) => { process.stderr.write(String(e && e.stack || e) + "\n"); process.exit(1); });
