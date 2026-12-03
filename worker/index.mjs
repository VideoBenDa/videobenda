// Backend für videobenda auf Cloudflare Workers.
// Portiert von der Netlify Function "api". Speicher: Workers KV (Binding "KP").
// KI: Cloudflare Workers AI (Binding "AI") – keine externen API-Keys nötig.
import { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHmac } from "node:crypto";

let KV;
let ENV = {};
const NL = String.fromCharCode(10);

// --- KV-Adapter: bildet die Netlify-Blobs-API auf Workers KV ab ---
const st = () => ({
  async get(k, o) {
    if (o?.type === "json") return (await KV.get(k, "json")) ?? null;
    if (o?.type === "arrayBuffer") return (await KV.get(k, "arrayBuffer")) ?? null;
    return (await KV.get(k)) ?? null;
  },
  async set(k, v) { await KV.put(k, v); },
  async setJSON(k, v) { await KV.put(k, JSON.stringify(v)); },
  async delete(k) { await KV.delete(k); },
  async list({ prefix } = {}) {
    const blobs = [];
    let cursor;
    do {
      const r = await KV.list({ prefix, cursor });
      for (const x of r.keys) blobs.push({ key: x.name });
      cursor = r.list_complete ? undefined : r.cursor;
    } while (cursor);
    return { blobs };
  },
});

const J = async (k, d) => (await st().get(k, { type: "json" })) ?? d, S = (k, v) => st().setJSON(k, v);
const DEF = { limits: { req_hour: 30, req_day: 200, req_month: 3000, image_day: 20, doc_day: 20, upload_day: 30, upload_month: 300, max_file_mb: 4, max_files_per_msg: 5, max_parallel_uploads: 3, storage_mb: 200, max_chats: 100, max_msg_chars: 8000, websearch_day: -1, parallel_ai: 1 }, allowed_ext: ["pdf", "docx", "txt", "csv", "xlsx", "png", "jpg", "jpeg", "webp", "gif"], blocked_ext: ["exe", "bat", "js", "sh", "dll"], features: {} };
const W = { hour: 36e5, day: 864e5, month: 2592e6 }, KINDS = ["req", "image", "doc", "upload", "websearch"];
const PAIRS = [["req", "hour"], ["req", "day"], ["req", "month"], ["image", "day"], ["doc", "day"], ["upload", "day"], ["upload", "month"], ["websearch", "day"]];
const QUOTA_LABELS = { req: "KI-Anfragen", image: "Bildgenerierungen", doc: "Datei-Auswertungen", upload: "Datei-Uploads", websearch: "Websuchen" };
const WINDOW_LABELS = { hour: "pro Stunde", day: "pro Tag", month: "pro Monat" };
const hp = (pw, salt) => scryptSync(pw, salt, 32).toString("hex");
const newUser = (name, pw, master) => { const salt = randomBytes(16).toString("hex"); return { id: master ? "admin" : randomUUID(), name, role: master ? "master" : "user", salt, hash: hp(pw, salt), banned: false, features: {}, limits: {} }; };
const pub = u => ({ id: u.id, name: u.name, role: u.role, banned: u.banned, features: u.features, limits: u.limits, allowed_ext: u.allowed_ext, blocked_ext: u.blocked_ext, weak: u.id === "admin" && hp("12334", u.salt) === u.hash });
const users = async () => { let us = await J("users", null); if (!us) { us = [newUser("admin", ENV.ADMIN_PASSWORD || "12334", true)]; await S("users", us); } return us; };
const defaults = async () => { const d = await J("defaults", null); return d ? { ...DEF, ...d, limits: { ...DEF.limits, ...d.limits } } : DEF; };
const eff = (u, d, k) => u.limits?.[k] ?? d.limits[k], unl = l => l == null || l === -1;
const aud = async (a, action, detail) => { const l = await J("audit", []); l.unshift({ t: Date.now(), actor: a, action, detail }); await S("audit", l.slice(0, 200)); };
const secret = async () => { let s = await J("secret", null); if (!s) { s = randomBytes(32).toString("hex"); await S("secret", s); } return s; };
const mac = async b => createHmac("sha256", await secret()).update(b).digest("base64url");
const sign = async p => { const b = Buffer.from(JSON.stringify(p)).toString("base64url"); return b + "." + await mac(b); };
const verify = async t => { const [b, m] = (t || "").split("."); if (!b || !m) return null; const e = await mac(b); if (e.length !== m.length || !timingSafeEqual(Buffer.from(e), Buffer.from(m))) return null; const p = JSON.parse(Buffer.from(b, "base64url")); return p.exp > Date.now() ? p : null; };
async function consume(u, d, kind) {
  if (!KINDS.includes(kind)) throw "Unbekannte Funktion";
  if ((u.features?.[kind] ?? d.features?.[kind]) === false) throw `${QUOTA_LABELS[kind] ?? kind} sind für dein Konto derzeit nicht freigegeben. Bitte wende dich an die Verwaltung.`;
  const ev = (await J("usage:" + u.id, [])).filter(e => e.t > Date.now() - W.month);
  for (const s in W) {
    const limit = eff(u, d, `${kind}_${s}`);
    if (unl(limit)) continue;
    const used = ev.filter(e => e.k === kind && e.t > Date.now() - W[s]).length;
    if (limit === 0 || used >= limit) throw `${QUOTA_LABELS[kind] ?? kind}: Dein Limit für ${WINDOW_LABELS[s]} ist erreicht (${used} von ${limit}). Es wird automatisch zurückgesetzt.`;
  }
  ev.push({ k: kind, t: Date.now() });
  await S("usage:" + u.id, ev);
}
const quota = async (u, d) => { const ev = await J("usage:" + u.id, []); return PAIRS.map(([k, s]) => {
  const events = ev.filter(e => e.k === k && e.t > Date.now() - W[s]);
  const limit = eff(u, d, `${k}_${s}`) ?? null;
  return { kind: k, window: s, label: `${QUOTA_LABELS[k]} ${WINDOW_LABELS[s]}`, l: limit, used: events.length,
    enabled: (u.features?.[k] ?? d.features?.[k]) !== false,
    resetAt: events.length ? Math.min(...events.map(e => e.t)) + W[s] : null };
}); };

// KI-Modelle liegen in der Datenbank (KV, Key "models") und laufen über Workers AI.
// Alle IDs sind Workers-AI-Modelle – im Admin-Panel frei austauschbar.
const SEED = [
  { id: "@cf/zai-org/glm-4.7-flash", label: "Schnell (GLM 4.7 Flash)", tier: "fast", vision: false, code: false, kind: "chat", on: true },
  { id: "@cf/google/gemma-4-26b-a4b-it", label: "Ausgewogen (Gemma 4 26B)", tier: "fast", vision: false, code: false, kind: "chat", on: true },
  { id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", label: "Stark (Llama 3.3 70B)", tier: "strong", vision: false, code: true, kind: "chat", on: true },
  { id: "@cf/openai/gpt-oss-120b", label: "Code & Reasoning (gpt-oss 120B)", tier: "strong", vision: false, code: true, kind: "chat", on: true },
  { id: "@cf/qwen/qwen3.8-27b", label: "Bildverständnis (Qwen 3.8 27B)", tier: "strong", vision: true, code: true, kind: "chat", on: true },
  { id: "@cf/meta/llama-4-scout-17b-16e-instruct", label: "Bildverständnis schnell (Llama 4 Scout)", tier: "fast", vision: true, code: false, kind: "chat", on: true },
  { id: "@cf/black-forest-labs/flux-1-schnell", label: "Bildgenerierung (FLUX.1 schnell)", tier: "fast", kind: "image", on: true }
];
async function modelList() {
  const saved = await J("models", null);
  if (!saved) { await S("models", SEED); return SEED; }
  const list = Array.isArray(saved) ? saved : [];
  if (!list.some(m => m.kind === "image")) {
    list.push(SEED.find(m => m.kind === "image"));
    await S("models", list);
  }
  return list;
}
const lastText = m => typeof m.content === "string" ? m.content : (m.content.find(c => c.type === "text")?.text ?? "");
// Waehlt passende Modelle (Reihenfolge = Fallback): Bild -> Vision, Code/lang/komplex -> stark, sonst schnell.
function pickModels(all, msgs) {
  const last = msgs.at(-1), t = lastText(last), img = Array.isArray(last.content) && last.content.some(c => c.type === "image_url");
  const hard = /```|(?:^|[^a-z])code(?:[^a-z]|$)|funktion|script|programm|python|javascript|typescript|html|css|sql|bug|fehler|berechne|beweis|analysier|vergleich|erkl[aä]re ausf/i.test(t) || t.length > 1200 || msgs.length > 12;
  const ok = all.filter(m => m.kind !== "image" && m.on !== false && (!img || m.vision)), rank = m => (hard ? (m.tier === "strong" ? 0 : 1) : (m.tier === "fast" ? 0 : 1)) - (hard && m.code ? .5 : 0);
  return ok.sort((a, b) => rank(a) - rank(b));
}
// Wandelt OpenAI-artige Nachrichten in das Workers-AI-Format. Bilder gehen als eigener Parameter mit.
function toWorkers(msgs) {
  let image;
  const messages = msgs.map(m => {
    if (typeof m.content === "string") return { role: m.role, content: m.content };
    const texts = [];
    for (const c of m.content) {
      if (c.type === "image_url") image = c.image_url.url;
      else if (c.type === "text") texts.push(c.text);
    }
    return { role: m.role, content: texts.join(String.fromCharCode(10)) };
  });
  return { messages, image };
}
async function chatStream(me, d, b) {
  const msgs = b.messages; if (!Array.isArray(msgs) || !msgs.length || msgs.length > 60) throw "Ungültige Nachrichten";
  const last = msgs.at(-1), maxChars = eff(me, d, "max_msg_chars");
  if (!unl(maxChars) && lastText(last).length > maxChars) throw `Deine Nachricht ist zu lang. Erlaubt sind maximal ${maxChars} Zeichen.`;
  await consume(me, d, "req");
  const models = await modelList(), cands = pickModels(models, msgs);
  if (!cands.length) throw "Kein passendes KI-Modell in der Datenbank aktiviert";
  const { messages, image } = toWorkers(msgs);
  let err;
  for (const m of cands) {
    try {
      const input = { messages, max_tokens: 2048, stream: true };
      if (image) input.image = image;
      const stream = await ENV.AI.run(m.id, input);
      const enc = new TextEncoder(), NL = String.fromCharCode(10);
      const body = new ReadableStream({
        async start(c) {
          const reader = stream.getReader(), dec = new TextDecoder();
          let buf = "";
          try {
            for (;;) {
              const r = await reader.read();
              if (r.done) break;
              buf += dec.decode(r.value, { stream: true });
              const lines = buf.split(NL);
              buf = lines.pop() ?? "";
              for (const line of lines) {
                const t = line.trim();
                if (!t.startsWith("data:")) continue;
                const payload = t.slice(5).trim();
                if (!payload) continue;
                                try {
                  const j = JSON.parse(payload);
                  if (typeof j.response === "string" && j.response) c.enqueue(enc.encode(j.response));
                } catch {}
              }
            }
          } catch (x) {
            c.enqueue(enc.encode(NL + NL + "[Antwort abgebrochen: " + x.message + "]"));
          }
          c.close();
        }
      });
      return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "x-model": m.id, "x-quota": JSON.stringify(await quota(me, d)), "cache-control": "no-store" } });
    } catch (e) { err = e; }
  }
  throw "Alle KI-Modelle haben die Anfrage abgelehnt: " + (err?.message ?? err);
}
const R = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });

async function generateImage(me, d, b, data, key) {
  const prompt = String(b.prompt ?? "").trim();
  if (!prompt || prompt.length > 2000) throw "Bitte gib einen Bild-Prompt mit maximal 2.000 Zeichen ein";
  const initial = await data();
  if (!initial.chats.some(chat => chat.id === b.chat)) throw "Bitte öffne zuerst einen Chat, damit das Bild dort gespeichert werden kann.";
  const models = await modelList();
  const model = models.find(m => m.kind === "image" && m.on !== false);
  if (!model) throw "Die Bildgenerierung ist momentan nicht verfügbar. Bitte versuche es später erneut.";
  const result = await ENV.AI.run(model.id, { prompt, steps: 4 });
  const b64 = result?.image;
  if (!b64) throw "Das Bildmodell hat kein Bild zurückgegeben. Bitte versuche einen anderen Prompt.";
  const buf = Buffer.from(b64, "base64"), mime = "image/jpeg", extension = "jpg";
  const maxFile = eff(me, d, "max_file_mb"), maxStorage = eff(me, d, "storage_mb");
  if (buf.length > 4 * 1048576 || (!unl(maxFile) && buf.length > maxFile * 1048576)) throw `Das erstellte Bild ist größer als dein Dateilimit (${unl(maxFile) ? 4 : Math.min(4, maxFile)} MB).`;
  const latest = await data();
  if (!latest.chats.some(chat => chat.id === b.chat)) throw "Der Chat wurde inzwischen gelöscht. Bitte starte die Bildgenerierung erneut.";
  const currentStorage = latest.atts.reduce((sum, attachment) => sum + attachment.size, 0);
  if (!unl(maxStorage) && currentStorage + buf.length > maxStorage * 1048576) throw "Dein Speicher ist voll. Lösche alte Anhänge oder bitte die Verwaltung um mehr Speicherplatz.";
  const id = randomUUID();
  await consume(me, d, "image");
  await st().set("file:" + me.id + ":" + id, buf);
  const att = { id, c: b.chat, name: "ki-bild-" + Date.now() + "." + extension, size: buf.length, mime };
  latest.atts.push(att);
  await S(key, latest);
  return R({ att, model: model.id, quota: await quota(me, d) });
}
async function api(req) {
  if (req.method !== "POST") return R({ error: "POST erforderlich" }, 405);
  let b; try { b = await req.json(); } catch { return R({ error: "Ungültige Anfrage" }, 400); }
  try {
    const us = await users(), d = await defaults();
    if (b.action === "login") {
      const nm = String(b.name ?? "").slice(0, 64), f = await J("fail:" + nm, { n: 0, t: 0 });
      if (f.n >= 5 && Date.now() - f.t < 6e5) throw "Zu viele Fehlversuche – bitte 10 Minuten warten";
      const u = us.find(x => x.name === nm);
      const ok = u && !u.banned && (() => { const a = Buffer.from(hp(String(b.pw ?? ""), u.salt)), c = Buffer.from(u.hash); return a.length === c.length && timingSafeEqual(a, c); })();
      if (!ok) { await S("fail:" + nm, { n: f.n + 1, t: Date.now() }); throw "Falsche Zugangsdaten oder Konto gesperrt"; }
      await S("fail:" + nm, { n: 0, t: 0 }); return R({ token: await sign({ id: u.id, exp: Date.now() + 30 * 864e5 }) });
    }
    const p = await verify((req.headers.get("authorization") || "").replace("Bearer ", "")), me = p && us.find(x => x.id === p.id && !x.banned);
    if (!me) return R({ error: "Nicht angemeldet" }, 401);
    const key = "data:" + me.id, data = () => J(key, { chats: [], msgs: [], atts: [] });
    if (String(b.action).startsWith("a_") && me.role !== "master") throw "Nur Master";
    const ti = ["a_ban", "a_delete", "a_pw", "a_limits", "a_reset"].includes(b.action) ? us.findIndex(x => x.id === b.id) : -1;
    if (["a_ban", "a_delete", "a_pw", "a_limits", "a_reset"].includes(b.action) && (ti < 0 || (us[ti].role === "master" && ["a_ban", "a_delete"].includes(b.action)))) throw "Nicht erlaubt";
    switch (b.action) {
      case "me": return R({ user: pub(me), defaults: d, quota: await quota(me, d), data: await data() });
      case "setpw": { if (String(b.pw).length < 8) throw "Mindestens 8 Zeichen"; const i = us.findIndex(x => x.id === me.id), salt = randomBytes(16).toString("hex"); us[i] = { ...us[i], salt, hash: hp(String(b.pw), salt) }; await S("users", us); await aud(me.name, "passwort_geaendert"); return R({ ok: true }); }
      case "consume": await consume(me, d, b.kind); return R({ quota: await quota(me, d) });
      case "save": { const cur = await data(), mc = eff(me, d, "max_chats"), ml = eff(me, d, "max_msg_chars");
        if (!Array.isArray(b.chats) || !Array.isArray(b.msgs)) throw "Ungültige Daten";
        if (!unl(mc) && b.chats.length > mc) throw `Maximal ${mc} Chats erlaubt`;
        if (!unl(ml) && b.msgs.some(m => m.role === "user" && String(m.content).length > ml)) throw `Nachricht länger als ${ml} Zeichen`;
        const ids = new Set(b.chats.map(c => c.id));
        for (const a of cur.atts.filter(a => !ids.has(a.c))) await st().delete("file:" + me.id + ":" + a.id);
        await S(key, { chats: b.chats.map(c => ({ id: String(c.id), title: String(c.title).slice(0, 100) })), msgs: b.msgs.filter(m => ids.has(m.c)).map(m => ({ id: String(m.id), c: m.c, role: m.role === "user" ? "user" : "assistant", content: String(m.content) })), atts: cur.atts.filter(a => ids.has(a.c)) });
        return R({ ok: true }); }
      case "upload": { const cur = await data(), ext = String(b.name).split(".").pop().toLowerCase();
        if (!cur.chats.some(c => c.id === b.chat)) throw "Chat unbekannt (noch nicht gespeichert)";
        if ((me.blocked_ext ?? d.blocked_ext).includes(ext) || !(me.allowed_ext ?? d.allowed_ext).includes(ext)) throw `Dateityp .${ext} nicht erlaubt`;
        const buf = Buffer.from(String(b.b64), "base64"), mx = eff(me, d, "max_file_mb"), sm = eff(me, d, "storage_mb");
        if (buf.length > 4 * 1048576) throw "Dateien dürfen höchstens 4 MB groß sein.";
        if (!unl(mx) && buf.length > mx * 1048576) throw `Diese Datei ist zu groß. Erlaubt sind maximal ${mx} MB pro Datei.`;
        const batchCount = Math.max(1, Number(b.batchCount) || 1), maxPerMessage = eff(me, d, "max_files_per_msg"), maxBatch = eff(me, d, "max_parallel_uploads");
        const sameMessageCount = cur.atts.filter(a => b.messageId && a.m === String(b.messageId)).length;
        if ((!unl(maxPerMessage) && (sameMessageCount >= maxPerMessage || batchCount > maxPerMessage)) || (!unl(maxBatch) && batchCount > maxBatch)) throw `Du kannst höchstens ${Math.min(unl(maxPerMessage) ? Infinity : maxPerMessage, unl(maxBatch) ? Infinity : maxBatch)} Dateien pro Nachricht hinzufügen.`;
        if (!unl(sm) && cur.atts.reduce((s, a) => s + a.size, 0) + buf.length > sm * 1048576) throw `Dein Speicher ist voll (${sm} MB). Lösche alte Dateien oder bitte die Verwaltung um mehr Speicherplatz.`;
        await consume(me, d, "upload"); await consume(me, d, "doc"); if (["png", "jpg", "jpeg", "webp", "gif"].includes(ext)) await consume(me, d, "image"); const id = randomUUID(); await st().set("file:" + me.id + ":" + id, buf);
        const att = { id, c: b.chat, m: String(b.messageId ?? ""), name: String(b.name).slice(0, 200), size: buf.length, mime: String(b.mime).slice(0, 100) }; cur.atts.push(att); await S(key, cur);
        return R({ att, quota: await quota(me, d) }); }
      case "file": case "delfile": { const cur = await data(), a = cur.atts.find(x => x.id === b.id); if (!a) throw "Datei nicht gefunden"; const k = "file:" + me.id + ":" + a.id;
        if (b.action === "delfile") { await st().delete(k); cur.atts = cur.atts.filter(x => x.id !== a.id); await S(key, cur); return R({ ok: true }); }
        return R({ b64: Buffer.from(await st().get(k, { type: "arrayBuffer" })).toString("base64"), mime: a.mime }); }
      case "a_overview": { const rows = []; for (const u of us) { const dt = await J("data:" + u.id, { chats: [], msgs: [], atts: [] }), ev = await J("usage:" + u.id, []);
          rows.push({ ...pub(u), chats: dt.chats.length, msgs: dt.msgs.length, storage: dt.atts.reduce((s, a) => s + a.size, 0), req30: ev.filter(e => e.k === "req").length, up30: ev.filter(e => e.k === "upload").length, img30: ev.filter(e => e.k === "image").length, doc30: ev.filter(e => e.k === "doc").length, web30: ev.filter(e => e.k === "websearch").length }); }
        return R({ users: rows, defaults: d, audit: await J("audit", []) }); }
      case "a_create": { const nm = String(b.name ?? "").trim(); if (!nm || nm.length > 32 || String(b.pw ?? "").length < 8) throw "Name (max. 32) und Passwort (min. 8) nötig"; if (us.some(x => x.name === nm)) throw "Name vergeben";
        us.push(newUser(nm, String(b.pw))); await S("users", us); await aud(me.name, "benutzer_erstellt", nm); return R({ ok: true }); }
      case "a_ban": us[ti].banned = !us[ti].banned; await S("users", us); await aud(me.name, "sperre", us[ti].name); return R({ ok: true });
      case "a_pw": { if (String(b.pw ?? "").length < 8) throw "Mindestens 8 Zeichen"; const salt = randomBytes(16).toString("hex"); us[ti] = { ...us[ti], salt, hash: hp(String(b.pw), salt) }; await S("users", us); await aud(me.name, "passwort_reset", us[ti].name); return R({ ok: true }); }
      case "a_delete": { const { blobs } = await st().list({ prefix: "file:" + b.id + ":" }); for (const x of blobs) await st().delete(x.key); await st().delete("data:" + b.id); await st().delete("usage:" + b.id);
        const nm = us[ti].name; us.splice(ti, 1); await S("users", us); await aud(me.name, "geloescht", nm); return R({ ok: true }); }
      case "a_limits": us[ti].limits = b.limits ?? {}; us[ti].features = b.features ?? {}; us[ti].allowed_ext = b.allowed_ext; us[ti].blocked_ext = b.blocked_ext; await S("users", us); await aud(me.name, "limits", us[ti].name); return R({ ok: true });
      case "a_defaults": if (!b.defaults?.limits) throw "Ungültig"; await S("defaults", b.defaults); await aud(me.name, "standard_limits"); return R({ ok: true });
      case "a_reset": await S("usage:" + b.id, []); await aud(me.name, "verbrauch_reset", us[ti].name); return R({ ok: true });
      case "chat": return await chatStream(me, d, b);
      case "image": return await generateImage(me, d, b, data, key);
      case "a_models": if (!Array.isArray(b.models)) { return R({ models: await modelList() }); } await S("models", b.models.map(m => ({ id: String(m.id), label: String(m.label ?? m.id), tier: m.tier === "strong" ? "strong" : "fast", kind: m.kind === "image" ? "image" : "chat", vision: !!m.vision, code: !!m.code, on: m.on !== false }))); await aud(me.name, "modelle"); return R({ ok: true });
      default: throw "Unbekannte Aktion";
    }
  } catch (e) { return R({ error: typeof e === "string" ? e : "Serverfehler: " + e.message }, 400); }
}

// Websuche-Proxy (DuckDuckGo HTML). Kostenlos, kein API-Key.
async function search(req) {
  const q = new URL(req.url).searchParams.get("q");
  if (!q || q.length > 200) return Response.json({ results: [] }, { status: 400 });
  try {
    const h = await (await fetch("https://html.duckduckgo.com/html/?q=" + encodeURIComponent(q), { headers: { "User-Agent": "Mozilla/5.0" } })).text(), out = [];
    const strip = s => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").trim();
    const re = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>(.*?)<[/]a>[^]*?class="result__snippet"[^>]*>(.*?)<[/]a>/g; let m;
    while ((m = re.exec(h)) && out.length < 5) { let u = m[1]; const d = /uddg=([^&]+)/.exec(u); if (d) u = decodeURIComponent(d[1]); out.push({ title: strip(m[2]), snippet: strip(m[3]), url: u }); }
    return Response.json({ results: out });
  } catch { return Response.json({ results: [] }); }
}

export default {
  async fetch(request, env) {
    KV = env.KP;
    ENV = env;
    const p = new URL(request.url).pathname.replace(/[/]+$/, "") || "/";
    if (p === "/.netlify/functions/api" || p === "/api") return api(request);
    if (p === "/.netlify/functions/search" || p === "/api/search") return search(request);
    return env.ASSETS.fetch(request);
  },
};
