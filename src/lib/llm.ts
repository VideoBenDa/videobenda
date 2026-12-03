// KI laeuft serverseitig (Netlify Function + AI Gateway). Das passende Modell waehlt der Server aus der Datenbank.
import { db } from "./store";

let ctrl: AbortController | null = null;
export const stop = () => ctrl?.abort();
export async function* chat(msgs: any[], _temperature = 0.7) {
  ctrl = new AbortController();
  const r = await fetch("/.netlify/functions/api", { method: "POST", signal: ctrl.signal, headers: { "content-type": "application/json", authorization: "Bearer " + (localStorage.getItem("kp_t") ?? "") }, body: JSON.stringify({ action: "chat", messages: msgs }) })
    .catch(() => { throw new Error("Keine Verbindung zum Server."); });
  if (!r.ok || !r.body) { const j = await r.json().catch(() => ({})); throw new Error(j.error ?? `Der Server konnte die Anfrage nicht verarbeiten (${r.status}).`); }
  const quota = r.headers.get("x-quota");
  if (quota) { try { db.quota = JSON.parse(quota); } catch { /* Ignoriere fehlerhafte optionale Nutzungsdaten. */ } }
  const rd = r.body.getReader(), dec = new TextDecoder();
  try { for (;;) { const { done, value } = await rd.read(); if (done) break; yield dec.decode(value, { stream: true }); } }
  catch (e: any) { if (e.name !== "AbortError") throw e; }
}
