import { useState } from "react";
import { api } from "./lib/store";
import { Dialog } from "./ui";

export default function ChangePassword({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (pw.length < 8) { setError("Mindestens 8 Zeichen."); return; }
    if (pw !== pw2) { setError("Die Passwörter stimmen nicht überein."); return; }
    setBusy(true);
    try {
      await api("setpw", { pw });
      setDone(true);
      setPw("");
      setPw2("");
    } catch (err: any) {
      setError(err?.message || "Passwort konnte nicht geändert werden.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={compact ? "compact" : "button"}
        onClick={() => { setOpen(true); setDone(false); setError(""); }}
      >
        Passwort ändern
      </button>
      {open && (
        <Dialog title="Passwort ändern" onClose={() => setOpen(false)}>
          {done ? (
            <p className="notice" role="status">Dein Passwort wurde geändert.</p>
          ) : (
            <form className="form-stack" onSubmit={submit}>
              <div className="field">
                <label htmlFor="new-password">Neues Passwort</label>
                <input id="new-password" type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" />
              </div>
              <div className="field">
                <label htmlFor="new-password-2">Passwort wiederholen</label>
                <input id="new-password-2" type="password" value={pw2} onChange={e => setPw2(e.target.value)} autoComplete="new-password" />
              </div>
              {error && <p className="notice error" role="alert">{error}</p>}
              <div className="dialog-actions">
                <button type="button" onClick={() => setOpen(false)}>Abbrechen</button>
                <button className="primary" type="submit" disabled={busy}>{busy ? "Wird gespeichert …" : "Speichern"}</button>
              </div>
            </form>
          )}
        </Dialog>
      )}
    </>
  );
}
