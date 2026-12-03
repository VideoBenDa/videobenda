export async function webSearch(q: string): Promise<string> {
  let items: any[] = [];
  try { const r = await fetch("/.netlify/functions/search?q=" + encodeURIComponent(q)); if (r.ok) items = (await r.json()).results; } catch {}
  if (!items.length) { try { const r = await fetch("https://de.wikipedia.org/w/api.php?action=query&list=search&format=json&origin=*&srlimit=4&srsearch=" + encodeURIComponent(q));
    items = (await r.json()).query.search.map((x: any) => ({ title: x.title, snippet: x.snippet.replace(/<[^>]+>/g, ""), url: "https://de.wikipedia.org/wiki/" + encodeURIComponent(x.title) })); } catch {} }
  if (!items.length) throw new Error("Websuche lieferte keine Ergebnisse");
  return `\n[Websuche-Ergebnisse zu "${q}" – nutze sie und nenne die Quellen]\n` + items.map((x, i) => `${i + 1}. ${x.title}: ${x.snippet} (${x.url})`).join("\n");
}
