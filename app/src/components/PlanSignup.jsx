import { useEffect, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ReleasePolicies } from "@/components/ReleasePolicies"
import { GoogleButton } from "@/components/GoogleButton"
import * as A from "@/lib/account"
import { PLAN_NAME, PRICE } from "@/lib/entitlements"
import { awaitEmail, awaitingEmail } from "@/lib/planIntent"
import { track } from "@/lib/pixel"

/* The account step of picking a plan: it opens over the Plans page the moment a visitor without a session chooses one.
   Same account calls as the profile page (lib/account.js). `onSignedIn(email)` carries on to checkout; closing it
   leaves the visitor on the Plans page. Its words follow the visitor's language (public/pt-signin.js).
   Views: signup (default) | login | confirm (an e-mail link has to be opened first) | recover. */
export default function PlanSignup({ plan, onClose, onSignedIn }) {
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
  const link = "h-auto px-0 text-[13px] underline"

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !done) onClose() }}>
      {/* "shell": the dialog renders outside the app root, so it asks for the shell's scoped style reset (index.css) */}
      <DialogContent className="shell notranslate max-w-sm" translate="no" lang={lang} data-plan-signup={plan} hideClose={done}>
        <DialogHeader><DialogTitle className="pr-8 leading-snug">{title}</DialogTitle><DialogDescription>{name} · {PRICE[plan].replace(/\/(month|mo)$/, t("perMonth"))}</DialogDescription></DialogHeader>
        {view === "confirm" ? (
          <div className="space-y-4 text-center" data-signin="confirm">
            <div className="space-y-1"><p className="break-all text-[15px] font-semibold">{email}</p><p className="text-sm text-muted-foreground">{t("tap")}</p></div>
            {done ? <p className="flex items-center justify-center gap-2 text-sm"><Loader2 className="size-4 animate-spin" />{t(paid ? "openingCheckout" : "signingIn")}</p>
              : inbox && <Button asChild className="h-11 w-full"><a href={inbox} target="_blank" rel="noopener noreferrer">{t("gmail")}</a></Button>}
          </div>
        ) : (<>
          {view !== "recover" && <GoogleButton label={t("google")} or={t("or")} next={() => location.pathname + location.search + location.hash} onStart={() => awaitEmail("")} />}
          <form onSubmit={submit} className="space-y-3">
            <div className="space-y-1.5"><Label htmlFor="plan-email">{t("email")}</Label><Input id="plan-email" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} className="h-11" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            {view !== "recover" && <div className="space-y-1.5"><Label htmlFor="plan-pw">{t("password")}</Label>
              <div className="relative"><Input id="plan-pw" type={show ? "text" : "password"} autoComplete={view === "login" ? "current-password" : "new-password"} autoCapitalize="none" spellCheck={false} placeholder={view === "signup" ? t("rule") : undefined} className="h-11 pr-16" required minLength={8} maxLength={72} value={pw} onChange={(e) => setPw(e.target.value)} />
                <button type="button" aria-pressed={show} onClick={() => setShow(!show)} className="absolute inset-y-0 right-0 px-3 text-[12.5px] text-muted-foreground">{t(show ? "hide" : "show")}</button></div></div>}
            {view === "signup" && <ReleasePolicies />}
            <Button type="submit" className="h-auto min-h-11 w-full whitespace-normal py-2 leading-snug" disabled={busy || done}>{done ? <><Loader2 className="animate-spin" />{t(paid ? "openingCheckout" : "signingIn")}</> : busy ? t("busy") : action}</Button>
            {paid && view === "signup" && <p className="text-center text-[12.5px] text-muted-foreground">{t("checkoutNext")}</p>}
          </form>
        </>)}
        {msg && <Alert variant={msg.ok ? "success" : "destructive"}><AlertDescription>{t(msg.key)}</AlertDescription></Alert>}
        {!done && <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
          {view === "confirm" ? <>
            <Button type="button" variant="link" className={link} disabled={busy} onClick={signIn}>{t("done")}</Button>
            <Button type="button" variant="link" className={link} disabled={busy} onClick={resend}>{t("resend")}</Button>
            <Button type="button" variant="link" className={link} onClick={() => { setPw(""); go("signup") }}>{t("change")}</Button>
            <Button type="button" variant="link" className={link} onClick={() => go("recover")}>{t("forgot")}</Button>
          </> : <>
            <Button type="button" variant="link" className={link} onClick={() => go(view === "signup" || view === "recover" ? "login" : "signup")}>{t(view === "signup" || view === "recover" ? "signin" : "create")}</Button>
            {view === "login" && <Button type="button" variant="link" className={link} onClick={() => go("recover")}>{t("forgot")}</Button>}
          </>}
        </div>}
      </DialogContent>
    </Dialog>)
}
