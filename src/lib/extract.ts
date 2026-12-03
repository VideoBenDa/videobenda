import * as pdfjs from "pdfjs-dist"; import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import mammoth from "mammoth/mammoth.browser"; import * as XLSX from "xlsx"; import { createWorker } from "tesseract.js";
pdfjs.GlobalWorkerOptions.workerSrc = worker;
const cut = (s: string) => s.slice(0, 6000);
// Liest Dateiinhalt fuer die KI. Bilder: Vision-Modell -> Data-URL, sonst OCR (tesseract.js).
export async function extract(f: File, vision: boolean): Promise<{ text: string; img?: string }> {
  const ext = f.name.split(".").pop()!.toLowerCase(), head = `\n[Datei ${f.name}]\n`;
  try {
    if (ext === "txt" || ext === "csv") return { text: head + cut(await f.text()) };
    if (ext === "pdf") { const d = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise; let t = "";
      for (let i = 1; i <= Math.min(d.numPages, 30); i++) t += (await (await d.getPage(i)).getTextContent()).items.map((x: any) => x.str).join(" ") + "\n"; return { text: head + cut(t) }; }
    if (ext === "docx") return { text: head + cut((await mammoth.extractRawText({ arrayBuffer: await f.arrayBuffer() })).value) };
    if (ext === "xlsx") { const w = XLSX.read(await f.arrayBuffer()); return { text: head + cut(w.SheetNames.map(n => `# ${n}\n` + XLSX.utils.sheet_to_csv(w.Sheets[n])).join("\n")) }; }
    if (vision) return { text: head + "(Bild angehängt)", img: await new Promise<string>(r => { const fr = new FileReader(); fr.onload = () => r(fr.result as string); fr.readAsDataURL(f); }) };
    const w = await createWorker("deu+eng"); const { data } = await w.recognize(f); await w.terminate(); return { text: head + "(Text per OCR erkannt)\n" + cut(data.text) };
  } catch (e: any) { return { text: head + `(Auslesen fehlgeschlagen: ${e.message})` }; }
}
