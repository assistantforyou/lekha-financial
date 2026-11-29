// A visitor typed "BBL" (Bangkok Bank) and met a dead end: the bare ticker has no US listing, search never offered
// BBL.BK because US names containing "bbl" filled the list, and a long history returned 2022 prices of a delisted
// security under that ticker. These tests hold all three shut.
const assert = require("assert");
const svc = require("./_fin/service"), sec = require("./_fin/providers/sec"), alpaca = require("./_fin/providers/alpaca"), yahoo = require("./_fin/providers/yahoo"),
  twelve = require("./_fin/providers/twelvedata"), finnhub = require("./_fin/providers/finnhub"), fmp = require("./_fin/providers/fmp"), news = require("./_fin/providers/news"), S = require("./_fin/schemas");
const SET = require("./_data/set.json");
news.company = news.mentioning = news.market = async () => [];   // no network from this test

const iso = (daysAgo) => new Date(Date.now() - daysAgo * 864e5).toISOString().slice(0, 10);
const bars = (...ago) => ago.map((d) => S.bar(iso(d), 10, 11, 9, 10, 100));
// US directory as the SEC serves it: no BBL, plenty of names that merely contain the letters, and CPF (a US bank)
const DIR = [["BBLG", "Bone Biologics Corp"], ["BBLR", "Bubblr Inc."], ["PEB", "Pebblebrook Hotel Trust"], ["PEB-PE", "Pebblebrook Hotel Trust"], ["PEB-PF", "Pebblebrook Hotel Trust"], ["PEB-PG", "Pebblebrook Hotel Trust"], ["PEB-PH", "Pebblebrook Hotel Trust"],
  ["CPF", "Central Pacific Financial Corp"], ["ZZQA", "Zzq Alpha"], ["ZZQB", "Zzq Beta"], ["ZZQC", "Zzq Gamma"], ["ZZQD", "Zzq Delta"], ["ZZQE", "Zzq Epsilon"], ["ZZQF", "Zzq Zeta"]].map(([ticker, name], i) => ({ cik: String(i + 1), ticker, name }));
sec.directory = async () => DIR;
const asked = [];
finnhub.configured = fmp.configured = () => false;
yahoo.search = async (q) => { asked.push(q.toUpperCase()); return q.toUpperCase() === "ZZQ" ? [{ symbol: "ZZQ.BK", name: "Zzq Thai", exchange: "Thailand", type: "equity", source: "Yahoo Finance" }] : []; };
alpaca.configured = twelve.configured = () => true;
const none = async () => { throw new Error("empty"); };
yahoo.history = twelve.history = yahoo.quote = twelve.quote = none; alpaca.quotes = async () => ({});

(async () => {
  // the built-in Thai list is well formed
  assert.ok(SET.length >= 90); assert.ok(SET.every(([t, n]) => /^[A-Z0-9-]+\.BK$/.test(t) && n), "every entry is TICKER.BK with a name");

  // search: the Thai listing is near the top even when US substring matches fill the list
  const r = (await svc.search("BBL")).data.results.map((x) => x.symbol);
  assert.ok(r.indexOf("BBL.BK") >= 0 && r.indexOf("BBL.BK") < 2, "BBL.BK is offered first for BBL, got " + r.join(","));
  // every built-in Thai ticker is reachable from its bare form, with no external search provider at all
  const ys = yahoo.search; yahoo.search = async () => { throw new Error("down"); };
  for (const [t] of SET) { const got = (await svc.search(t.replace(".BK", ""))).data.results.map((x) => x.symbol); assert.ok(got.indexOf(t) >= 0 && got.indexOf(t) < 3, `${t} missing from search for its bare ticker: ${got.slice(0, 5)}`); }
  yahoo.search = ys;
  // an exact US ticker stays first; its Thai namesake follows
  const cpf = (await svc.search("CPF")).data.results.map((x) => x.symbol); assert.deepStrictEqual(cpf.slice(0, 2), ["CPF", "CPF.BK"]);
  // a listing outside the built-in list is still found: the external search is asked although the US list is already long
  const z = (await svc.search("ZZQ")).data.results.map((x) => x.symbol);
  assert.ok(asked.includes("ZZQ"), "external search consulted"); assert.strictEqual(z[0], "ZZQ.BK");

  // anonymous lookups must not drain a metered search quota, and an answer (also an empty one) is asked for once
  const metered = []; finnhub.configured = () => true; finnhub.search = async (q) => { metered.push(q); return []; };
  await svc.search("ZZQ"); await svc.listingHint("NOSUCH2"); await svc.listingHint("NOSUCH2");
  assert.deepStrictEqual(metered, [], "a long US result list or a failed price lookup uses only the unmetered provider");
  assert.strictEqual(asked.filter((q) => q === "NOSUCH2").length, 1); await svc.search("ZZQ"); assert.strictEqual(asked.filter((q) => q === "ZZQ").length, 1);
  await svc.search("qqqqqq"); await svc.search("QQQQQQ"); assert.strictEqual(metered.length, 1, "the short-list search is cached too");
  finnhub.configured = () => false;

  // history: bars that stopped long ago belong to a delisted security and are never served as this ticker's prices
  alpaca.history = async () => bars(1700, 1500);
  await assert.rejects(() => svc.getHistoricalPrices("BBL", { days: 1900 }), /no_provider_for_history/);
  await assert.rejects(() => svc.getHistoricalPrices("BBL", { days: 1900, asOf: iso(100) }), /no_provider_for_history/);
  // ... including one already sitting in the cache from before this rule existed
  await require("./_fin/cache").cacheFetch("history", "OLDCACHE/1900", async () => ({ data: bars(1500), source: "alpaca", attempts: [] }));
  await assert.rejects(() => svc.getHistoricalPrices("OLDCACHE", { days: 1900 }), /no_current_history/);
  alpaca.history = async () => bars(12, 4);
  assert.strictEqual((await svc.getHistoricalPrices("LIVE1", { days: 30 })).data.length, 2, "a trading symbol is unaffected, holidays included");

  // the hint: only a ticker with no US listing is redirected, and only to a Thai one
  const h = await svc.listingHint("BBL"); assert.strictEqual(h.redirect, "BBL.BK"); assert.strictEqual(h.suggest[0].symbol, "BBL.BK"); assert.ok(/Bangkok Bank/.test(h.suggest[0].name));
  const us = await svc.listingHint("CPF"); assert.strictEqual(us.redirect, null, "a US ticker is never replaced"); assert.strictEqual(us.suggest[0].symbol, "CPF.BK");
  assert.strictEqual(await svc.listingHint("BBL.BK"), null); assert.strictEqual(await svc.listingHint("BTC-USD"), null); assert.strictEqual(await svc.listingHint("^GSPC"), null); assert.strictEqual(await svc.listingHint("NOSUCH"), null); assert.strictEqual(await svc.listingHint("bad symbol!"), null);
  assert.strictEqual((await svc.listingHint("ZZQ")).redirect, "ZZQ.BK");
  sec.directory = async () => { throw new Error("sec_down"); };
  assert.strictEqual((await svc.listingHint("BBL")).redirect, null, "without the US directory nothing is replaced, only offered");
  sec.directory = async () => DIR;

  // the company page and the HTTP routes carry the hint
  const bundle = await svc.getCompanyBundle("BBL"); assert.strictEqual(bundle.quote.ok, false); assert.strictEqual(bundle.listing.redirect, "BBL.BK");
  const handlers = require("./_h/data/handlers"), res = { code: 0, body: null, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await handlers.make("quote")({ method: "GET", query: { symbol: "BBL" }, headers: {}, url: "/api/data/quote?symbol=BBL" }, res);
  assert.strictEqual(res.body.listing.redirect, "BBL.BK");

  // the AI analyst is told where the ticker lives instead of only "no data"
  const tool = await require("./_ai/tools").run("get_quote", { symbol: "BBL" });
  assert.strictEqual(tool.ok, false); assert.ok(/BBL\.BK/.test(tool.lines.join(" ")), tool.lines.join(" "));

  // holdings pricing (the shared multi-symbol series) drops dead series too
  const P = require("./_prices"), f = global.fetch; process.env.ALPACA_API_KEY_ID = "t"; process.env.ALPACA_API_SECRET_KEY = "t";
  global.fetch = async () => ({ ok: true, json: async () => ({ bars: { BBL: [{ t: iso(1500) + "T05:00:00Z", c: 60 }], LIVE2: [{ t: iso(2) + "T05:00:00Z", c: 5 }] } }) });
  assert.deepStrictEqual(Object.keys((await P.getSeries(["BBL", "LIVE2"], 2000, { fallback: false })).data), ["LIVE2"]); global.fetch = f;

  // the browser: instant local search, and what the company page does with a hint
  const sym = await import("../app/src/lib/symbols.js");
  assert.strictEqual(sym.searchLocal("BBL")[0].symbol, "BBL.BK"); assert.deepStrictEqual(sym.searchLocal("BA").slice(0, 2).map((x) => x.symbol), ["BA", "BA.BK"]);
  assert.strictEqual(sym.searchLocal("bangkok bank")[0].symbol, "BBL.BK"); assert.strictEqual(sym.lookupLocal("PTT.BK").type, "equity");
  const L = await import("../app/src/lib/listing.js");
  assert.strictEqual(L.redirectFor({ quote: { ok: false }, listing: { redirect: "BBL.BK" } }, "BBL"), "BBL.BK");
  assert.strictEqual(L.redirectFor({ quote: { ok: true }, listing: { redirect: "BBL.BK" } }, "BBL"), null, "a symbol with a price is never replaced");
  assert.strictEqual(L.redirectFor({ quote: { ok: false }, listing: { redirect: "BBL.BK" } }, "KBANK"), null, "a hint for another ticker is ignored");
  assert.strictEqual(L.redirectFor(null, "BBL"), null);
  assert.strictEqual(L.companyPath("BBL.BK", "BBL", "news"), "company/BBL.BK?from=BBL&tab=news");
  console.log("ok listings"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
