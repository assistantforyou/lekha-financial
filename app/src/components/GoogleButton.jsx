import { useEffect, useState } from "react"

/* "Continue with Google": shown only while the provider is switched on in Supabase (GET /api/auth/providers), and never
   inside an app's built-in browser, where Google refuses to sign anyone in (public/pt-signin.js). Shared by the app and
   the sign-in bundle, so it styles itself and imports nothing. */
let asked = null
const enabled = () => (asked = asked || fetch("/api/auth/providers").then((r) => (r.ok ? r.json() : null)).then((j) => !!(j && j.google)).catch(() => false))

const S = {
  button: { display: "flex", alignItems: "center", justifyContent: "center", gap: 10, width: "100%", minHeight: 44, padding: "0 14px", borderRadius: 8, border: "1px solid #747775", background: "#fff", color: "#1f1f1f", font: "inherit", fontSize: 14, fontWeight: 600, cursor: "pointer" },
  row: { display: "flex", alignItems: "center", gap: 10, margin: "14px 0", fontSize: 12, opacity: 0.7 },
  line: { flex: 1, height: 1, background: "currentColor", opacity: 0.25 },
}

const Mark = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
    <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92a8.78 8.78 0 0 0 2.68-6.62z" />
    <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.33-1.58-5.04-3.71H.96v2.33A9 9 0 0 0 9 18z" />
    <path fill="#FBBC05" d="M3.96 10.71a5.41 5.41 0 0 1 0-3.42V4.96H.96a9 9 0 0 0 0 8.08l3-2.33z" />
    <path fill="#EA4335" d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.58A8.65 8.65 0 0 0 9 0 9 9 0 0 0 .96 4.96l3 2.33C4.67 5.16 6.66 3.58 9 3.58z" />
  </svg>)

export function GoogleButton({ label, or, next, onStart }) {
  const [on, setOn] = useState(false), [busy, setBusy] = useState(false)
  useEffect(() => {
    let alive = true
    if (window.PT_SIGNIN && !window.PT_SIGNIN.embedded()) enabled().then((v) => alive && setOn(v))
    const back = (e) => { if (e.persisted) setBusy(false) }   // returned from Google with the Back button
    window.addEventListener("pageshow", back)
    return () => { alive = false; window.removeEventListener("pageshow", back) }
  }, [])
  if (!on) return null
  const start = async () => {
    setBusy(true)
    if (onStart) onStart()
    try { await window.PT_SIGNIN.startSSO("google", typeof next === "function" ? next() : next) } catch (e) { setBusy(false) }
  }
  return (<div translate="no" className="notranslate">
    <button type="button" onClick={start} disabled={busy} data-signin="google" style={{ ...S.button, opacity: busy ? 0.7 : 1 }}><Mark /><span>{label}</span></button>
    <div style={S.row}><span style={S.line} />{or}<span style={S.line} /></div>
  </div>)
}
