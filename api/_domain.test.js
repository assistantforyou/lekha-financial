// The old vercel.app address stays attached to the project (a released name could be claimed by someone else) and
// only forwards visitors to the real site. Nothing under /api may be forwarded: Stripe counts a redirect as a failed
// delivery, Vercel cron jobs do not follow one, and a tab left open on the old address would lose its sign-in header.
const assert = require("node:assert");
const { redirects = [] } = require("../vercel.json");

const OLD = "portfolio-terminal-pi-dusky.vercel.app";
const SITE = "https://www.lekhafinancial.com";

// where a request for host + path is sent, or null when this address serves it
function forwarded(host, path) {
  for (const r of redirects) {
    const hosts = (r.has || []).filter((h) => h.type === "host");
    if (hosts.length && !hosts.some((h) => h.value === host)) continue;
    const m = new RegExp(`^${r.source}$`).exec(path);
    if (m) return { to: r.destination.replace("$1", m[1] || ""), permanent: r.permanent };
  }
  return null;
}

for (const path of ["/", "/login.html", "/auth-callback.html", "/v2", "/v3", "/assets/index-abc.js", "/apis", "/api-docs"]) {
  assert.deepStrictEqual(forwarded(OLD, path), { to: SITE + path, permanent: false }, `old address forwards ${path}`);
}
for (const path of ["/api", "/api/", "/api/billing/webhook", "/api/auth/me", "/api/cron/alerts", "/api/data/quote"]) {
  assert.strictEqual(forwarded(OLD, path), null, `old address still serves ${path}`);
}
// no loop and no surprise: the real site, previews and the deployment addresses that cron jobs call are never forwarded
for (const host of ["www.lekhafinancial.com", "lekhafinancial.com", "portfolio-terminal-abc123-assistantforyou999-8501s-projects.vercel.app", "localhost:3477"]) {
  for (const path of ["/", "/login.html", "/api/billing/webhook"]) assert.strictEqual(forwarded(host, path), null, `${host}${path} is served`);
}
console.log("old address forwarding: ok");
