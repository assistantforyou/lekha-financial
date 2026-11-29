/* Getting a new or returning visitor signed in with as few steps as possible. One script, shared by the e-mail
   landing page (auth-callback.html), the sign-in page and the app; tested by api/_signin.test.js.

   The rule: a browser that asked for an e-mail (sign-up or password reset) is signed in as soon as that link is opened
   in it, and goes back to where it was. Any other browser is shown the address and asked first, and a signed-in account
   is never replaced without a click. Otherwise a link sent by somebody else could silently put the reader into the
   sender's account. Nothing here is security: the server verifies every token. */
(function (root) {
  "use strict";
  var KEY = "ptpub.v1.signup.pending";     // {email, next, at}: what this browser is waiting for
  var SESSION_KEY = "ptpub.v1.session";    // read by public/pt-datasource.js
  var TTL_MS = 24 * 36e5;
  var MAX_TRIES = 6, GAP_MS = 5000, TIMES = [20e3, 60e3, 150e3];   // the sign-in rate limit is small and shared

  var SSO_KEY = "ptpub.v1.signin.sso";        // {v, next, at}: the secret of a Google sign-in this browser started
  var NEW_KEY = "ptpub.v1.signin.registered"; // sessionStorage: a Google sign-in made a new account (the app counts it once)
  var SSO_TTL_MS = 10 * 60e3;
  var PROFILE = "/#/account/profile";          // where a confirmed e-mail address lands
  var LANDED_KEY = "ptpub.v1.signin.landed";   // sessionStorage: this tab just landed there (read by app/src/tour/store.js)
  var PLAN_KEY = "ptpub.v1.app.planIntent";    // app/src/lib/planIntent.js

  /* ---- words: the sign-in screens follow the visitor's language without being asked ---- */
  var LANGS = [["en", "English"], ["th", "ไทย"], ["zh-Hans", "简体中文"], ["zh-Hant", "繁體中文"], ["ja", "日本語"], ["ko", "한국어"], ["es", "Español"], ["hi", "हिन्दी"], ["vi", "Tiếng Việt"], ["fr", "Français"]];
  var COPY = {
    signin: ["Sign in", "เข้าสู่ระบบ", "登录", "登入", "ログイン", "로그인", "Iniciar sesión", "साइन इन करें", "Đăng nhập", "Se connecter"],
    create: ["Create account", "สร้างบัญชี", "创建账户", "建立帳戶", "アカウント作成", "계정 만들기", "Crear cuenta", "खाता बनाएँ", "Tạo tài khoản", "Créer un compte"],
    google: ["Continue with Google", "ดำเนินการต่อด้วย Google", "使用 Google 继续", "使用 Google 繼續", "Google で続行", "Google로 계속하기", "Continuar con Google", "Google से जारी रखें", "Tiếp tục với Google", "Continuer avec Google"],
    or: ["or", "หรือ", "或", "或", "または", "또는", "o", "या", "hoặc", "ou"],
    email: ["Email", "อีเมล", "邮箱", "電子郵件", "メールアドレス", "이메일", "Correo", "ईमेल", "Email", "E-mail"],
    password: ["Password", "รหัสผ่าน", "密码", "密碼", "パスワード", "비밀번호", "Contraseña", "पासवर्ड", "Mật khẩu", "Mot de passe"],
    newPassword: ["New password", "รหัสผ่านใหม่", "新密码", "新密碼", "新しいパスワード", "새 비밀번호", "Nueva contraseña", "नया पासवर्ड", "Mật khẩu mới", "Nouveau mot de passe"],
    rule: ["At least 8 characters", "อย่างน้อย 8 ตัวอักษร", "至少 8 个字符", "至少 8 個字元", "8文字以上", "8자 이상", "Mínimo 8 caracteres", "कम से कम 8 अक्षर", "Ít nhất 8 ký tự", "8 caractères minimum"],
    show: ["Show", "แสดง", "显示", "顯示", "表示", "표시", "Mostrar", "दिखाएँ", "Hiện", "Afficher"],
    hide: ["Hide", "ซ่อน", "隐藏", "隱藏", "非表示", "숨기기", "Ocultar", "छिपाएँ", "Ẩn", "Masquer"],
    forgot: ["Forgot password?", "ลืมรหัสผ่าน", "忘记密码？", "忘記密碼？", "パスワードを忘れた場合", "비밀번호 찾기", "¿Olvidaste la contraseña?", "पासवर्ड भूल गए?", "Quên mật khẩu?", "Mot de passe oublié ?"],
    check: ["Check your email", "ตรวจสอบอีเมลของคุณ", "查看你的邮箱", "查看你的電子郵件", "メールをご確認ください", "이메일을 확인하세요", "Revisa tu correo", "अपना ईमेल देखें", "Kiểm tra email", "Consultez vos e-mails"],
    tap: ["Tap the link to sign in.", "แตะลิงก์ในอีเมลเพื่อเข้าสู่ระบบ", "点击邮件中的链接即可登录。", "點選郵件中的連結即可登入。", "メール内のリンクを開くとログインできます。", "메일의 링크를 누르면 로그인됩니다.", "Toca el enlace para entrar.", "साइन इन के लिए लिंक पर टैप करें।", "Nhấn liên kết để đăng nhập.", "Touchez le lien pour vous connecter."],
    gmail: ["Open Gmail", "เปิด Gmail", "打开 Gmail", "開啟 Gmail", "Gmail を開く", "Gmail 열기", "Abrir Gmail", "Gmail खोलें", "Mở Gmail", "Ouvrir Gmail"],
    resend: ["Resend", "ส่งอีกครั้ง", "重新发送", "重新傳送", "再送信", "다시 보내기", "Reenviar", "फिर भेजें", "Gửi lại", "Renvoyer"],
    change: ["Change email", "เปลี่ยนอีเมล", "更换邮箱", "更換電子郵件", "メールを変更", "이메일 변경", "Cambiar correo", "ईमेल बदलें", "Đổi email", "Changer d'e-mail"],
    done: ["I've confirmed", "ยืนยันแล้ว", "我已确认", "我已確認", "確認しました", "확인했어요", "Ya confirmé", "पुष्टि कर दी", "Tôi đã xác nhận", "J'ai confirmé"],
    sent: ["Sent.", "ส่งแล้ว", "已发送。", "已傳送。", "送信しました。", "보냈습니다.", "Enviado.", "भेज दिया।", "Đã gửi.", "Envoyé."],
    notYet: ["Not confirmed yet.", "ยังไม่ได้ยืนยันอีเมล", "邮箱尚未确认。", "電子郵件尚未確認。", "まだ確認されていません。", "아직 확인되지 않았습니다.", "Aún sin confirmar.", "अभी पुष्टि नहीं हुई।", "Chưa được xác nhận.", "Pas encore confirmé."],
    wrong: ["Wrong details, or email not confirmed.", "ข้อมูลไม่ถูกต้อง หรือยังไม่ได้ยืนยันอีเมล", "信息错误，或邮箱尚未确认。", "資料錯誤，或電子郵件尚未確認。", "入力内容が違うか、メール未確認です。", "정보가 틀렸거나 이메일 미확인입니다.", "Datos erróneos o correo sin confirmar.", "विवरण गलत है, या ईमेल की पुष्टि बाकी है।", "Sai thông tin hoặc email chưa xác nhận.", "Erreur, ou e-mail non confirmé."],
    noMail: ["We couldn't send the email. Try later.", "ส่งอีเมลไม่ได้ในขณะนี้ กรุณาลองใหม่ภายหลัง", "暂时无法发送邮件，请稍后再试。", "暫時無法傳送郵件，請稍後再試。", "メールを送信できません。後でお試しください。", "메일을 보낼 수 없습니다. 나중에 다시 시도하세요.", "No pudimos enviar el correo. Prueba luego.", "ईमेल नहीं भेज सके। बाद में कोशिश करें।", "Chưa gửi được email. Hãy thử lại sau.", "Envoi impossible. Réessayez plus tard."],
    tooMany: ["Too many tries. Wait a few minutes.", "ลองหลายครั้งเกินไป กรุณารอสักครู่", "尝试次数过多，请稍候。", "嘗試次數過多，請稍候。", "試行回数が多すぎます。数分お待ちください。", "시도가 너무 많습니다. 잠시 기다려 주세요.", "Demasiados intentos. Espera unos minutos.", "बहुत अधिक प्रयास। कुछ मिनट रुकें।", "Quá nhiều lần thử. Đợi vài phút.", "Trop d'essais. Patientez quelques minutes."],
    offline: ["No connection. Try again.", "เชื่อมต่อไม่ได้ กรุณาลองใหม่", "无法连接，请重试。", "無法連線，請重試。", "接続できません。もう一度お試しください。", "연결할 수 없습니다. 다시 시도하세요.", "Sin conexión. Inténtalo de nuevo.", "कनेक्शन नहीं। फिर कोशिश करें।", "Không kết nối được. Thử lại.", "Pas de connexion. Réessayez."],
    failed: ["Something went wrong. Try again.", "เกิดข้อผิดพลาด กรุณาลองใหม่", "出错了，请重试。", "發生錯誤，請重試。", "エラーが発生しました。もう一度お試しください。", "문제가 발생했습니다. 다시 시도하세요.", "Algo falló. Inténtalo de nuevo.", "कुछ गड़बड़ हुई। फिर कोशिश करें।", "Đã có lỗi. Thử lại.", "Une erreur est survenue. Réessayez."],
    enterEmail: ["Enter your email first.", "กรุณากรอกอีเมลก่อน", "请先输入邮箱。", "請先輸入電子郵件。", "先にメールを入力してください。", "이메일을 먼저 입력하세요.", "Escribe tu correo primero.", "पहले ईमेल लिखें।", "Nhập email trước.", "Saisissez d'abord votre e-mail."],
    resetSent: ["If the account exists, a link is coming.", "หากมีบัญชีนี้ ระบบจะส่งลิงก์ไปให้", "如果账户存在，链接将发送到邮箱。", "若帳戶存在，連結將寄到信箱。", "アカウントがあればリンクが届きます。", "계정이 있으면 링크가 전송됩니다.", "Si la cuenta existe, llegará un enlace.", "खाता होने पर लिंक पहुँचेगा।", "Nếu có tài khoản, liên kết sẽ được gửi.", "Si le compte existe, un lien arrive."],
    signingIn: ["Signing you in…", "กำลังเข้าสู่ระบบ…", "正在登录…", "正在登入…", "ログインしています…", "로그인 중…", "Entrando…", "साइन इन हो रहा है…", "Đang đăng nhập…", "Connexion…"],
    busy: ["One moment…", "รอสักครู่…", "请稍候…", "請稍候…", "お待ちください…", "잠시만요…", "Un momento…", "एक क्षण…", "Chờ một chút…", "Un instant…"],
    continueAs: ["Continue as {0}", "ดำเนินการต่อในชื่อ {0}", "以 {0} 继续", "以 {0} 繼續", "{0} で続行", "{0}(으)로 계속", "Continuar como {0}", "{0} के रूप में जारी रखें", "Tiếp tục với {0}", "Continuer avec {0}"],
    notYou: ["Use another account", "ใช้บัญชีอื่น", "使用其他账户", "使用其他帳戶", "別のアカウントを使う", "다른 계정 사용", "Usar otra cuenta", "दूसरा खाता इस्तेमाल करें", "Dùng tài khoản khác", "Utiliser un autre compte"],
    signedAs: ["Signed in as {0}", "คุณเข้าสู่ระบบในชื่อ {0}", "当前账户：{0}", "目前帳戶：{0}", "{0} でログイン中", "{0} 계정으로 로그인됨", "Sesión actual: {0}", "{0} से साइन इन हैं", "Đang đăng nhập: {0}", "Connecté : {0}"],
    stay: ["Stay signed in", "ใช้บัญชีเดิมต่อ", "保持当前账户", "保留目前帳戶", "このまま使う", "계속 로그인", "Mantener sesión", "यही खाता रखें", "Giữ tài khoản này", "Rester connecté"],
    expired: ["This link has expired", "ลิงก์นี้หมดอายุแล้ว", "链接已失效", "連結已失效", "リンクの有効期限が切れました", "링크가 만료되었습니다", "El enlace caducó", "लिंक की अवधि खत्म", "Liên kết đã hết hạn", "Ce lien a expiré"],
    youIn: ["You're signed in", "คุณเข้าสู่ระบบแล้ว", "你已登录", "你已登入", "ログイン済みです", "로그인되어 있습니다", "Ya has entrado", "आप साइन इन हैं", "Bạn đã đăng nhập", "Vous êtes connecté"],
    next: ["Continue", "ดำเนินการต่อ", "继续", "繼續", "続行", "계속", "Continuar", "जारी रखें", "Tiếp tục", "Continuer"],
    save: ["Save", "บันทึก", "保存", "儲存", "保存", "저장", "Guardar", "सहेजें", "Lưu", "Enregistrer"],
    otherLink: ["Now open the link in your other inbox.", "เปิดลิงก์ที่ส่งไปยังอีเมลอีกอันด้วย", "请再打开另一个邮箱中的链接。", "請再開啟另一個信箱中的連結。", "もう一方のメールのリンクも開いてください。", "다른 메일함의 링크도 열어 주세요.", "Abre también el enlace del otro correo.", "दूसरे इनबॉक्स का लिंक भी खोलें।", "Mở thêm liên kết ở hộp thư kia.", "Ouvrez aussi l'autre lien reçu."],
    emailChanged: ["Email changed", "เปลี่ยนอีเมลแล้ว", "邮箱已更改", "電子郵件已更改", "メールを変更しました", "이메일이 변경되었습니다", "Correo cambiado", "ईमेल बदल गया", "Đã đổi email", "E-mail modifié"],
    notFinished: ["Sign-in didn't finish. Try again.", "เข้าสู่ระบบไม่สำเร็จ กรุณาลองใหม่", "登录未完成，请重试。", "登入未完成，請重試。", "ログインが完了しませんでした。", "로그인이 완료되지 않았습니다.", "No se completó. Inténtalo de nuevo.", "साइन इन पूरा नहीं हुआ।", "Chưa đăng nhập xong. Thử lại.", "Connexion interrompue. Réessayez."],
    checkoutNext: ["Checkout opens next.", "ขั้นตอนถัดไปคือการชำระเงิน", "接下来进入付款页面。", "接下來進入付款頁面。", "次は支払い画面です。", "다음은 결제 화면입니다.", "Luego se abre el pago.", "आगे भुगतान पेज खुलेगा।", "Tiếp theo là thanh toán.", "Le paiement s'ouvre ensuite."],
    days: ["{0} days", "{0} วัน", "{0} 天", "{0} 天", "{0}日間", "{0}일", "{0} días", "{0} दिन", "{0} ngày", "{0} jours"],
    perMonth: ["/month", "/เดือน", "/月", "/月", "/月", "/월", "/mes", "/महीना", "/tháng", "/mois"],
    openingCheckout: ["Opening checkout…", "กำลังเปิดหน้าชำระเงิน…", "正在打开付款页面…", "正在開啟付款頁面…", "支払い画面を開いています…", "결제 화면을 여는 중…", "Abriendo el pago…", "भुगतान पेज खुल रहा है…", "Đang mở thanh toán…", "Ouverture du paiement…"]
  };
  /* the same rule as app/src/lib/langdetect.js (the test keeps them in step) */
  function matchLang(tag) {
    var t = String(tag == null ? "" : tag).trim().toLowerCase().replace(/_/g, "-");
    if (!t || t === "*") return null;
    if (t === "zh" || t.indexOf("zh-") === 0) return /^zh-(tw|hk|mo)(-|$)|^zh-hant/.test(t) ? "zh-Hant" : "zh-Hans";
    var base = t.split("-")[0];
    return base !== "zh" && index(base) >= 0 ? base : null;
  }
  function index(code) { for (var i = 0; i < LANGS.length; i++) if (LANGS[i][0] === code) return i; return -1; }
  /* what the visitor chose; English if they declined switching; otherwise what the browser asks for */
  function lang(store, languages) {
    store = store || local();
    var prefs = store && get(store, "ptpub.v1.prefs"), asked = store && get(store, "ptpub.v1.app.langprompt");
    if (prefs && index(prefs.lang) >= 0) return prefs.lang;
    if (asked && asked.a === "dismissed") return "en";
    var nav = root.navigator || {}, list = languages || (nav.languages && nav.languages.length ? nav.languages : [nav.language]);
    for (var i = 0; i < list.length; i++) { var m = matchLang(list[i]); if (m) return m; }
    return "en";
  }
  function t(key, code) {
    var i = index(code || lang()), row = COPY[key] || [key], args = arguments;
    return String(row[i < 0 ? 0 : i]).replace(/\{(\d)\}/g, function (all, n) { return args[2 + Number(n)]; });
  }
  function setLang(code) {
    if (index(code) < 0) return;
    var store = local(), prefs = get(store, "ptpub.v1.prefs") || {}; prefs.lang = code; set(store, "ptpub.v1.prefs", prefs); root.location.reload();
  }
  /* which message to show for a refused request (status 0: no connection) */
  function errorKey(status, code, action) {
    if (code === "email_limit") return "noMail";
    if (status === 429) return "tooMany";
    if (status === 400 && action === "login") return "wrong";
    return status === 0 ? "offline" : "failed";
  }
  function inbox(email) { return /@(gmail|googlemail)\.com$/.test(norm(email)) ? "https://mail.google.com/" : ""; }

  /* Google refuses to sign anyone in inside an app's built-in browser (Facebook, Instagram, LINE, Android WebView ...). */
  function embedded(ua) {
    ua = String(ua === undefined ? (root.navigator && root.navigator.userAgent) || "" : ua);
    if (/; wv\)|FBAN|FBAV|FB_IAB|Instagram|\bLine\/|Messenger|MicroMessenger|BytedanceWebview|musical_ly|TikTok/i.test(ua)) return true;
    return /iPhone|iPad|iPod/.test(ua) && !/Safari\//.test(ua);
  }

  function norm(email) { return String(email || "").trim().toLowerCase(); }
  function local() { try { return root.localStorage || null; } catch (e) { return null; } }
  function get(store, key) { try { return JSON.parse(store.getItem(key) || "null"); } catch (e) { return null; } }
  function set(store, key, value) { try { store.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; } }
  function del(store, key) { try { store.removeItem(key); } catch (e) {} }
  function opts(o) {
    o = o || {};
    return { store: o.store || local(), now: o.now || Date.now(), fetch: o.fetch || function (u, i) { return root.fetch(u, i); } };
  }

  /* A path on this site, outside the demo and the sign-in pages; anything else becomes "/". */
  function safeNext(next, origin) {
    var s = String(next == null ? "" : next);
    if (s.charAt(0) !== "/" || s.charAt(1) === "/" || /[\u0000-\u001f\\]/.test(s)) return "/";
    try {
      var base = new URL(origin || "https://site.invalid"), u = new URL(s, base);
      if (u.origin !== base.origin || /^\/(?:login|auth-callback)(?:\.html)?$/.test(u.pathname)) return "/";
      var query = u.search;
      if (u.searchParams.has("demo")) { u.searchParams.delete("demo"); query = u.searchParams.toString(); query = query ? "?" + query : ""; }
      // parsing collapses dot segments ("/.//host" becomes "//host", another site): check what actually comes out
      var out = u.pathname + query + (/^#demo/.test(u.hash) ? "" : u.hash);
      return out.charAt(1) === "/" ? "/" : out;
    } catch (e) { return "/"; }
  }

  /* Someone whose address was just confirmed goes to their profile. The exception is a plan being bought, which carries
     on to checkout. A "free" choice has nothing left to do, so it is dropped rather than pulling them back to Plans. */
  function confirmed(next, store, tab) {
    var to = safeNext(next);
    if (/[?&]plan=(?:paid|premium)(?:&|$)/.test(to)) return to;
    store = store || local();
    var plan = get(store, PLAN_KEY); if (plan && plan.plan === "free") del(store, PLAN_KEY);
    try { (tab || root.sessionStorage).setItem(LANDED_KEY, "1"); } catch (e) {}
    return PROFILE;
  }

  function forget(store) { del(store || local(), KEY); }
  function pending(store, now) {
    store = store || local(); now = now || Date.now();
    var r = get(store, KEY);
    if (r && typeof r.email === "string" && typeof r.at === "number" && now - r.at <= TTL_MS) return { email: r.email, next: safeNext(r.next), at: r.at };
    del(store, KEY); return null;
  }
  /* Call when an account e-mail has been asked for. `next` left out keeps the earlier return address of the same account. */
  function remember(email, next, store, now) {
    store = store || local(); now = now || Date.now();
    var e = norm(email); if (!e) return;
    var was = pending(store, now);
    var back = next !== undefined ? safeNext(next) : was && was.email === e ? was.next : "/";
    set(store, KEY, { email: e, next: back, at: now });
  }

  function session(store) { var s = get(store || local(), SESSION_KEY); return s && s.access_token ? s : null; }
  function enter(s, store) { store = store || local(); if (!set(store, SESSION_KEY, s)) return false; forget(store); return true; }

  function subject(token) {
    try { return JSON.parse(root.atob ? root.atob(b64(token)) : atob(b64(token))).sub || null; } catch (e) { return null; }
  }
  function b64(token) { var p = String(token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); while (p.length % 4) p += "="; return p; }
  /* The session carried by an e-mail link (the part after #). */
  function fromLink(params, now) {
    var access = params.get("access_token"), refresh = params.get("refresh_token");
    if (!access || !refresh) return null;
    var at = Number(params.get("expires_at")) || Math.floor(now / 1000) + (Number(params.get("expires_in")) || 3600);
    return { user_id: subject(access), access_token: access, refresh_token: refresh, expires_at: at };
  }

  /* The account a token belongs to, as the server verifies it. This also creates the account's profile. */
  async function whose(token, fetch) {
    try {
      var r = await fetch("/api/auth/me", { headers: { Authorization: "Bearer " + token } });
      if (!r.ok) return "";
      return norm((await r.json()).email);
    } catch (e) { return ""; }
  }
  function decide(s, rec, o) {
    var current = session(o.store), mine = !!rec && rec.email === s.email, next = mine ? rec.next : "/";
    if ((current && norm(current.email) === s.email) || (mine && !current)) {
      if (enter(s, o.store)) return { step: "enter", email: s.email, next: next };
      return { step: "manual", email: s.email };
    }
    return { step: "ask", email: s.email, session: s, next: next, other: current ? current.email || "another account" : null };
  }

  /* An opened sign-up link. -> {step:"enter", next} | {step:"ask", email, session, next, other} | {step:"manual", email} */
  async function finish(params, o) {
    var tab = o && o.tab; o = opts(o);
    var rec = pending(o.store, o.now), manual = { step: "manual", email: rec ? rec.email : "" };
    var s = fromLink(params, o.now); if (!s) return manual;
    s.email = await whose(s.access_token, o.fetch); if (!s.email) return manual;
    var r = decide(s, rec, o);
    if (r.next !== undefined) r.next = confirmed(r.next, o.store, tab);
    return r;
  }
  /* A new password was just saved with the reset link's token: sign in with it, under the same rule. */
  async function afterReset(token, password, o) {
    o = opts(o);
    var rec = pending(o.store, o.now), email = await whose(token, o.fetch);
    if (!email) return { step: "manual", email: rec ? rec.email : "" };
    try {
      var r = await o.fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: email, password: password }) });
      var j = r.ok ? await r.json() : null;
      if (j && j.session) { j.session.email = email; return decide(j.session, rec, o); }
    } catch (e) {}
    return { step: "manual", email: email };
  }

  /* Someone already signed in here: true when that session still works, renewing it if the access token has expired.
     Only a refusal clears it; an outage leaves it for next time. */
  async function restore(o) {
    o = opts(o);
    var s = session(o.store); if (!s) return false;
    try {
      if ((await o.fetch("/api/auth/me", { headers: { Authorization: "Bearer " + s.access_token } })).ok) return true;
      var r = await o.fetch("/api/auth/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refresh_token: s.refresh_token }) });
      if (r.status === 401) { del(o.store, SESSION_KEY); return false; }
      var j = r.ok ? await r.json() : null;
      return !!(j && j.session && set(o.store, SESSION_KEY, j.session));
    } catch (e) { return false; }
  }

  /* ---- Google (PKCE): the code Google sends back is useless without the secret kept in the browser that asked ---- */
  function b64url(bytes) { var s = ""; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return (root.btoa || btoa)(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
  async function startSSO(provider, next, env) {
    env = env || {};
    var crypto = env.crypto || root.crypto, encoder = env.encoder || new root.TextEncoder();
    var secret = b64url(crypto.getRandomValues(new Uint8Array(32)));
    var challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(secret))));
    set(env.store || local(), SSO_KEY, { v: secret, next: safeNext(next), at: env.now || Date.now() });
    (env.go || function (u) { root.location.assign(u); })("/api/auth/oauth?provider=" + encodeURIComponent(provider) + "&challenge=" + challenge);
  }
  function startedSSO(store, now) { var r = get(store || local(), SSO_KEY); return r && typeof r.v === "string" && (now || Date.now()) - r.at <= SSO_TTL_MS ? r : null; }
  async function finishSSO(code, o) {
    var tab = o && o.tab; o = opts(o);
    var rec = startedSSO(o.store, o.now), manual = { step: "manual", email: "" };
    del(o.store, SSO_KEY);
    if (!rec || !code) return manual;
    try {
      var r = await o.fetch("/api/auth/exchange", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: code, verifier: rec.v }) });
      var j = r.ok ? await r.json() : null;
      if (!j || !j.session || !enter(j.session, o.store)) return manual;
      if (j.new_account) try { (tab || root.sessionStorage).setItem(NEW_KEY, "google"); } catch (e) {}
      return { step: "enter", email: j.session.email, next: safeNext(rec.next) };
    } catch (e) { return manual; }
  }

  /* While a confirmation e-mail is outstanding: call `tryOnce` (resolving true once signed in) when the visitor comes
     back to this page, and a few times on its own for a link opened on another device. Returns stop(). */
  function waitFor(tryOnce, env) {
    env = env || { window: root, document: root.document, now: Date.now, setTimeout: function (f, ms) { return root.setTimeout(f, ms); }, clearTimeout: function (id) { root.clearTimeout(id); } };
    var tries = 0, last = -Infinity, busy = false, done = false, timers = [];
    async function attempt() {
      if (done || busy || tries >= MAX_TRIES || env.document.visibilityState !== "visible" || env.now() - last < GAP_MS) return;
      busy = true; tries++; last = env.now();
      var ok = false; try { ok = await tryOnce(); } catch (e) {}
      busy = false;
      if (ok || tries >= MAX_TRIES) stop();
    }
    function stop() {
      done = true;
      env.window.removeEventListener("focus", attempt); env.window.removeEventListener("pageshow", attempt);
      env.document.removeEventListener("visibilitychange", attempt);
      timers.forEach(function (t) { env.clearTimeout(t); });
    }
    env.window.addEventListener("focus", attempt); env.window.addEventListener("pageshow", attempt);
    env.document.addEventListener("visibilitychange", attempt);
    TIMES.forEach(function (ms) { timers.push(env.setTimeout(attempt, ms)); });
    return stop;
  }

  root.PT_SIGNIN = { PROFILE: PROFILE, LANDED_KEY: LANDED_KEY, confirmed: confirmed, SSO_KEY: SSO_KEY, NEW_KEY: NEW_KEY, LANGS: LANGS, COPY: COPY, matchLang: matchLang, lang: lang, t: t, setLang: setLang, errorKey: errorKey, inbox: inbox,
    embedded: embedded, startSSO: startSSO, startedSSO: startedSSO, finishSSO: finishSSO, KEY: KEY, SESSION_KEY: SESSION_KEY, TTL_MS: TTL_MS, MAX_TRIES: MAX_TRIES, safeNext: safeNext, remember: remember, pending: pending,
    forget: forget, session: session, enter: enter, finish: finish, afterReset: afterReset, restore: restore, waitFor: waitFor };
})(typeof window !== "undefined" ? window : this);
