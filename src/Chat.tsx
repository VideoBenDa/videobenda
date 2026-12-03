import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { db, save, flush, getSyncError, subscribeSync, api, use, eff, acquire, release, storageUsed, toB64, getFile } from "./lib/store";
import { chat, stop } from "./lib/llm";
import { webSearch } from "./lib/search";
import { Dialog, Icon } from "./ui";
import TypingIndicator from "./TypingIndicator";
import PythonPreview from "./PythonPreview";
import ChangePassword from "./ChangePassword";


type Conversation = { id: string; title: string };
type Message = { id: string; c: string; role: "user" | "assistant"; content: string };
type Attachment = { id: string; c: string; name: string; size: number; mime: string };
type PendingFile = { id: string; file: File; uploaded?: boolean };
type Draft = { text: string; files: PendingFile[] };
type ChatDialog = "settings" | "rename" | "delete" | { attachment: Attachment; action: "preview" | "delete" };

const emptyDraft: Draft = { text: "", files: [] };
const firstDraft = "unsent";
const CODE_SYS = "Du bist ein erfahrener Softwareentwickler. Antworte auf Deutsch, Code und Bezeichner auf Englisch. Gib vollständigen, lauffähigen Code in Markdown-Codeblöcken mit Sprachangabe, erkläre die Lösung kurz, nenne Annahmen sowie Randfälle und Fehlerbehandlung. Wenn Informationen fehlen, frage gezielt nach.";
const examples = [
  { title: "Text entwerfen", detail: "Eine kurze E-Mail schreiben", prompt: "Hilf mir, eine freundliche E-Mail zu schreiben.", icon: "note" },
  { title: "Code verstehen", detail: "Ein Beispiel erklären lassen", prompt: "Zeig mir ein kleines JavaScript-Beispiel und erkläre es Schritt für Schritt.", icon: "code" },
  { title: "Ideen sammeln", detail: "Ein Thema aus mehreren Blickwinkeln sehen", prompt: "Hilf mir, Ideen für ein kleines Projekt zu sammeln.", icon: "sparkle" },
] as const;
const numberFormat = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });
const asMb = (bytes: number) => `${numberFormat.format(bytes / 1048576)} MB`;
const unlimited = (limit: number | undefined) => limit == null || limit === -1;
const featureAllowed = (user: any, kind: string) => (user.features?.[kind] ?? db.defaults?.features?.[kind]) !== false;
const quotaText = (item: any) => item.l === 0 ? "Gesperrt" : item.l == null || item.l === -1 ? `${item.used} genutzt · unbegrenzt` : `${item.used} von ${item.l}`;
const resetText = (timestamp: number | null) => timestamp ? `Nächste Freigabe: ${new Date(timestamp).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : "Noch kein Verbrauch";
const quotaWouldExceed = (kind: string, window: string, amount: number) => { const item = db.quota.find((entry: any) => entry.kind === kind && entry.window === window); return !!item && item.l !== -1 && item.l != null && item.used + amount > item.l; };

function modelLabel(id: string) {
  const [name, qualifier] = id.replace(/-MLC$/, "").split(/-(?=q\d)/);
  return qualifier ? `${name.replace(/-(Instruct|Chat)$/i, "")} · ${qualifier}` : name;
}

function recentMessages(messages: Message[]) {
  let characters = 0;
  const recent: Message[] = [];
  for (const message of [...messages].reverse()) {
    characters += message.content.length;
    if (characters > 12000 && recent.length) break;
    recent.unshift(message);
  }
  return recent.map(({ role, content }) => ({ role, content }));
}

function InlineText({ text }: { text: string }) {
  return <>{text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part, index) => part.startsWith("`") && part.length > 1 ? <code key={index}>{part.slice(1, -1)}</code> : part.startsWith("**") && part.length > 3 ? <strong key={index}>{part.slice(2, -2)}</strong> : part)}</>;
}

function CodeBlock({ text }: { text: string }) {
  const [feedback, setFeedback] = useState("");
  const code = text.replace(/^[\w+-]*\r?\n/, "");
  const copy = async () => {
    try { await navigator.clipboard.writeText(code); setFeedback("Kopiert"); }
    catch { setFeedback("Nicht kopiert"); }
  };
  return <div className="code-block"><div><span>Code</span><button type="button" className="compact" onClick={copy}>Kopieren</button></div><pre>{code}</pre><span className="sr-only" role="status">{feedback}</span>{feedback && <span className="copy-feedback" aria-hidden="true">{feedback}</span>}</div>;
}

function GeneratedImageMessage({ id }: { id: string }) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    getFile({ id }).then(blob => {
      if (!active) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [id]);
  if (failed) return <p className="muted">Das gespeicherte Bild konnte nicht geladen werden.</p>;
  return url ? <div className="message-generated-image"><img src={url} alt="Im Chat generiertes KI-Bild" /></div> : <p className="muted">Bild wird geladen …</p>;
}

function MessageBody({ text }: { text: string }) {
  const parts = text.split(/(\[\[generated-image:[^\]]+\]\])/g);
  return <>{parts.map((part, index) => {
    const image = /^\[\[generated-image:([^\]]+)\]\]$/.exec(part);
    if (image) return <GeneratedImageMessage key={index} id={image[1]} />;
    return <Fragment key={index}>{part.split("```").map((codePart, codeIndex) => <Fragment key={codeIndex}>{codeIndex % 2 ? <CodeBlock text={codePart} /> : <InlineText text={codePart} />}</Fragment>)}</Fragment>;
  })}</>;
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Preview({ attachment, onClose }: { attachment: Attachment; onClose: () => void }) {
  const [preview, setPreview] = useState<{ url?: string; text?: string; type: string }>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let url: string;
    getFile(attachment).then(async blob => {
      if (!active) return;
      if (/^image\/(png|jpeg|webp|gif|svg\+xml|bmp|avif)$/.test(blob.type) || blob.type === "application/pdf") {
        url = URL.createObjectURL(blob);
        setPreview({ url, type: blob.type });
      } else if (blob.type.startsWith("text/")) {
        const text = await blob.slice(0, 100000).text();
        if (active) setPreview({ text: text + (blob.size > 100000 ? "\n\n… (gekürzte Vorschau)" : ""), type: blob.type });
      } else setPreview({ type: blob.type });
    }).catch(problem => { if (active) setError(problem.message); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [attachment]);
  return <Dialog title={attachment.name} onClose={onClose}>
    {error ? <p className="notice error" role="alert">{error}</p> : !preview ? <p role="status">Vorschau wird geladen …</p> : preview.type === "application/pdf" && preview.url ? <p><a className="button" href={preview.url} rel="noopener noreferrer" target="_blank">PDF in neuem Tab öffnen</a></p> : preview.url ? <img className="preview-image" src={preview.url} alt={`Vorschau: ${attachment.name}`} /> : preview.text !== undefined ? <pre className="file-preview">{preview.text || "Diese Datei ist leer."}</pre> : <p>Für diesen Dateityp steht keine Vorschau zur Verfügung. Du kannst die Datei im Chat herunterladen.</p>}
  </Dialog>;
}

function PythonAttachment({ attachment }: { attachment: Attachment }) {
  const [code, setCode] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    getFile(attachment)
      .then(blob => blob.text())
      .then(text => { if (active) setCode(text); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attachment]);
  if (failed) return <p className="muted">Vorschau konnte nicht geladen werden.</p>;
  if (code === undefined) return <p className="muted" role="status">Vorschau wird geladen …</p>;
  return <PythonPreview code={code} name={attachment.name} />;
}

export default function Chat({ me, onBusyChange }: { me: any; onBusyChange: (busy: boolean) => void }) {
  const [, setRevision] = useState(0);
  const refresh = () => setRevision(value => value + 1);
  const [currentId, setCurrentId] = useState<string | undefined>(() => db.chats.at(-1)?.id);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const model = "auto";
  const [busy, setBusy] = useState(false);
  const [canStop, setCanStop] = useState(false);
  const [live, setLive] = useState("");
  const [speak, setSpeak] = useState(false);
  const [web, setWeb] = useState(false);

  const [systemPrompt, setSystemPrompt] = useState("");
  const [mode, setMode] = useState<"general" | "code" | "custom">("general");
  const [temperature, setTemperature] = useState(0.7);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [dialog, setDialog] = useState<ChatDialog>();
  const [rename, setRename] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [fileBusy, setFileBusy] = useState<string>();
  const syncError = useSyncExternalStore(subscribeSync, getSyncError);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const sending = useRef(false);
  const cancelled = useRef(false);
  const actionMenu = useRef<HTMLDetailsElement>(null);

  const chats = [...db.chats].reverse() as Conversation[];
  const current = chats.find(item => item.id === currentId);
  const messages: Message[] = current ? db.msgs.filter((item: Message) => item.c === current.id) : [];
  const generatedImageIds = new Set(messages.flatMap(message => [...message.content.matchAll(/\[\[generated-image:([^\]]+)\]\]/g)].map(match => match[1])));
  const attachments: Attachment[] = current ? db.atts.filter((item: Attachment) => item.c === current.id && !generatedImageIds.has(item.id)) : [];
  const draftKey = current?.id ?? firstDraft;
  const draft = drafts[draftKey] ?? emptyDraft;
  const storageLimit = eff(me, "storage_mb");
  const imageQuota = db.quota.find((item: any) => item.kind === "image" && item.window === "day");
  const imageQuotaReached = imageQuota && imageQuota.l !== -1 && imageQuota.l != null && imageQuota.used >= imageQuota.l;
  const webQuota = db.quota.find((item: any) => item.kind === "websearch" && item.window === "day");
  const webQuotaReached = webQuota && webQuota.l !== -1 && webQuota.l != null && webQuota.used >= webQuota.l;
  const speechSupported = "speechSynthesis" in window;
  const recognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

  useEffect(() => {
    const container = scrollArea.current;
    if (container && follow.current) container.scrollTop = container.scrollHeight;
  }, [currentId, messages.length, attachments.length, live, status]);

  const changeDraft = (key: string, change: (value: Draft) => Draft) => setDrafts(all => ({ ...all, [key]: change(all[key] ?? emptyDraft) }));
  const select = (id?: string) => {
    follow.current = true;
    setCurrentId(id);
    setHistoryOpen(false);
    setError("");
    setStatus("");
  };
  const createChat = (title: string) => {
    const max = eff(me, "max_chats");
    if (!unlimited(max) && db.chats.length >= max) throw new Error(`Du hast das Limit von ${max} Chats erreicht.`);
    const conversation = { id: crypto.randomUUID(), title };
    db.chats.push(conversation);
    save();
    select(conversation.id);
    return conversation;
  };
  const addChat = () => {
    try { createChat("Neuer Chat"); }
    catch (problem) { setError(problem.message); }
  };

  const addFiles = (selected: File[]) => {
    if (!featureAllowed(me, "upload")) { setError("Datei-Uploads sind für dein Konto nicht freigegeben."); return; }
    if (!featureAllowed(me, "doc")) { setError("Dateien können für dein Konto derzeit nicht ausgewertet werden."); return; }
    const imageFiles = selected.filter(file => file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(file.name));
    if (imageFiles.length && !featureAllowed(me, "image")) { setError("Bilddateien können für dein Konto derzeit nicht verarbeitet werden."); return; }
    if (quotaWouldExceed("upload", "day", selected.length) || quotaWouldExceed("upload", "month", selected.length)) { setError("Dein Upload-Kontingent reicht für diese Dateien nicht mehr aus."); return; }
    if (quotaWouldExceed("doc", "day", selected.length)) { setError("Dein Kontingent für Datei-Auswertungen reicht dafür nicht mehr aus."); return; }
    if (imageFiles.length && quotaWouldExceed("image", "day", imageFiles.length)) { setError("Dein Tageskontingent für Bildverarbeitung reicht dafür nicht mehr aus."); return; }
    const pendingBytes = draft.files.filter(file => !file.uploaded).reduce((sum, item) => sum + item.file.size, 0);
    if (!unlimited(storageLimit) && storageUsed() + pendingBytes + selected.reduce((sum, file) => sum + file.size, 0) > storageLimit * 1048576) { setError("Dein Dateispeicher reicht dafür nicht aus. Entferne zuerst alte Anhänge."); return; }
    const allowed = [eff(me, "max_files_per_msg"), eff(me, "max_parallel_uploads")].filter(limit => !unlimited(limit));
    const countLimit = Math.min(...allowed);
    const sizeLimit = Math.min(unlimited(eff(me, "max_file_mb")) ? Infinity : eff(me, "max_file_mb"), 4);
    if (draft.files.length + selected.length > countLimit) { setError(`Du kannst bis zu ${countLimit} Anhänge pro Nachricht hinzufügen.`); return; }
    const tooLarge = selected.find(file => file.size > sizeLimit * 1048576);
    if (tooLarge) { setError(`„${tooLarge.name}“ ist größer als ${sizeLimit} MB.`); return; }
    setError("");
    changeDraft(draftKey, value => ({ ...value, files: [...value.files, ...selected.map(file => ({ id: crypto.randomUUID(), file }))] }));
  };

  const startDictation = () => {
    if (!recognition) return;
    const listener = new recognition();
    listener.lang = "de-DE";
    listener.onresult = (event: any) => changeDraft(draftKey, value => ({ ...value, text: [value.text, event.results[0][0].transcript].filter(Boolean).join(" ") }));
    listener.onerror = () => setError("Die Spracheingabe ist fehlgeschlagen. Prüfe den Mikrofonzugriff deines Browsers und versuche es erneut.");
    try { setError(""); listener.start(); }
    catch { setError("Das Mikrofon konnte nicht gestartet werden."); }
  };


  const isImagePrompt = (value: string) =>
    /^(?:\s*)(?:(?:(?:kannst du|könntest du|würdest du)\s+)?(?:(?:bitte|mir)\s+)*(?:erstelle|erstell|generiere|generier|zeichne|male|mach|kreiere|entwirf|create|generate|draw|make)\s+(?:(?:mir|bitte|me)\s+)*(?:(?:ein|eine|einen|a|an)\s+)?(?:bild|foto|image|picture|illustration|grafik|zeichnung|logo|poster|avatar|hintergrundbild)\b|(?:(?:kannst du|könntest du)\s+)?(?:(?:mir|bitte)\s+)*(?:(?:ein|eine|einen|a|an)\s+)?(?:bild|foto|image|picture|illustration|grafik|zeichnung)\s+(?:von|mit|für|of|with)\b|(?:ich möchte|ich will)\s+(?:ein|eine|einen)\s+(?:bild|foto|illustration|grafik)\b)/i.test(value);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if ((!draft.text.trim() && !draft.files.length) || sending.current) return;
    const text = draft.text.trim() || "Fasse den Inhalt der angehängten Dateien kurz zusammen.";
    setError("");
    if (draft.files.length && !featureAllowed(me, "doc")) { setError("Datei-Auswertungen sind für dein Konto nicht freigegeben."); return; }
    const imageRequest = !draft.files.length && isImagePrompt(text);
    if (imageRequest && !featureAllowed(me, "image")) { setError("Die Bildgenerierung ist für dein Konto derzeit nicht freigegeben."); return; }
    if (!imageRequest && !featureAllowed(me, "req")) { setError("Der KI-Chat ist für dein Konto derzeit nicht freigegeben."); return; }
    if (imageRequest && imageQuotaReached) { setError("Dein Tageskontingent für Bilder ist aufgebraucht. Es wird automatisch wieder freigegeben."); return; }
    const requestQuota = db.quota.filter((item: any) => item.kind === "req");
    if (!imageRequest && requestQuota.some((item: any) => item.l === 0 || (item.l !== -1 && item.l != null && item.used >= item.l))) { setError("Dein KI-Anfragekontingent ist aufgebraucht. Es wird automatisch wieder freigegeben."); return; }
    const max = eff(me, "max_msg_chars");
    if (!unlimited(max) && text.length > max) { setError(`Deine Nachricht darf höchstens ${max} Zeichen lang sein.`); return; }

    sending.current = true;
    cancelled.current = false;
    follow.current = true;
    setBusy(true);
    onBusyChange(true);
    let acquired = false;
    let target = current;
    let output = "";
    const questionId = crypto.randomUUID();
    const queue = draft.files.map(file => ({ ...file }));
    try {
      acquire(me);
      acquired = true;
      if (!target) {
        target = createChat(imageRequest ? "Bildgenerierung" : "Neuer Chat");
        const nextId = target.id;
        setDrafts(all => ({ ...all, [nextId]: draft, [firstDraft]: emptyDraft }));
      }
      const targetId = target.id;
      if (imageRequest) {
        if (!db.msgs.some((message: Message) => message.c === targetId) && target.title === "Bildgenerierung") target.title = text.replace(/\s+/g, " ").slice(0, 60);
        db.msgs.push({ id: questionId, c: targetId, role: "user", content: text });
        save();
        refresh();
        setStatus("Dein Bild wird erstellt …");
        await flush();
        const result = await api("image", { prompt: text, chat: targetId });
        db.atts.push(result.att);
        db.quota = result.quota;
        db.msgs.push({ id: crypto.randomUUID(), c: targetId, role: "assistant", content: `[[generated-image:${result.att.id}]]` });
        save();
        changeDraft(targetId, () => emptyDraft);
        setStatus(`Bild erstellt${result.model ? ` · ${result.model}` : ""}.`);
        refresh();
        return;
      }
      let context = "";
      const images: string[] = [];
      if (queue.length) {
        setStatus("Anhänge werden vorbereitet …");
        await flush();
        const { extract } = await import("./lib/extract");
        for (const queued of queue) {
          const file = queued.file;
          if (!queued.uploaded) {
            const result = await api("upload", { chat: targetId, name: file.name, mime: file.type, b64: await toB64(file), batchCount: queue.length, messageId: questionId });
            db.atts.push(result.att);
            db.quota = result.quota;
            queued.uploaded = true;
            changeDraft(targetId, value => ({ ...value, files: value.files.map(item => item.id === queued.id ? { ...item, uploaded: true } : item) }));
          }
          const result = await extract(file, true);
          if (result.img) images.push(result.img);
          context += result.text;
        }
      }
      if (web) { setStatus("Websuche läuft …"); await use("websearch"); context += await webSearch(text); }
      if (!db.msgs.some((message: Message) => message.c === targetId) && target.title === "Neuer Chat") target.title = text.replace(/\s+/g, " ").slice(0, 60);
      db.msgs.push({ id: questionId, c: targetId, role: "user", content: text });
      save();
      changeDraft(targetId, () => emptyDraft);
      const question = context ? `${text}\n\n${context}` : text;
      const last = { role: "user", content: images.length ? [{ type: "text", text: question }, ...images.map(url => ({ type: "image_url", image_url: { url } }))] : question };
      setCanStop(true);
      setStatus("Antwort wird erstellt …");
      for await (const chunk of chat([...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []), ...recentMessages(messages), last], temperature)) {
        if (cancelled.current) { stop(); break; }
        output += chunk;
        setLive(output);
      }
      if (!output.trim() && !cancelled.current) throw new Error("Das Modell hat keine Antwort geliefert. Versuche es mit einer anderen Frage oder einem anderen Modell.");
      if (!cancelled.current && speak && speechSupported) {
        const reading = new SpeechSynthesisUtterance(output);
        reading.lang = "de-DE";
        window.speechSynthesis.speak(reading);
      }
      setStatus(cancelled.current ? "Antwort gestoppt." : "Antwort fertig.");
    } catch (problem) {
      if (!cancelled.current) setError(problem.message || "Die Anfrage ist fehlgeschlagen. Versuche es erneut.");
      setStatus(cancelled.current ? "Antwort gestoppt." : "");
      if (questionId && !output.trim() && target) {
        changeDraft(target.id, () => ({ text: draft.text, files: queue }));
        db.msgs = db.msgs.filter((message: Message) => message.id !== questionId);
        save();
      }
    } finally {
      if (target && output.trim()) {
        db.msgs.push({ id: crypto.randomUUID(), c: target.id, role: "assistant", content: output });
        save();
      }
      if (acquired) release(me);
      sending.current = false;
      setBusy(false);
      setCanStop(false);
      setLive("");
      onBusyChange(false);
      refresh();
    }
  };

  const stopAnswer = () => {
    cancelled.current = true;
    setCanStop(false);
    setStatus("Antwort wird gestoppt …");
    stop();
  };

  const openDialog = (next: ChatDialog) => {
    if (actionMenu.current) actionMenu.current.open = false;
    setDialogError("");
    setDialog(next);
  };
  const closeDialog = () => { if (!fileBusy) setDialog(undefined); };
  const updateMode = (next: "general" | "code") => {
    setMode(next);
    setSystemPrompt(next === "code" ? CODE_SYS : "");
    setTemperature(next === "code" ? 0.2 : 0.7);
  };
  const exportChat = () => {
    if (!current) return;
    download(new Blob([messages.map(message => `${message.role === "user" ? "Du" : "VideoBenDa"}: ${message.content}`).join("\n\n")], { type: "text/plain;charset=utf-8" }), `${current.title}.txt`);
    if (actionMenu.current) actionMenu.current.open = false;
  };
  const removeChat = () => {
    if (!current) return;
    db.atts = db.atts.filter((item: Attachment) => item.c !== current.id);
    db.msgs = db.msgs.filter((item: Message) => item.c !== current.id);
    db.chats = db.chats.filter((item: Conversation) => item.id !== current.id);
    changeDraft(current.id, () => emptyDraft);
    save();
    select(db.chats.at(-1)?.id);
    closeDialog();
  };
  const fileAction = async (attachment: Attachment, remove = false) => {
    setFileBusy(attachment.id);
    setDialogError("");
    setError("");
    try {
      if (!remove) download(await getFile(attachment), attachment.name);
      else {
        await flush();
        await api("delfile", { id: attachment.id });
        db.atts = db.atts.filter((item: Attachment) => item.id !== attachment.id);
        setDialog(undefined);
        refresh();
      }
    } catch (problem) { (remove ? setDialogError : setError)(problem.message); }
    finally { setFileBusy(undefined); }
  };

  return <div className="workspace">
    <aside id="chat-history" className={`sidebar${historyOpen ? " sidebar-open" : ""}`} aria-label="Chatverlauf">
      <div className="sidebar-heading"><p className="eyebrow">Arbeitsbereich</p><h2>Deine Chats</h2></div>
      <button type="button" className="primary new-chat" onClick={addChat} disabled={busy || !!fileBusy}><Icon name="plus" size={19} /> Neuer Chat</button>
      <div className="history-list">
        {chats.length ? chats.map(conversation => <button type="button" key={conversation.id} onClick={() => current?.id === conversation.id ? setHistoryOpen(false) : select(conversation.id)} aria-current={current?.id === conversation.id ? "true" : undefined} disabled={(busy || !!fileBusy) && current?.id !== conversation.id}><Icon name="chat" size={17} /><span>{conversation.title}</span></button>) : <p>Noch keine Chats. Schreib eine Nachricht, um loszulegen.</p>}
      </div>
      <details className="quota"><summary>Nutzung & Speicher <Icon name="chevron" size={16} /></summary>
        <div className="quota-list">{db.quota.map((item: any) => <div className={`quota-item${item.enabled === false ? " quota-disabled" : ""}`} key={item.label}>
          <div className="quota-item-heading"><strong>{item.label}</strong><span>{item.enabled === false ? "Nicht freigegeben" : quotaText(item)}</span></div>
          {item.l != null && item.l !== -1 && <div className="quota-track" role="progressbar" aria-label={item.label} aria-valuenow={Math.min(item.used, item.l)} aria-valuemin={0} aria-valuemax={item.l}><span style={{ width: `${item.l > 0 ? Math.min(100, item.used / item.l * 100) : 100}%` }} /></div>}
          {item.enabled !== false && <small>{item.l != null && item.l !== -1 && item.l > 0 ? `${Math.max(0, item.l - item.used)} verbleibend` : ""}{item.resetAt ? ` · ${resetText(item.resetAt)}` : ""}</small>}
        </div>)}
        <div className="quota-item"><div className="quota-item-heading"><strong>Gespeicherte Dateien</strong><span>{asMb(storageUsed())} / {unlimited(storageLimit) ? "unbegrenzt" : `${storageLimit} MB`}</span></div>{!unlimited(storageLimit) && <div className="quota-track"><span style={{ width: `${storageLimit > 0 ? Math.min(100, storageUsed() / (storageLimit * 1048576) * 100) : 100}%` }} /></div>}</div></div>
      </details>
    </aside>
    <main className="chat-main" id="chat-main" tabIndex={-1}>
      <header className="chat-heading">
        <button type="button" className="icon-button history-toggle" onClick={() => setHistoryOpen(value => !value)} aria-controls="chat-history" aria-expanded={historyOpen} aria-label={historyOpen ? "Chatverlauf schließen" : "Chatverlauf öffnen"} title="Chatverlauf"><Icon name="panel" /></button>
        <div className="chat-heading-copy"><p className="eyebrow">KI-Chat</p><h1>{current?.title ?? "Übersicht"}</h1></div>
        {current && <details className="chat-menu" ref={actionMenu}>
          <summary className="icon-button" aria-label="Chat-Aktionen" title="Chat-Aktionen"><Icon name="more" /></summary>
          <div className="menu-items">
            <button type="button" onClick={() => { setRename(current.title); openDialog("rename"); }} disabled={busy || !!fileBusy}>Umbenennen</button>
            <button type="button" onClick={exportChat} disabled={!messages.length}>Als Text exportieren</button>
            <button type="button" className="danger-text" onClick={() => openDialog("delete")} disabled={busy || !!fileBusy}>Chat löschen</button>
          </div>
        </details>}
      </header>
      <div className="message-scroll" ref={scrollArea} onScroll={event => { const area = event.currentTarget; follow.current = area.scrollHeight - area.scrollTop - area.clientHeight < 80; }}>
        {!messages.length && !live && <div className="chat-empty">
          <div className="empty-icon"><Icon name="sparkle" size={27} /></div>
          <p className="eyebrow">Dein KI-Arbeitsplatz</p>
          <h2>Was möchtest du heute <em>angehen?</em></h2>
          <p>Stell eine Frage, füge eine Datei hinzu oder starte mit einem Beispiel.</p>
          <div className="examples" aria-label="Beispiele">{examples.map(example => <button type="button" key={example.title} disabled={busy} onClick={() => { changeDraft(draftKey, value => ({ ...value, text: example.prompt })); if (example.icon === "code") updateMode("code"); textarea.current?.focus(); }}>
            <Icon name={example.icon} size={20} /><span><strong>{example.title}</strong><small>{example.detail}</small></span><Icon name="arrow" size={17} />
          </button>)}</div>
        </div>}
        {!!messages.length || live ? <section className="thread" aria-label="Nachrichten">
          {messages.map(message => <article key={message.id} className={`message ${message.role}`}><p className="message-author">{message.role === "user" ? "Du" : "VideoBenDa"}</p><div className="message-body"><MessageBody text={message.content} /></div></article>)}
                    {live && <article className="message assistant"><p className="message-author">VideoBenDa <span>schreibt</span></p><div className="message-body"><MessageBody text={live} /></div></article>}
          {busy && !live && status !== "Dein Bild wird erstellt …" && <article className="message assistant" aria-live="polite"><p className="message-author">VideoBenDa</p><div className="message-body"><TypingIndicator label={status || "Antwort wird erstellt"} /></div></article>}
        {!!attachments.length && <section className="attachments" aria-labelledby="attachments-title"><h2 id="attachments-title">Dateien im Chat</h2><ul>
          {attachments.map(attachment => <li key={attachment.id}>
            <div><Icon name="paperclip" size={17} /><span>{attachment.name}<small>{Math.ceil(attachment.size / 1024)} KB</small></span></div>
            <div className="attachment-actions"><button className="compact" type="button" onClick={() => openDialog({ attachment, action: "preview" })}>Anzeigen</button><button className="compact" type="button" onClick={() => fileAction(attachment)} disabled={!!fileBusy}>{fileBusy === attachment.id ? "Lädt …" : "Herunterladen"}</button><button className="compact danger-text" type="button" onClick={() => openDialog({ attachment, action: "delete" })} disabled={busy || !!fileBusy}>Entfernen</button></div>
            {attachment.name.toLowerCase().endsWith(".py") && <PythonAttachment attachment={attachment} />}
          </li>)}
         </ul></section>}
    </section> : null}
        </div>
      <div className="compose-area">
        {syncError && <div className="notice error action-notice" role="alert"><span>Chat nicht gespeichert: {syncError}</span><button type="button" className="compact" onClick={() => flush().catch(() => {})}>Erneut speichern</button></div>}
        {error && <p className="notice error" role="alert">{error}</p>}
        <div role="status" className={status ? "chat-status" : "sr-only"}>{status}</div>
        <form className="composer" onSubmit={send}>
          {draft.files.length > 0 && <ul className="pending-files" aria-label="Ausgewählte Anhänge">{draft.files.map(item => <li key={item.id}><Icon name="paperclip" size={15} /><span>{item.file.name}</span><button type="button" className="icon-button" disabled={busy} onClick={() => changeDraft(draftKey, value => ({ ...value, files: value.files.filter(file => file.id !== item.id) }))} aria-label={`${item.file.name} aus der Nachricht entfernen`}><Icon name="close" size={15} /></button></li>)}</ul>}
          <label className="sr-only" htmlFor="message-draft">Nachricht</label>
          <textarea id="message-draft" ref={textarea} rows={2} value={draft.text} readOnly={busy} placeholder="Schreib eine Nachricht …" onChange={event => { const text = event.target.value; changeDraft(draftKey, value => ({ ...value, text })); }} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
          <div className="composer-tools">
            {featureAllowed(me, "upload") && <input hidden ref={fileInput} type="file" multiple onChange={event => { addFiles(Array.from(event.target.files ?? [])); event.target.value = ""; }} />}
            {featureAllowed(me, "upload") && <button className="icon-button" type="button" onClick={() => fileInput.current?.click()} disabled={busy} aria-label="Dateien anhängen" title="Dateien anhängen"><Icon name="paperclip" size={19} /></button>}
            {recognition && <button className="icon-button" type="button" onClick={startDictation} disabled={busy} aria-label="Spracheingabe starten" title="Spracheingabe starten"><Icon name="mic" size={19} /></button>}
            {featureAllowed(me, "websearch") && <button type="button" className="tool-button" aria-pressed={web} disabled={busy || !!webQuotaReached} onClick={() => setWeb(value => !value)} aria-label="Websuche" title={webQuotaReached ? "Tageslimit für Websuchen erreicht" : "Websuche"}><Icon name="globe" size={18} /><span>{webQuotaReached ? "Websuche (Limit)" : "Websuche"}</span></button>}
            <button type="button" className="tool-button" onClick={() => openDialog("settings")} disabled={busy} aria-label="Chat-Einstellungen" title="Chat-Einstellungen"><Icon name="settings" size={17} /><span>Einstellungen</span></button>
            {canStop ? <button type="button" className="send-button" onClick={stopAnswer}><Icon name="stop" size={17} /> Stopp</button> : <button className="primary send-button" type="submit" disabled={busy || (!draft.text.trim() && !draft.files.length)}><Icon name="send" size={18} /> Senden</button>}
          </div>
        </form>
        <div className="compose-hint"><span><i className="status-dot" /> KI läuft im Browser</span><span className="keyboard-hint">Enter: senden · „Erstelle ein Bild …“ startet die Bildgenerierung</span></div>
      </div>
    </main>
    {dialog === "settings" && <Dialog title="Chat-Einstellungen" onClose={closeDialog}>
      <div className="form-stack">
        <div className="field"><small className="muted">Das passende KI-Modell wird automatisch ausgewählt.</small></div>
        <fieldset className="field"><legend>Antwortmodus</legend><div className="mode-group">{(["general", "code"] as const).map(item => <button type="button" key={item} aria-pressed={mode === item} onClick={() => updateMode(item)}>{item === "general" ? "Allgemein" : "Code"}</button>)}</div></fieldset>
        <label className="check-field"><input type="checkbox" checked={speak} onChange={event => setSpeak(event.target.checked)} disabled={!speechSupported} /> Antworten vorlesen {speechSupported ? "" : "(nicht verfügbar)"}</label>
        <details className="advanced"><summary>Erweiterte Einstellungen <Icon name="chevron" size={16} /></summary><div className="form-stack">
          <div className="field"><label htmlFor="model-temperature">Kreativität: {numberFormat.format(temperature)}</label><input id="model-temperature" type="range" min="0" max="1.5" step="0.1" value={temperature} onChange={event => setTemperature(Number(event.target.value))} /><small className="muted">Niedriger: gleichmäßigere Antworten. Höher: abwechslungsreichere Antworten.</small></div>
          <div className="field"><label htmlFor="system-prompt">Eigene Anweisung an die KI (optional)</label><textarea id="system-prompt" rows={4} value={systemPrompt} onChange={event => { setSystemPrompt(event.target.value); setMode("custom"); }} /></div>
           </div></details>
        <ChangePassword compact />
        <div className="dialog-actions"><button type="button" className="primary" onClick={closeDialog}>Fertig</button></div>
      </div>
    </Dialog>}
    {dialog === "rename" && current && <Dialog title="Chat umbenennen" onClose={closeDialog}>
      <form className="form-stack" onSubmit={event => { event.preventDefault(); if (!rename.trim()) return; current.title = rename.trim(); save(); refresh(); closeDialog(); }}>
        <div className="field"><label htmlFor="chat-name">Neuer Titel</label><input id="chat-name" autoFocus required maxLength={100} value={rename} onChange={event => setRename(event.target.value)} /></div>
        <div className="dialog-actions"><button type="button" onClick={closeDialog}>Abbrechen</button><button className="primary" disabled={!rename.trim()}>Speichern</button></div>
      </form>
    </Dialog>}
    {dialog === "delete" && current && <Dialog title="Chat löschen?" onClose={closeDialog}>
      <p>„{current.title}“ wird mit allen Nachrichten und Dateien gelöscht. Das lässt sich nicht rückgängig machen.</p>
      <div className="dialog-actions"><button type="button" onClick={closeDialog}>Abbrechen</button><button type="button" className="danger" onClick={removeChat}>Chat löschen</button></div>
    </Dialog>}
    {typeof dialog === "object" && (dialog.action === "preview" ? <Preview attachment={dialog.attachment} onClose={closeDialog} /> : <Dialog title="Datei entfernen?" onClose={closeDialog}>
      <p>„{dialog.attachment.name}“ wird dauerhaft aus diesem Chat entfernt.</p>
      {dialogError && <p className="notice error" role="alert">{dialogError}</p>}
      <div className="dialog-actions"><button type="button" disabled={!!fileBusy} onClick={closeDialog}>Abbrechen</button><button type="button" className="danger" disabled={!!fileBusy} onClick={() => fileAction(dialog.attachment, true)}>{fileBusy ? "Wird entfernt …" : "Datei entfernen"}</button></div>
    </Dialog>)}
  </div>;
}
