import { ReleasePolicies } from "../../app/src/components/ReleasePolicies"
import { GoogleButton } from "../../app/src/components/GoogleButton"
import * as React from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

// Session storage, return addresses and the wait for a confirmation e-mail: public/pt-signin.js, loaded by login.html.
const S = () => window.PT_SIGNIN

// Where to send the visitor once they are signed in. The wall on the analyst and the tour pass ?next=<path they came
// from>; a sign-up made earlier in this browser remembers it too. Only paths on this site are accepted.
function nextUrl() {
  try {
    let p = new URLSearchParams(location.search).get("next")
    if (!p) return S().pending()?.next || "/"
    // The wall encodes it once so the link survives; URLSearchParams already
    // decoded one layer, so undo a second layer only when it decodes cleanly.
    try { p = decodeURIComponent(p) } catch (e) {}
    return S().safeNext(p, location.origin)
  } catch (e) {
    return "/"
  }
}

async function post(path, body) {
  try {
    const r = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
    })
    const j = await r.json().catch(() => ({}))
    return { ok: r.ok, status: r.status, j }
  } catch (e) {
    return { ok: false, status: 0, j: {} }
  }
}
const failure = (r, action) => ({ key: S().errorKey(r.status, r.j?.code, action), kind: "err" })

export default function Login() {
  // the visitor's language, without asking (public/pt-signin.js)
  const [lang] = React.useState(() => S().lang())
  const t = (key, ...args) => S().t(key, lang, ...args)
  const [mode, setMode] = React.useState(() => {
    try {
      const q = new URLSearchParams(location.search)
      return q.get("mode") === "signup" || q.get("mode") === "setup" ? "setup" : "login"
    } catch (e) { return "login" }
  })
  const [busy, setBusy] = React.useState(false)
  const [msg, setMsg] = React.useState(null)   // {key, kind}
  const [email, setEmail] = React.useState(() => S().pending()?.email || "")
  const [password, setPassword] = React.useState("")
  const [show, setShow] = React.useState(false)
  const first = React.useRef(null)
  const setup = mode === "setup", waiting = mode === "confirm"
  const title = t(waiting ? "check" : setup ? "create" : "signin")

  React.useEffect(() => {
    let alive = true
    fetch("/api/auth/setup")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (alive && j && j.needed) setMode("setup")
      })
      .catch(() => {})
    // already signed in (an expired access token is renewed): no form to fill in
    S().restore().then((ok) => { if (ok && alive) location.replace(nextUrl()) })
    return () => {
      alive = false
    }
  }, [])

  React.useEffect(() => {
    document.documentElement.lang = lang
    document.title = `${title} · Lekha Financials`
    first.current?.focus()
  }, [mode])

  // set while a new address waits for its confirmation: signing in then lands on the profile (a plan being bought comes first)
  const awaited = React.useRef(null)
  const destination = (fallback) => {
    if (awaited.current != null) return S().confirmed(awaited.current)
    // signing in by hand right after confirming (the link was opened in another app or on another device)
    return S().pending()?.email === email.trim().toLowerCase() ? S().confirmed(fallback) : fallback
  }

  // the confirmation link opened in another tab of this browser signs in there: follow it
  React.useEffect(() => {
    const back = nextUrl()
    const f = (e) => { if (e.key === S().SESSION_KEY && S().session()) location.replace(awaited.current != null ? S().confirmed(awaited.current) : back) }
    window.addEventListener("storage", f)
    return () => window.removeEventListener("storage", f)
  }, [])

  // While the confirmation e-mail is outstanding: sign in with what was just typed when the visitor comes back.
  const signingIn = React.useRef(null)   // a click during a silent try shares its answer
  function tryLogin() {
    if (signingIn.current) return signingIn.current
    const attempt = async () => {
      const r = await post("/api/auth/login", { email: email.trim(), password })
      if (!r.ok || !r.j.session) return { ok: false, r }
      const back = destination(nextUrl())
      S().enter(r.j.session)
      location.replace(back)
      return { ok: true }
    }
    return (signingIn.current = attempt().finally(() => { signingIn.current = null }))
  }
  React.useEffect(() => {
    if (mode !== "confirm") return
    return S().waitFor(async () => (await tryLogin()).ok)
  }, [mode])

  async function signIn(notYet) {
    if (busy) return
    setBusy(true)
    setMsg(null)
    const res = await tryLogin()
    if (!res.ok) {
      setMsg(notYet && res.r.status === 400 ? { key: "notYet", kind: "err" } : failure(res.r, "login"))
      setBusy(false)
    }
  }

  async function create() {
    if (busy) return
    setBusy(true)
    setMsg(null)
    const r = await post("/api/auth/signup", { email: email.trim(), password })
    if (!r.ok) {
      setMsg(failure(r, "signup"))
      setBusy(false)
      return
    }
    try {
      // the signup is tied to the ad it came from (first-touch tags kept by the app) and to the tour button when that is where it started
      let extra = {}
      try { const a = JSON.parse(localStorage.getItem("ptpub.v1.attr") || "null") || {}; for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]) if (a[k]) extra[k] = a[k] } catch {}
      if (new URLSearchParams(location.search).get("from") === "tour") extra.signup_from = "tour"
      window.ptTrack && window.ptTrack("CompleteRegistration", { status: true, content_name: "Free", value: 0, currency: "THB", ...extra }, "reg")
    } catch {}
    if (r.j.session) {
      const back = nextUrl()
      S().enter(r.j.session)
      location.replace(back)
      return
    }
    // the link, opened in this browser, signs in and returns here; the password stays in memory for the wait
    awaited.current = nextUrl()
    S().remember(email, awaited.current)
    setMode("confirm")
    setBusy(false)
  }

  async function resend() {
    if (busy) return
    setBusy(true)
    setMsg(null)
    const r = await post("/api/auth/signup", { email: email.trim(), password })
    if (r.ok) S().remember(email)
    setMsg(r.ok ? { key: "sent", kind: "ok" } : failure(r, "signup"))
    setBusy(false)
  }

  async function recover() {
    if (!email.trim()) {
      setMsg({ key: "enterEmail", kind: "err" })
      return
    }
    setMsg(null)
    const r = await post("/api/auth/recover", { email: email.trim() })
    if (r.ok) S().remember(email, new URLSearchParams(location.search).get("next") ? nextUrl() : undefined)
    setMsg(r.ok ? { key: "resetSent", kind: "ok" } : failure(r, "recover"))
  }

  const go = (next) => { awaited.current = null; setMsg(null); setPassword(""); setShow(false); setMode(next) }
  const link = "h-auto px-0 text-[13px]"
  const inbox = S().inbox(email)

  return (
    <div translate="no" className="notranslate flex min-h-svh flex-col items-center justify-center px-6 py-16">
      <select aria-label="Language" value={lang} onChange={(e) => S().setLang(e.target.value)} className="fixed top-3 right-3 h-9 rounded-md border border-input bg-background px-2 text-[13px]">
        {S().LANGS.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      </select>
      <img
        src="/login/lekha.png"
        alt="Lekha Financials"
        draggable={false}
        className="mb-9 h-11 w-auto select-none"
      />

      <div className="w-full max-w-[288px]">
        <h1 className="mb-6 text-center text-[17px] font-normal tracking-[0.01em] text-foreground">{title}</h1>

        {waiting ? (
          <div className="space-y-5 text-center" data-signin="confirm">
            <div className="space-y-1">
              <p className="break-all text-[15px] font-semibold">{email.trim()}</p>
              <p className="text-[14px] text-muted-foreground">{t("tap")}</p>
            </div>
            {inbox && <Button asChild className="h-11 w-full"><a href={inbox} target="_blank" rel="noopener noreferrer">{t("gmail")}</a></Button>}
            <div className="flex flex-wrap justify-center gap-x-5 gap-y-2">
              <Button type="button" variant="link" className={link} disabled={busy} onClick={() => signIn(true)}>{t("done")}</Button>
              <Button type="button" variant="link" className={link} disabled={busy} onClick={resend}>{t("resend")}</Button>
              <Button type="button" variant="link" className={link} onClick={() => go("setup")}>{t("change")}</Button>
              <Button type="button" variant="link" className={link} onClick={recover}>{t("forgot")}</Button>
            </div>
          </div>
        ) : (
          <>
            <GoogleButton label={t("google")} or={t("or")} next={nextUrl} />
            <form onSubmit={(e) => { e.preventDefault(); setup ? create() : signIn() }} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="email">{t("email")}</Label>
                <Input ref={first} id="email" type="email" name="email" autoComplete="email" autoCapitalize="none" spellCheck={false} className="h-11" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="password">{t("password")}</Label>
                <div className="relative">
                  <Input id="password" type={show ? "text" : "password"} name="password" autoComplete={setup ? "new-password" : "current-password"} autoCapitalize="none" spellCheck={false} placeholder={setup ? t("rule") : undefined} minLength={8} maxLength={72} className="h-11 pr-16" value={password} onChange={(e) => setPassword(e.target.value)} required />
                  <button type="button" aria-pressed={show} onClick={() => setShow(!show)} className="absolute inset-y-0 right-0 px-3 text-[12.5px] text-muted-foreground">{t(show ? "hide" : "show")}</button>
                </div>
              </div>
              <Button type="submit" className="h-11 w-full" disabled={busy}>{busy ? t("busy") : title}</Button>
            </form>
            {setup && <ReleasePolicies />}
            <div className="mt-4 flex flex-wrap justify-center gap-x-5 gap-y-2">
              <Button type="button" variant="link" className={link} onClick={() => go(setup ? "login" : "setup")}>{t(setup ? "signin" : "create")}</Button>
              {!setup && <Button type="button" variant="link" className={link} onClick={recover}>{t("forgot")}</Button>}
            </div>
          </>
        )}

        <p aria-live="polite" className={"mt-4 min-h-[1rem] text-center text-[13.5px] leading-snug " + (msg?.kind === "err" ? "text-destructive" : "text-muted-foreground")}>
          {msg ? t(msg.key) : ""}
        </p>
      </div>
    </div>
  )
}
