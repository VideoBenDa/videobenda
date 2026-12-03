import { useEffect, useState, type FormEvent } from "react";
import { api } from "./lib/store";
import { Dialog, Icon, PasswordInput } from "./ui";
import LimitEditor, { LIMIT_FIELDS, FEATURE_FIELDS } from "./LimitEditor";

type User = {
  id: string; name: string; role: string; banned: boolean; chats: number; msgs: number; req30: number; up30: number; img30: number; doc30: number; web30: number; storage: number;
  limits?: Record<string, number>; features?: Record<string, boolean>; allowed_ext?: string[]; blocked_ext?: string[];
};
type Overview = { users: User[]; defaults: Record<string, unknown>; audit: { t: string; actor: string; action: string; detail?: string }[] };
type UserAction = "password" | "limits" | "ban" | "delete" | "reset";

const makeLimits = (source: Record<string, any> = {}, inherited = false) => Object.fromEntries(LIMIT_FIELDS.map(field => { const value = Object.prototype.hasOwnProperty.call(source, field.key) ? source[field.key] : inherited ? null : 0; return [field.key, field.key === "max_file_mb" && value === -1 ? 4 : value]; }));
const makeFeatures = (source: Record<string, any> = {}, inherited = false) => Object.fromEntries(FEATURE_FIELDS.map(field => [field.key, Object.prototype.hasOwnProperty.call(source, field.key) ? source[field.key] : inherited ? null : true]));
const format = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });
const size = (bytes: number) => `${format.format(bytes / 1048576)} MB`;
const auditLabels: Record<string, string> = {
  passwort: "Passwort geändert", anlegen: "Konto angelegt", sperre: "Kontosperre geändert", loeschen: "Konto gelöscht",
  limits: "Individuelle Limits geändert", standard_limits: "Standardlimits geändert", verbrauch_reset: "Verbrauch zurückgesetzt",
};

export default function Admin() {
    const [overview, setOverview] = useState<Overview>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [defaults, setDefaults] = useState<Record<string, number | null>>({});
  const [defaultFeatures, setDefaultFeatures] = useState<Record<string, boolean | null>>({});
  const [defaultAllowedExt, setDefaultAllowedExt] = useState<string[]>([]);
  const [defaultError, setDefaultError] = useState("");
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<{ user: User; action: UserAction }>();
  const [selectedPassword, setSelectedPassword] = useState("");
  const [selectedLimits, setSelectedLimits] = useState<Record<string, number | null>>({});
  const [selectedFeatures, setSelectedFeatures] = useState<Record<string, boolean | null>>({});
  const [selectedAllowedExt, setSelectedAllowedExt] = useState<string[]>([]);
  const [dialogError, setDialogError] = useState("");

  const load = async (resetDefaults = false) => {
    const result: Overview = await api("a_overview");
    setOverview(result);
    if (resetDefaults) { setDefaults(makeLimits((result.defaults?.limits as Record<string, any> | undefined) ?? {})); setDefaultFeatures(makeFeatures((result.defaults?.features as Record<string, any> | undefined) ?? {})); setDefaultAllowedExt((result.defaults?.allowed_ext as string[] | undefined) ?? []); }
  };
  const reload = async () => {
    setError("");
    setLoading(true);
    try { await load(!overview); }
    catch (problem) { setError(problem.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { reload(); }, []);

  const run = async (action: string, body: object, success: string, report = setError) => {
    if (busy) return false;
    setNotice("");
    report("");
    setBusy(true);
    try {
      await api(action, body);
      setNotice(success);
      try { await load(action === "a_defaults"); }
      catch { setError("Die Änderung wurde gespeichert, aber die Übersicht konnte nicht aktualisiert werden."); }
      return true;
    } catch (problem) { report(problem.message); return false; }
    finally { setBusy(false); }
  };

  const createUser = async (event: FormEvent) => {
    event.preventDefault();
    const newName = name.trim();
    if (!newName) return;
    if (await run("a_create", { name: newName, pw: password }, `Das Konto für „${newName}“ wurde angelegt.`)) { setName(""); setPassword(""); }
  };

  const openAction = (user: User, action: UserAction, menu?: HTMLDetailsElement | null) => {
    if (menu) menu.open = false;
    setDialogError("");
    setSelectedPassword("");
    setSelectedLimits(makeLimits(user.limits ?? {}, true));
    setSelectedFeatures(makeFeatures(user.features ?? {}, true));
    setSelectedAllowedExt(user.allowed_ext ?? (overview?.defaults?.allowed_ext as string[] | undefined) ?? []);
    setSelected({ user, action });
  };
  const closeAction = () => { if (!busy) setSelected(undefined); };
  const submitAction = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || busy) return;
    const { user, action } = selected;
    const base = { id: user.id };
    let result = false;
    if (action === "password") result = await run("a_pw", { ...base, pw: selectedPassword }, `Das Passwort für „${user.name}“ wurde geändert.`, setDialogError);
    if (action === "ban") result = await run("a_ban", base, `Das Konto „${user.name}“ wurde ${user.banned ? "entsperrt" : "gesperrt"}.`, setDialogError);
    if (action === "delete") result = await run("a_delete", base, `Das Konto „${user.name}“ wurde gelöscht.`, setDialogError);
    if (action === "reset") result = await run("a_reset", base, `Der Verbrauch für „${user.name}“ wurde zurückgesetzt.`, setDialogError);
    if (action === "limits") {
      const limits = Object.fromEntries(Object.entries(selectedLimits).filter(([, value]) => value !== null));
      const features = Object.fromEntries(Object.entries(selectedFeatures).filter(([, value]) => value !== null));
      result = await run("a_limits", { ...base, limits, features, allowed_ext: selectedAllowedExt, blocked_ext: user.blocked_ext }, `Die Einstellungen für „${user.name}“ wurden gespeichert.`, setDialogError);
    }
    if (result) setSelected(undefined);
  };

  const saveDefaults = async (event: FormEvent) => {
    event.preventDefault();
    const limits = Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, value ?? 0]));
    await run("a_defaults", { defaults: { ...overview?.defaults, limits, features: defaultFeatures, allowed_ext: defaultAllowedExt } }, "Die Standardlimits wurden gespeichert.", setDefaultError);
  };

  const users = overview?.users ?? [];
  const search = filter.trim().toLocaleLowerCase("de-DE");
  const matches = users.filter(user => user.name.toLocaleLowerCase("de-DE").includes(search));
  const totals = users.reduce((sum, user) => ({ chats: sum.chats + user.chats, messages: sum.messages + user.msgs, requests: sum.requests + user.req30, storage: sum.storage + user.storage }), { chats: 0, messages: 0, requests: 0, storage: 0 });
  const dialogCopy = selected ? {
    password: { title: "Passwort setzen", body: `Lege ein neues Passwort für „${selected.user.name}“ fest. Es muss mindestens 8 Zeichen lang sein.`, cta: "Passwort speichern" },
    limits: { title: "Nutzung für dieses Konto einstellen", body: `Lege fest, was „${selected.user.name}“ nutzen darf. Du kannst Standardwerte übernehmen oder eigene Grenzen setzen.`, cta: "Einstellungen speichern" },
    ban: { title: selected.user.banned ? "Konto entsperren?" : "Konto sperren?", body: selected.user.banned ? `„${selected.user.name}“ kann sich danach wieder anmelden.` : `„${selected.user.name}“ kann sich danach nicht mehr anmelden. Chats und Dateien bleiben erhalten.`, cta: selected.user.banned ? "Entsperren" : "Sperren" },
    delete: { title: "Konto dauerhaft löschen?", body: `„${selected.user.name}“ wird mit allen Chats und Dateien gelöscht. Das lässt sich nicht rückgängig machen.`, cta: "Konto löschen" },
    reset: { title: "Verbrauch zurücksetzen?", body: `Für „${selected.user.name}“ werden die Nutzungszähler zurückgesetzt. Chats und Dateien bleiben erhalten.`, cta: "Verbrauch zurücksetzen" },
  }[selected.action] : undefined;

  return <main className="admin-main" id="admin-main" tabIndex={-1}>
    <header className="admin-heading"><div><p className="eyebrow"><Icon name="grid" size={16} /> Arbeitsbereich</p><h1>Verwaltung</h1><p className="muted">Verwalte Konten, Nutzungslimits und Änderungen an diesem Arbeitsbereich.</p></div></header>
    <div className="admin-feedback" aria-live="polite">{notice && <p className="notice success">{notice}</p>}</div>
    {error && <div className="notice error action-notice" role="alert"><span>{error}</span><button type="button" className="compact" onClick={reload} disabled={loading || busy}>Übersicht neu laden</button></div>}
    {loading && !overview && <p className="notice" role="status">Verwaltung wird geladen …</p>}
    {overview && <>
      <dl className="admin-stats">
        <div><dt>Benutzerkonten</dt><dd>{format.format(users.length)}</dd></div>
        <div><dt>Chats</dt><dd>{format.format(totals.chats)}</dd></div>
        <div><dt>Nachrichten</dt><dd>{format.format(totals.messages)}</dd></div>
        <div><dt>Anfragen <small>(30 Tage)</small></dt><dd>{format.format(totals.requests)}</dd></div>
        <div><dt>Dateispeicher</dt><dd>{size(totals.storage)}</dd></div>
      </dl>
      <section className="admin-card" aria-labelledby="users-title">
        <div className="admin-card-head"><div><h2 id="users-title">Benutzerkonten</h2><p className="muted">Zugänge und individuelle Limits verwalten.</p></div><div className="field"><label htmlFor="user-search">Nach Namen filtern</label><input type="search" id="user-search" placeholder="Benutzername" value={filter} onChange={event => setFilter(event.target.value)} /></div></div>
        {matches.length ? <ul className="user-list">{matches.map(user => <li key={user.id}>
          <div className="user-name"><strong>{user.name}</strong><span className={`badge${user.banned ? " blocked" : ""}`}>{user.banned ? "Gesperrt" : user.role === "master" ? "Verwaltung" : "Aktiv"}</span></div>
          <dl className="user-activity"><div><dt>Chats</dt><dd>{user.chats}</dd></div><div><dt>KI-Anfragen (30 Tage)</dt><dd>{user.req30}</dd></div><div><dt>Bilder (30 Tage)</dt><dd>{user.img30 ?? 0}</dd></div><div><dt>Dateien (30 Tage)</dt><dd>{user.doc30 ?? 0}</dd></div><div><dt>Websuchen (30 Tage)</dt><dd>{user.web30 ?? 0}</dd></div><div><dt>Uploads (30 Tage)</dt><dd>{user.up30}</dd></div><div><dt>Speicher</dt><dd>{size(user.storage)}</dd></div></dl>
          <details className="user-menu"><summary className="button compact">Aktionen<span className="sr-only"> für {user.name}</span> <Icon name="chevron" size={15} /></summary><div className="menu-items">
            <button type="button" onClick={event => openAction(user, "password", event.currentTarget.closest("details"))} disabled={busy}>Passwort setzen</button>
            <button type="button" onClick={event => openAction(user, "limits", event.currentTarget.closest("details"))} disabled={busy}>Limits bearbeiten</button>
            <button type="button" onClick={event => openAction(user, "reset", event.currentTarget.closest("details"))} disabled={busy}>Verbrauch zurücksetzen</button>
            {user.role !== "master" && <><button type="button" onClick={event => openAction(user, "ban", event.currentTarget.closest("details"))} disabled={busy}>{user.banned ? "Konto entsperren" : "Konto sperren"}</button><button type="button" className="danger-text" onClick={event => openAction(user, "delete", event.currentTarget.closest("details"))} disabled={busy}>Konto löschen</button></>}
          </div></details>
        </li>)}</ul> : <p className="list-empty">{search ? "Keine Konten gefunden. Ändere den Suchbegriff." : "Es gibt noch keine Benutzerkonten."}</p>}
      </section>
      <section className="admin-card" aria-labelledby="create-title">
        <div className="admin-card-head"><div><h2 id="create-title">Konto anlegen</h2><p className="muted">Erstelle einen Zugang für eine weitere Person.</p></div></div>
        <form className="create-user" onSubmit={createUser}>
          <div className="field"><label htmlFor="create-name">Benutzername</label><input id="create-name" maxLength={32} autoComplete="off" required value={name} onChange={event => setName(event.target.value)} /></div>
          <div className="field"><label htmlFor="create-password">Passwort <small>(mindestens 8 Zeichen)</small></label><PasswordInput id="create-password" minLength={8} value={password} onChange={setPassword} /></div>
          <button className="primary" disabled={busy || !name.trim()}>Konto erstellen</button>
        </form>
      </section>
      <details className="admin-card advanced-card"><summary><span><strong>Standardlimits</strong><small>Vorgaben für alle Konten ohne individuelle Werte</small></span><Icon name="chevron" size={20} /></summary>
        <form className="form-stack" onSubmit={saveDefaults}>
          <LimitEditor limits={defaults} features={defaultFeatures} defaults={defaults as Record<string, number>} onLimitsChange={setDefaults} onFeaturesChange={setDefaultFeatures} />
          <section className="limit-group"><h3>Erlaubte Dateitypen</h3><div className="feature-grid">{((overview?.defaults?.allowed_ext as string[] | undefined) ?? []).map(ext => <label className="feature-toggle" key={ext}><span>.{ext.toUpperCase()}</span><input type="checkbox" checked={defaultAllowedExt.includes(ext)} onChange={event => setDefaultAllowedExt(current => event.target.checked ? [...current, ext] : current.filter(item => item !== ext))} /></label>)}</div></section>
          {defaultError && <p className="notice error" role="alert">{defaultError}</p>}
          <div><button className="primary" disabled={busy}>Standardlimits speichern</button></div>
        </form>
      </details>
      <details className="admin-card advanced-card"><summary><span><strong>Aktivitätsprotokoll</strong><small>Die letzten 30 Änderungen in der Verwaltung</small></span><Icon name="chevron" size={20} /></summary>
        {overview.audit.length ? <ol className="audit-list">{overview.audit.slice(0, 30).map((item, index) => <li key={`${item.t}-${index}`}><div><strong>{auditLabels[item.action] ?? item.action}</strong>{item.detail && <span>{item.detail}</span>}</div><div><span>{item.actor}</span><time>{new Date(item.t).toLocaleString("de-DE")}</time></div></li>)}</ol> : <p className="list-empty">Es wurden noch keine Änderungen protokolliert.</p>}
      </details>
    </>}
    {selected && dialogCopy && <Dialog title={dialogCopy.title} onClose={closeAction}>
      <form className="form-stack" onSubmit={submitAction}>
        <p>{dialogCopy.body}</p>
        {selected.action === "password" && <div className="field"><label htmlFor="account-new-password">Neues Passwort</label><PasswordInput id="account-new-password" minLength={8} value={selectedPassword} onChange={setSelectedPassword} /></div>}
        {selected.action === "limits" && <>
          <LimitEditor limits={selectedLimits} features={selectedFeatures} inherited defaults={(overview?.defaults?.limits as Record<string, number> | undefined) ?? {}} onLimitsChange={setSelectedLimits} onFeaturesChange={setSelectedFeatures} />
          <section className="limit-group"><h3>Erlaubte Dateitypen</h3><div className="feature-grid">{((overview?.defaults?.allowed_ext as string[] | undefined) ?? []).map(ext => <label className="feature-toggle" key={ext}><span>.{ext.toUpperCase()}</span><input type="checkbox" checked={selectedAllowedExt.includes(ext)} onChange={event => setSelectedAllowedExt(current => event.target.checked ? [...current, ext] : current.filter(item => item !== ext))} /></label>)}</div></section>
        </>}
        {dialogError && <p className="notice error" role="alert">{dialogError}</p>}
        <div className="dialog-actions"><button type="button" disabled={busy} onClick={closeAction}>Abbrechen</button><button className={selected.action === "delete" ? "danger" : "primary"} disabled={busy}>{busy ? "Wird gespeichert …" : dialogCopy.cta}</button></div>
      </form>
    </Dialog>}
  </main>;
}
