/* What the company page does when a symbol returned no price. The server's hint (api/_fin/service.js listingHint) says where
   the ticker trades; `redirect` is only set when no US company uses it. */
export const redirectFor = (bundle, symbol) => {
  const to = bundle && !(bundle.quote && bundle.quote.ok) && bundle.listing && bundle.listing.redirect
  return to && to.replace(/\.[A-Z]+$/, "") === symbol ? to : null
}
export const companyPath = (to, from, tab) => { const q = new URLSearchParams({ from }); if (tab) q.set("tab", tab); return `company/${encodeURIComponent(to)}?${q}` }
