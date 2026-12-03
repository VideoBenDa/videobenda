import { useEffect, useId, useRef, useState, type ReactNode } from "react";

const icons = {
  plus: "M12 5v14M5 12h14",
  chat: "M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.5-3A7.5 7.5 0 1 1 20 11.5Z",
  panel: "M4 5h16v14H4zM9 5v14",
  arrow: "M5 12h14m-6-6 6 6-6 6",
  send: "M12 19V5m-6 6 6-6 6 6",
  paperclip: "m9 13 5-5a2 2 0 0 1 3 3l-7 7a4 4 0 0 1-6-6l8-8a5 5 0 0 1 7 7l-8 8",
  image: "M4 5h16v14H4zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm11.5 6-5-5-7 8",
  mic: "M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM6 10v1a6 6 0 0 0 12 0v-1m-6 7v4m-3 0h6",
  settings: "M4 7h16M4 17h16M8 4v6m8 4v6",
  globe: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18M12 3a16 16 0 0 1 0 18 16 16 0 0 1 0-18Z",
  sparkle: "m12 3 2.3 6.7L21 12l-6.7 2.3L12 21l-2.3-6.7L3 12l6.7-2.3L12 3Z",
  moon: "M20 15a8.5 8.5 0 0 1-11-11 8.5 8.5 0 1 0 11 11Z",
  sun: "M12 2v2m0 16v2m10-10h-2M4 12H2m17-7-1.5 1.5m-11 11L5 19m14 0-1.5-1.5m-11-11L5 5m11 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  close: "m6 6 12 12M18 6 6 18",
  more: "M5 12h.1m6.9 0h.1m6.9 0h.1",
  stop: "M7 7h10v10H7z",
  chevron: "m6 9 6 6 6-6",
  logout: "M10 5H5v14h5m4-3 4-4-4-4m-5 4h9",
  lock: "M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5z",
  code: "m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18",
  note: "M6 3h9l4 4v14H6zM14 3v5h5M9 12h7m-7 4h7",
  grid: "M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z",
} as const;

export function Icon({ name, size = 20 }: { name: keyof typeof icons; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="dialog" aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="dialog-heading"><h2 id={titleId}>{title}</h2><button type="button" className="icon-button" aria-label="Schließen" onClick={onClose}><Icon name="close" /></button></div>
    {children}
  </dialog>;
}

export function PasswordInput({ id, value, onChange, autoComplete = "new-password", minLength }: { id: string; value: string; onChange: (value: string) => void; autoComplete?: string; minLength?: number }) {
  const [visible, setVisible] = useState(false);
  return <div className="password-field">
    <input id={id} type={visible ? "text" : "password"} required minLength={minLength} autoComplete={autoComplete} autoCapitalize="none" value={value} onChange={event => onChange(event.target.value)} />
    <button type="button" className="text-button" aria-controls={id} onClick={() => setVisible(!visible)}>{visible ? "Verbergen" : "Anzeigen"}</button>
  </div>;
}