import { lazy, Suspense, useEffect, useState, type FormEvent } from "react";
import { api, flush, init, login, logout } from "./lib/store";
import { Dialog, Icon, PasswordInput } from "./ui";

const Chat = lazy(() => import("./Chat"));
const Admin = lazy(() => import("./Admin"));

type Account = { name: string; role: string; weak: boolean };

function ThemeButton({ theme, toggle }: { theme: string; toggle: () => void }) {
  const label = theme === "dark" ? "Helles Design aktivieren" : "Dunkles Design aktivieren";
  return <button type="button" className="icon-button" onClick={toggle} aria-label={label} title={label}><Icon name={theme === "dark" ? "sun" : "moon"} /></button>;
}

function LoginArt() {
  return <svg className="login-art" viewBox="0 0 500 240" fill="none" aria-hidden="true">
    <defs><pattern id="art-grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0v24" stroke="currentColor" opacity=".18" /></pattern></defs>
    <path d="M0 0h500v240H0z" fill="url(#art-grid)" />
    <circle cx="302" cy="111" r="96" stroke="currentColor" opacity=".38" />
    <circle cx="302" cy="111" r="71" stroke="currentColor" opacity=".25" />
    <path d="M44 76h219a19 19 0 0 1 19 19v45a19 19 0 0 1-19 19H98l-33 25v-25H44a19 19 0 0 1-19-19V95a19 19 0 0 1 19-19Z" fill="#215046" stroke="currentColor" strokeWidth="1.3" />
    <path d="M58 108h123m-123 20h90" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <path d="M275 47h158a18 18 0 0 1 18 18v43a18 18 0 0 1-18 18h-14v22l-29-22H275a18 18 0 0 1-18-18V65a18 18 0 0 1 18-18Z" fill="#d9efad" />
    <path d="m294 64 5 15 15 5-15 5-5 15-5-15-15-5 15-5 5-15Z" fill="#214d3d" />
    <path d="M326 78h96m-96 16h67" stroke="#214d3d" strokeWidth="2" strokeLinecap="round" />
    <path d="M392 187v22m-11-11h22M113 28v12m-6-6h12M462 29v12m-6-6h12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>;
}
export default function App() {
    const [theme, setTheme] = useState(() => localStorage.getItem("vb_theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  const [account, setAccount] = useState<Account | null>(null);
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState<"chat" | "admin">("chat");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [pageError, setPageError] = useState("");
  const [accountNotice, setAccountNotice] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("vb_theme", theme);
  }, [theme]);

  useEffect(() => {
    init().then(setAccount).catch(() => setLoginError("Die Verbindung ist fehlgeschlagen. Melde dich erneut an, um es noch einmal zu versuchen.")).finally(() => setReady(true));
  }, []);

  const toggleTheme = () => setTheme(current => current === "dark" ? "light" : "dark");
  const submitLogin = async (event: FormEvent) => {
    event.preventDefault();
    if (signingIn) return;
    if (!name.trim()) { setLoginError("Gib deinen Benutzernamen ein."); return; }
    setLoginError("");
    setSigningIn(true);
    try {
      const user = await login(name.trim(), password);
      if (!user) throw new Error("Die Anmeldung konnte nicht abgeschlossen werden. Bitte versuche es erneut.");
      setAccount(user);
      setPassword("");
    } catch (error) { setLoginError(error.message); }
    finally { setSigningIn(false); }
  };

  const openPassword = () => {
    setNewPassword("");
    setPasswordError("");
    setAccountNotice("");
    setChangingPassword(true);
  };
  const closePassword = () => { if (!savingPassword) setChangingPassword(false); };
  const submitPassword = async (event: FormEvent) => {
    event.preventDefault();
    if (savingPassword) return;
    setSavingPassword(true);
    setPasswordError("");
    try {
      await api("setpw", { pw: newPassword });
      setAccount({ ...account, weak: false });
      setChangingPassword(false);
      setNewPassword("");
      setAccountNotice("Dein Passwort wurde geändert.");
    } catch (error) { setPasswordError(error.message); }
    finally { setSavingPassword(false); }
  };

  const signOut = async () => {
    setPageError("");
    setSigningOut(true);
    try { await flush(); logout(); }
    catch (error) { setPageError(`Deine Änderungen konnten nicht gespeichert werden. ${error.message} Versuche es erneut.`); }
    finally { setSigningOut(false); }
  };

  if (!account) return <main className="login-page">
    <section className="login-intro" aria-label="Über VideoBenDa">
      <div className="brand"><img src="/icon.svg" alt="" width="38" height="38" /><span>VideoBenDa</span></div>
      <div className="login-story">
        <p className="eyebrow"><Icon name="sparkle" size={16} /> Dein KI-Arbeitsplatz</p>
        <h1>Von der ersten Frage<br /> zur nächsten <em>Idee.</em></h1>
        <p>Entwirf Texte, besprich Code oder stelle Fragen zu deinen Dateien. Alles an einem Ort.</p>
        <LoginArt />
      </div>
      <p className="login-foot"><span className="status-dot" /> Die KI wird direkt im Browser ausgeführt.</p>
    </section>
    <section className="login-form-area" aria-labelledby="login-title">
      <div className="login-theme"><ThemeButton theme={theme} toggle={toggleTheme} /></div>
      <div className="login-card">
        <p className="eyebrow">Dein Arbeitsbereich</p>
        <h2 id="login-title">Willkommen zurück.</h2>
        <p className="muted">Melde dich an, um mit deinen Chats weiterzumachen.</p>
        {!ready ? <p className="notice" role="status">Anmeldung wird geprüft …</p> : <form className="form-stack" onSubmit={submitLogin}>
          <div className="field"><label htmlFor="login-name">Benutzername</label><input id="login-name" autoComplete="username" autoCapitalize="none" spellCheck={false} required value={name} onChange={event => setName(event.target.value)} /></div>
          <div className="field"><label htmlFor="login-password">Passwort</label><PasswordInput id="login-password" value={password} onChange={setPassword} autoComplete="current-password" /></div>
          {loginError && <p className="notice error" role="alert">{loginError}</p>}
          <button className="primary login-submit" disabled={signingIn}>{signingIn ? "Anmeldung läuft …" : "Anmelden"}<Icon name="arrow" size={18} /></button>
        </form>}
        <p className="login-help">Kein Konto oder Passwort vergessen? Wende dich an die Person, die deinen Zugang verwaltet.</p>
      </div>
    </section>
  </main>;

  return <div className="app-shell">
    <a className="skip-link" href={page === "chat" ? "#chat-main" : "#admin-main"}>Zum Inhalt springen</a>
    <header className="topbar">
      <div className="brand"><img src="/icon.svg" alt="" width="34" height="34" /><span>VideoBenDa</span></div>
      <nav className="top-nav" aria-label="Arbeitsbereich">
        <button type="button" aria-current={page === "chat" ? "page" : undefined} onClick={() => setPage("chat")}><Icon name="chat" size={17} /> Chat</button>
        {account.role === "master" && <button type="button" aria-current={page === "admin" ? "page" : undefined} onClick={() => setPage("admin")}><Icon name="grid" size={17} /> Verwaltung</button>}
      </nav>
      <div className="account-actions">
        <button type="button" className="account-button" onClick={openPassword} aria-label="Passwort ändern" title="Passwort ändern"><Icon name="lock" size={18} /><span>Passwort ändern</span></button>
        <ThemeButton theme={theme} toggle={toggleTheme} />
        <button type="button" className="account-button" onClick={signOut} disabled={chatBusy || signingOut} aria-label="Abmelden" title={chatBusy ? "Während der Antwort kannst du dich nicht abmelden" : "Abmelden"}><Icon name="logout" size={18} /><span>{signingOut ? "Abmeldung …" : "Abmelden"}</span></button>
      </div>
    </header>
    {account.weak && <div className="shell-notice notice warning"><span>Dein Konto verwendet ein Standardpasswort. Bitte ändere es.</span><button type="button" className="text-button" onClick={openPassword}>Passwort ändern</button></div>}
    {pageError && <div className="shell-notice notice error" role="alert">{pageError}</div>}
    {accountNotice && <div className="shell-notice notice success" role="status"><span>{accountNotice}</span><button type="button" className="icon-button" aria-label="Meldung schließen" onClick={() => setAccountNotice("")}><Icon name="close" size={16} /></button></div>}
    <div className="shell-page" hidden={page !== "chat"}>
      <Suspense fallback={<p className="page-loading" role="status">Chat wird geladen …</p>}><Chat me={account} onBusyChange={setChatBusy} /></Suspense>
    </div>
    {page === "admin" && <div className="shell-page admin-page"><Suspense fallback={<p className="page-loading" role="status">Verwaltung wird geladen …</p>}><Admin /></Suspense></div>}
    {changingPassword && <Dialog title="Passwort ändern" onClose={closePassword}>
      <form className="form-stack" onSubmit={submitPassword}>
        <p className="muted">Wähle ein neues Passwort mit mindestens 8 Zeichen.</p>
        <div className="field"><label htmlFor="new-password">Neues Passwort</label><PasswordInput id="new-password" minLength={8} value={newPassword} onChange={setNewPassword} /></div>
        {passwordError && <p className="notice error" role="alert">{passwordError}</p>}
        <div className="dialog-actions"><button type="button" disabled={savingPassword} onClick={closePassword}>Abbrechen</button><button className="primary" disabled={savingPassword}>{savingPassword ? "Wird gespeichert …" : "Passwort speichern"}</button></div>
      </form>
    </Dialog>}
  </div>;
}
