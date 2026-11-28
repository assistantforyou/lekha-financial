import { ReleasePolicies } from "../../app/src/components/ReleasePolicies"
import LangPrompt from "../../app/src/components/LangPrompt"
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
  const r = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  })
  const j = await r.json().catch(() => ({}))
  return { ok: r.ok, status: r.status, j }
}

export default function Login() {
  const [mode, setMode] = React.useState(() => {
    try {
      const q = new URLSearchParams(location.search)
      return q.get("mode") === "signup" || q.get("mode") === "setup" ? "setup" : "login"
    } catch (e) { return "login" }
  })
  const [busy, setBusy] = React.useState(false)
  const [msg, setMsg] = React.useState({ text: "", kind: "" })
  const [email, setEmail] = React.useState(() => S().pending()?.email || "")
  const [password, setPassword] = React.useState("")
  const [repeat, setRepeat] = React.useState("")
  const first = React.useRef(null)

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
    first.current?.focus()
  }, [mode])

  // the confirmation link opened in another tab of this browser signs in there: follow it
  React.useEffect(() => {
    const back = nextUrl()
    const f = (e) => { if (e.key === S().SESSION_KEY && S().session()) location.replace(back) }
    window.addEventListener("storage", f)
    return () => window.removeEventListener("storage", f)
  }, [])

  // While the confirmation e-mail is outstanding: sign in with what was just typed when the visitor comes back.
  const signingIn = React.useRef(null)   // a click during a silent try shares its answer
  function tryLogin() {
    if (signingIn.current) return signingIn.current
    const attempt = async () => {
      try {
        const r = await post("/api/auth/login", { email: email.trim(), password })
        if (!r.ok || !r.j.session) return { ok: false, error: r.j?.error }
        const back = nextUrl()
        S().enter(r.j.session)
        location.replace(back)
        return { ok: true }
      } catch {
        return { ok: false, error: "Could not reach the server." }
      }
    }
    return (signingIn.current = attempt().finally(() => { signingIn.current = null }))
  }
  React.useEffect(() => {
    if (mode !== "confirm") return
    return S().waitFor(async () => (await tryLogin()).ok)
  }, [mode])

  async function signIn(ev) {
    ev.preventDefault()
    if (busy) return
    setBusy(true)
    setMsg({ text: "", kind: "" })
    const r = await tryLogin()
    if (!r.ok) {
      setMsg({ text: r.error || "Wrong email or password.", kind: "err" })
      setBusy(false)
    }
  }

  async function create(ev) {
    ev.preventDefault()
    if (busy) return
    if (password !== repeat) {
      setMsg({ text: "Passwords do not match.", kind: "err" })
      return
    }
    setBusy(true)
    setMsg({ text: "", kind: "" })
    try {
      const r = await post("/api/auth/signup", {
        email: email.trim(),
        password,
      })
      if (!r.ok) {
        setMsg({ text: r.j?.error || "Could not create the account.", kind: "err" })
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
      } else {
        // the link, opened in this browser, signs in and returns here; the password stays in memory for the wait
        S().remember(email, nextUrl())
        setMode("confirm")
      }
    } catch {
      setMsg({ text: "Could not reach the server.", kind: "err" })
    } finally {
      setBusy(false)
    }
  }

  async function resend() {
    if (busy) return
    setBusy(true)
    setMsg({ text: "", kind: "" })
    try {
      const r = await post("/api/auth/signup", { email: email.trim(), password })
      if (r.ok) S().remember(email)
      setMsg(r.ok ? { text: "A new link is on its way.", kind: "ok" } : { text: r.j?.error || "Could not send the link.", kind: "err" })
    } catch {
      setMsg({ text: "Could not reach the server.", kind: "err" })
    } finally {
      setBusy(false)
    }
  }

  async function recover() {
    if (!email.trim()) {
      setMsg({ text: "Enter your email first.", kind: "err" })
      return
    }
    setMsg({ text: "", kind: "" })
    try {
      const r = await post("/api/auth/recover", { email: email.trim() })
      if (r.ok) S().remember(email, new URLSearchParams(location.search).get("next") ? nextUrl() : undefined)
      setMsg({
        text: r.j?.message || "Check your email.",
        kind: r.ok ? "ok" : "err",
      })
    } catch {
      setMsg({ text: "Could not reach the server.", kind: "err" })
    }
  }

  const setup = mode === "setup", waiting = mode === "confirm"

  return (
    <div className="flex min-h-svh flex-col items-center justify-center px-6 py-16">
      <div style={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 50 }}><LangPrompt /></div>
      <img
        src="/login/lekha.png"
        alt="Lekha Financials"
        draggable={false}
        className="mb-11 h-11 w-auto select-none"
      />

      <div className="w-full max-w-[288px]">
        <h1 className="mb-8 text-center text-[15px] font-normal tracking-[0.01em] text-foreground">
          {waiting ? "Check your email" : setup ? "Create account" : "Sign in"}
        </h1>

        {waiting && (
          <div className="space-y-4 text-center" data-signin="confirm">
            <p className="text-[14px] leading-relaxed">A confirmation link is on its way to <b className="break-all">{email.trim()}</b></p>
            <p className="text-[13px] leading-relaxed text-muted-foreground">Open it on this device and you are signed in. If you open it somewhere else, come back to this page. Nothing after a few minutes? Check your spam folder.</p>
            <Button type="button" className="w-full" disabled={busy} onClick={async () => { setBusy(true); setMsg({ text: "", kind: "" }); const r = await tryLogin(); if (!r.ok) { setMsg({ text: r.error || "Not confirmed yet.", kind: "err" }); setBusy(false) } }}>I have confirmed, sign in</Button>
            <div className="flex flex-col items-center gap-2">
              <Button type="button" variant="link" disabled={busy} onClick={resend} className="h-auto px-0 text-[13px]">Send the link again</Button>
              <Button type="button" variant="link" onClick={() => { setMsg({ text: "", kind: "" }); setPassword(""); setRepeat(""); setMode("setup") }} className="h-auto px-0 text-[13px]">Use a different email</Button>
              <Button type="button" variant="link" onClick={recover} className="h-auto px-0 text-[13px]">Already had an account? Reset the password</Button>
            </div>
          </div>
        )}

        {!waiting && <form onSubmit={setup ? create : signIn} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="email">Email</Label>
            <Input
              ref={first}
              id="email"
              type="email"
              name="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              name="password"
              autoComplete={setup ? "new-password" : "current-password"}
              minLength={8}
              maxLength={72}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          {setup && (
            <div className="space-y-1.5">
              <Label htmlFor="repeat">Repeat password</Label>
              <Input
                id="repeat"
                type="password"
                name="repeat"
                autoComplete="new-password"
                minLength={8}
                maxLength={72}
                value={repeat}
                onChange={(e) => setRepeat(e.target.value)}
                required
              />
            </div>
          )}

          <Button type="submit" className="mt-6 w-full" disabled={busy}>
            {busy
              ? setup
                ? "Creating…"
                : "Signing in…"
              : setup
                ? "Create account"
                : "Sign in"}
          </Button>
        </form>}

        {setup && <ReleasePolicies />}
        {mode === "login" && (
          <Button
            type="button"
            variant="link"
            onClick={recover}
            className="mx-auto mt-4 block h-auto px-0 text-[13px]"
          >
            Forgot password?
          </Button>
        )}

        {!waiting && (
          <Button
            type="button"
            variant="link"
            onClick={() => {
              setMsg({ text: "", kind: "" })
              setPassword("")
              setRepeat("")
              setMode(setup ? "login" : "setup")
            }}
            className="mx-auto mt-2 block h-auto px-0 text-[13px]"
          >
            {setup ? "Sign in instead" : "Create an account"}
          </Button>
        )}

        <p
          aria-live="polite"
          className={
            "mt-4 min-h-[1rem] text-center text-[12.5px] leading-snug " +
            (msg.kind === "err"
              ? "text-destructive"
              : msg.kind === "ok"
                ? "text-muted-foreground"
                : "text-transparent")
          }
        >
          {msg.text || "·"}
        </p>
      </div>
    </div>
  )
}
