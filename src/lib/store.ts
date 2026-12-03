export const db: any = { defaults: null, chats: [], msgs: [], atts: [], quota: [] };
const tok = () => localStorage.getItem("kp_t") ?? "";
class RequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
export async function api(action: string, body: any = {}) {
    const response = await fetch("/.netlify/functions/api", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + tok() }, body: JSON.stringify({ action, ...body }) })
    .catch(() => { throw new Error("Keine Verbindung zum Server. Prüfe deine Internetverbindung und versuche es erneut."); });
  const result = await response.json().catch(() => ({ error: "Der Server ist gerade nicht erreichbar. Versuche es später erneut." }));
  if (!response.ok || result.error) throw new RequestError(result.error ?? `Der Server konnte die Anfrage nicht verarbeiten (${response.status}).`, response.status);
  return result;
}
export async function init() {
  if (!tok()) return null;
  try { const j = await api("me"); Object.assign(db, { defaults: j.defaults, quota: j.quota, chats: j.data.chats, msgs: j.data.msgs, atts: j.data.atts }); return j.user; }
  catch (error) {
    if (!(error instanceof RequestError) || error.status !== 401) throw error;
    localStorage.removeItem("kp_t");
    return null;
  }
}
export async function login(name: string, pw: string) { const j = await api("login", { name, pw }); localStorage.setItem("kp_t", j.token); return init(); }
export const logout = () => { localStorage.removeItem("kp_t"); location.reload(); };
let timer: ReturnType<typeof setTimeout>;
let revision = 0;
let savedRevision = 0;
let pendingSave = Promise.resolve();
let syncError = "";
const syncListeners = new Set<() => void>();
export const getSyncError = () => syncError;
export const subscribeSync = (listener: () => void) => { syncListeners.add(listener); return () => { syncListeners.delete(listener); }; };
const setSyncError = (message: string) => { syncError = message; syncListeners.forEach(listener => listener()); };
export const flush = () => {
  clearTimeout(timer);
  pendingSave = pendingSave.catch(() => {}).then(async () => {
    const snapshot = revision;
    if (snapshot === savedRevision) return;
    try {
      await api("save", { chats: db.chats, msgs: db.msgs });
      savedRevision = snapshot;
      setSyncError("");
    } catch (error) { setSyncError(error.message); throw error; }
  });
  return pendingSave;
};
export const save = () => { revision++; clearTimeout(timer); timer = setTimeout(() => { flush().catch(() => {}); }, 500); };
export const eff = (u: any, k: string) => u.limits?.[k] ?? db.defaults.limits[k]; // -1 unbegrenzt, 0 gesperrt
export const use = async (kind: string) => { db.quota = (await api("consume", { kind })).quota; };
const run: any = {};
export const acquire = (u: any) => { const m = eff(u, "parallel_ai"); if (m != null && m !== -1 && (run[u.id] ?? 0) >= m) throw new Error(`Maximal ${m} gleichzeitige KI-Aufgabe(n)`); run[u.id] = (run[u.id] ?? 0) + 1; };
export const release = (u: any) => { run[u.id] = Math.max(0, (run[u.id] ?? 1) - 1); };
export const storageUsed = () => db.atts.reduce((s: number, a: any) => s + a.size, 0);
export const toB64 = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve((reader.result as string).split(",")[1]);
  reader.onerror = reader.onabort = () => reject(new Error(`„${file.name}“ konnte nicht gelesen werden.`));
  reader.readAsDataURL(file);
});
export const getFile = async (a: any) => { const j = await api("file", { id: a.id }); return new Blob([Uint8Array.from(atob(j.b64), c => c.charCodeAt(0))], { type: j.mime }); };
