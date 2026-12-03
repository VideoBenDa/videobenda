import { useMemo } from "react";

export const LIMIT_FIELDS = [
  { key: "req_hour", label: "KI-Anfragen pro Stunde", unit: "Anfragen", group: "KI-Nutzung" },
  { key: "req_day", label: "KI-Anfragen pro Tag", unit: "Anfragen", group: "KI-Nutzung" },
  { key: "req_month", label: "KI-Anfragen pro Monat", unit: "Anfragen", group: "KI-Nutzung" },
  { key: "parallel_ai", label: "Gleichzeitige KI-Aufgaben (pro Fenster)", unit: "Aufgaben", group: "KI-Nutzung" },
  { key: "image_day", label: "Bildgenerierungen pro Tag", unit: "Bilder", group: "Bilder & Dateien" },
  { key: "doc_day", label: "Datei-Auswertungen pro Tag", unit: "Dateien", group: "Bilder & Dateien" },
  { key: "upload_day", label: "Uploads pro Tag", unit: "Dateien", group: "Bilder & Dateien" },
  { key: "upload_month", label: "Uploads pro Monat", unit: "Dateien", group: "Bilder & Dateien" },
  { key: "max_file_mb", label: "Maximale Dateigröße (höchstens 4 MB)", unit: "MB", group: "Bilder & Dateien" },
  { key: "max_files_per_msg", label: "Anhänge pro Nachricht", unit: "Dateien", group: "Bilder & Dateien" },
  { key: "max_parallel_uploads", label: "Dateien je Upload-Vorgang", unit: "Dateien", group: "Bilder & Dateien" },
  { key: "storage_mb", label: "Gesamter Dateispeicher", unit: "MB", group: "Speicher & Chat" },
  { key: "max_chats", label: "Maximale Anzahl Chats", unit: "Chats", group: "Speicher & Chat" },
  { key: "max_msg_chars", label: "Zeichen pro Nachricht", unit: "Zeichen", group: "Speicher & Chat" },
  { key: "websearch_day", label: "Websuchen pro Tag", unit: "Suchen", group: "Weitere Funktionen" },
] as const;
export const FEATURE_FIELDS = [
  { key: "req", label: "KI-Chat" }, { key: "image", label: "Bildgenerierung" }, { key: "doc", label: "Dateien auswerten" },
  { key: "upload", label: "Dateien hochladen" }, { key: "websearch", label: "Websuche" },
] as const;

type Props = {
  limits: Record<string, number | null>;
  features: Record<string, boolean | null>;
  inherited?: boolean;
  defaults?: Record<string, number>;
  onLimitsChange: (value: Record<string, number | null>) => void;
  onFeaturesChange: (value: Record<string, boolean | null>) => void;
};

export default function LimitEditor({ limits, features, inherited = false, defaults = {}, onLimitsChange, onFeaturesChange }: Props) {
  const groups = useMemo(() => [...new Set(LIMIT_FIELDS.map(field => field.group))], []);
  const setLimit = (key: string, value: number | null) => onLimitsChange({ ...limits, [key]: value });
  const setFeature = (key: string, value: boolean | null) => onFeaturesChange({ ...features, [key]: value });
  return <div className="limit-editor">
    {groups.map(group => <section className="limit-group" key={group}>
      <h3>{group}</h3>
      <div className="limit-grid">{LIMIT_FIELDS.filter(field => field.group === group).map(field => {
        const value = Object.prototype.hasOwnProperty.call(limits, field.key) ? limits[field.key] : (inherited ? null : defaults[field.key] ?? 0);
        const isUnlimited = value === -1;
        const isInherited = inherited && value === null;
        return <div className="limit-field" key={field.key}>
          <label htmlFor={`limit-${field.key}`}>{field.label}</label>
          {inherited && <select aria-label={`${field.label}: Einstellung`} value={isInherited ? "inherit" : isUnlimited ? "unlimited" : "custom"} onChange={event => setLimit(field.key, event.target.value === "inherit" ? null : event.target.value === "unlimited" ? -1 : Math.max(0, defaults[field.key] === -1 ? 0 : defaults[field.key] ?? 0))}>
            <option value="inherit">Standard übernehmen ({defaults[field.key] === -1 ? "unbegrenzt" : defaults[field.key] ?? "–"})</option>
            <option value="custom">Eigenes Limit festlegen</option>
            {field.key !== "max_file_mb" && <option value="unlimited">Unbegrenzt</option>}
          </select>}
          {(!inherited || (!isInherited && !isUnlimited)) && <div className="limit-number-wrap">
            <input id={`limit-${field.key}`} type="number" min="0" max={field.key === "max_file_mb" ? 4 : undefined} step="1" value={isUnlimited || isInherited ? "" : value ?? 0} placeholder={isUnlimited ? "Unbegrenzt" : "Wert"} disabled={isUnlimited || isInherited} onChange={event => setLimit(field.key, event.target.value === "" ? 0 : Math.max(0, Number(event.target.value)))} />
            <span>{field.unit}</span>
          </div>}
          {!inherited && field.key !== "max_file_mb" && <label className="limit-unlimited"><input type="checkbox" checked={isUnlimited} onChange={event => setLimit(field.key, event.target.checked ? -1 : 0)} /> Kein Limit</label>}
        </div>;
      })}</div>
    </section>)}
    <section className="limit-group"><h3>Funktionen freigeben</h3><p className="muted">Hier legst du fest, welche Werkzeuge genutzt werden dürfen.</p>
      <div className="feature-grid">{FEATURE_FIELDS.map(field => <label className="feature-toggle" key={field.key}>
        <span>{field.label}</span>
        <select aria-label={`${field.label} freigeben`} value={features[field.key] == null ? (inherited ? "inherit" : "on") : features[field.key] ? "on" : "off"} onChange={event => setFeature(field.key, event.target.value === "inherit" ? null : event.target.value === "on")}>
          {inherited && <option value="inherit">Standard übernehmen</option>}
          <option value="on">Freigegeben</option><option value="off">Gesperrt</option>
        </select>
      </label>)}</div>
    </section>
    <p className="limit-help">Ein Wert von 0 sperrt die Nutzung. „Kein Limit“ hebt die Mengenbegrenzung auf. Bei individuellen Konten bedeutet „Standard übernehmen“, dass die Arbeitsbereich-Vorgabe gilt. Die Begrenzung gleichzeitiger Aufgaben gilt innerhalb dieses Browserfensters.</p>
  </div>;
}
