// Where a ticker typed without an exchange suffix actually trades. "BBL" is Bangkok Bank (BBL.BK), but no US provider knows
// it: search must offer the listing, and a dead end must say where to go. Pure module, no network.
const SET = require("../_data/set.json");   // Thai stocks that work without any search provider: [ticker.BK, company name]

const SUFFIX = /\.(HK|BK|T|L|TO|AX|SI|KS|KQ|SS|SZ|NS|BO|DE|PA|AS|SW|MI|MC|TW|NE|V)$/i;
const baseOf = (s) => String(s || "").trim().toUpperCase().replace(SUFFIX, "");
// a ticker with no exchange suffix that is not crypto or an index
const isBare = (s) => { const v = String(s || "").trim().toUpperCase(); return /^[A-Z0-9][A-Z0-9\-]{0,9}$/.test(v) && !/-USD$/.test(v); };
const row = ([symbol, name]) => ({ symbol, name, exchange: "SET", type: "equity", source: "built-in list" });
const builtIn = (ticker) => { const q = String(ticker || "").trim().toUpperCase(); return SET.filter(([s]) => baseOf(s) === q).map(row); };
const matching = (query) => { const q = String(query || "").trim().toLowerCase(); return q ? SET.filter(([s, n]) => s.toLowerCase().startsWith(q) || n.toLowerCase().includes(q)).map(row) : []; };
// A daily series that ended long ago is a delisted security (or the previous owner of a reused ticker), not a current price.
const STALE_DAYS = 45;
const isCurrent = (lastDate, now = Date.now()) => now - Date.parse(String(lastDate).slice(0, 10) + "T00:00:00Z") <= STALE_DAYS * 864e5;

module.exports = { SET, STALE_DAYS, baseOf, isBare, builtIn, matching, isCurrent };
