import { useEffect, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ReleasePolicies } from "@/components/ReleasePolicies"
import { GoogleButton } from "@/components/GoogleButton"
import * as A from "@/lib/account"
import { PLAN_NAME, PRICE, baht, termOf } from "@/lib/entitlements"
import { awaitEmail, awaitingEmail } from "@/lib/planIntent"
import { track } from "@/lib/pixel"

/* The account step of picking a plan: it opens over the Plans page the moment a visitor without a session chooses one.
   Same account calls as the profile page (lib/account.js). `onSignedIn(email)` carries on to checkout; closing it
   leaves the visitor on the Plans page. Its words follow the visitor's language (public/pt-signin.js).
   Views: signup (default) | login | confirm (an e-mail link has to be opened first) | recover. */
export default function PlanSignup({ plan, method, term, onClose, onSignedIn }) {
  const paid = plan !== "free", name = PLAN_NAME[plan], S = window.PT_SIGNIN
  const [lang] = useState(() => S.lang()), t = (key) => S.t(key, lang)
  const [expected] = useState(() => awaitingEmail())   // reopened while a confirmation e-mail is outstanding: start at sign-in
  const [view, setView] = useState(expected ? "login" : "signup"), [email, setEmail] = useState(expected || ""), [pw, setPw] = useState(""), [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false), [done, setDone] = useState(false), [msg, setMsg] = useState(null)   // msg: {key, ok}
  const working = useRef(false)
  const go = (v) => { setMsg(null); setShow(false); setView(v) }
  const signedIn = () => {
    setDone(true); setMsg(null)
    // a free account that has just been confirmed has nothing left to do here: on to the profile
    if (!paid && (view === "confirm" || expected)) { history.replaceState(null, "", S.confirmed(location.pathname + location.hash)); return setTimeout(() => location.reload(), 300) }
    onSignedIn(email)
  }

  /* one account call at a time; a refusal becomes a short message */
  const run = async (action, job) => {
    if (working.current) return
    working.current = true; setBusy(true); setMsg(null)
    try { await job() } catch (e) { setMsg({ key: view === "confirm" && action === "login" && e.status === 400 ? "notYet" : S.errorKey(e.status || 0, e.code, action) }) }
    finally { working.current = false; setBusy(false) }
  }
  const recover = () => run("recover", async () => { if (!email.trim()) return setMsg({ key: "enterEmail" }); await A.recover(email); awaitEmail(email); setMsg({ ok: true, key: "resetSent" }) })
  const signIn = () => run("login", async () => { await A.login(email, pw); signedIn() })
  const resend = () => run("signup", async () => { const j = await A.signup(email, pw); if (!j.confirm) return signedIn(); awaitEmail(email); setMsg({ ok: true, key: "sent" }) })
  const submit = (e) => {
    e.preventDefault()
    if (view === "recover") return recover()
    if (view !== "signup") return signIn()
    run("signup", async () => {
      const j = await A.signup(email, pw); track("CompleteRegistration", { status: true, content_name: "Free", value: 0, currency: "THB" }, "reg")
      if (j.confirm) { awaitEmail(email); go("confirm") } else signedIn()
    })
  }

  /* While the confirmation link is outstanding: sign in with what was just typed when the visitor comes back, or when
     the link was opened on another device. Opened in this browser, the link signs in by itself and this page reloads.
     A failed try stays silent (the link may not have been opened yet); the button does the same with a visible answer. */
  useEffect(() => {
    if (view !== "confirm") return
    let dead = false
    const stop = S.waitFor(async () => {
      if (working.current) return false
      try { await A.login(email, pw) } catch (e) { return false }
      if (!dead) signedIn()
      return true
    })
    return () => { dead = true; stop() }
  }, [view])

  const title = t(view === "recover" ? "forgot" : view === "confirm" ? "check" : view === "login" ? "signin" : "create")
  const action = view === "recover" ? t("next") : title
  const inbox = S.inbox(email)
  const row = (label, onClick, disabled) => (
    <button type="button" className="si-row" disabled={disabled} onClick={onClick}><span className="si-grow">{label}</span><span className="si-chev" aria-hidden="true" /></button>)
  const status = <p aria-live="polite" className={"si-msg" + (msg && !msg.ok ? " bad" : "")}>{msg ? t(msg.key) : ""}</p>

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !done) onClose() }}>
      {/* "shell": the dialog renders outside the app root, so it asks for the shell's scoped style reset (index.css) */}
      <DialogContent className="shell si si-themed si-sheet notranslate max-w-[420px]" translate="no" lang={lang} data-plan-signup={plan} hideClose={done}
        onOpenAutoFocus={(e) => { if (!matchMedia("(pointer: fine)").matches) { e.preventDefault(); e.currentTarget.focus() } }}>
        <DialogHeader className="gap-1 text-left"><DialogTitle className="si-title pr-8">{title}</DialogTitle><DialogDescription className="si-sub">{name} · {paid && method === "qr" ? `${baht(termOf(term).thb[plan])} · ${S.t("days", lang, termOf(term).days)} · QR` : PRICE[plan].replace(/\/(month|mo)$/, t("perMonth"))}</DialogDescription></DialogHeader>
        {view === "confirm" ? (
          <div className="si-stack si-center" data-signin="confirm">
            <div><p className="si-strong">{email}</p><p className="si-sub">{t("tap")}</p></div>
            {done ? <p className="si-sub flex items-center justify-center gap-2"><Loader2 className="size-4 animate-spin" />{t(paid ? "openingCheckout" : "signingIn")}</p>
              : <>
                {inbox && <a className="si-btn" href={inbox} target="_blank" rel="noopener noreferrer">{t("gmail")}</a>}
                <div className="si-group">
                  {row(t("done"), signIn, busy)}
                  {row(t("resend"), resend, busy)}
                  {row(t("change"), () => { setPw(""); go("signup") })}
                  {row(t("forgot"), () => go("recover"))}
                </div>
              </>}
            {status}
          </div>
        ) : (<>
          {view !== "recover" && <GoogleButton label={t("google")} or={t("or")} next={() => location.pathname + location.search + location.hash} onStart={() => awaitEmail("")} />}
          <form onSubmit={submit} className="si-stack">
            <div className="si-group">
              <div className="si-field"><input id="plan-email" type="email" aria-label={t("email")} placeholder={t("email")} autoComplete="username" autoCapitalize="none" spellCheck={false} required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
              {view !== "recover" && <div className="si-field"><input id="plan-pw" type={show ? "text" : "password"} aria-label={t("password")} placeholder={t("password")} autoComplete={view === "login" ? "current-password" : "new-password"} autoCapitalize="none" spellCheck={false} required minLength={8} maxLength={72} value={pw} onChange={(e) => setPw(e.target.value)} />
                <button type="button" className="si-peek" aria-pressed={show} onClick={() => setShow(!show)}>{t(show ? "hide" : "show")}</button></div>}
            </div>
            {view === "signup" && <p className="si-note">{t("rule")}</p>}
            {view === "signup" && <ReleasePolicies />}
            <button type="submit" className="si-btn" disabled={busy || done}>{done ? <><Loader2 className="size-5 animate-spin" />{t(paid ? "openingCheckout" : "signingIn")}</> : busy ? t("busy") : action}</button>
            {paid && view === "signup" && <p className="si-msg">{t("checkoutNext")}</p>}
          </form>
          {!done && <div className="si-links">
            <button type="button" className="si-text" onClick={() => go(view === "signup" || view === "recover" ? "login" : "signup")}>{t(view === "signup" || view === "recover" ? "signin" : "create")}</button>
            {view === "login" && <button type="button" className="si-text" onClick={() => go("recover")}>{t("forgot")}</button>}
          </div>}
          {msg && status}
        </>)}
      </DialogContent>
    </Dialog>)
}
