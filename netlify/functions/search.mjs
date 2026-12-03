// Websuche-Proxy (DuckDuckGo HTML). Kostenlos, kein API-Key. Laeuft als Netlify Function.
export default async (req) => {
  const q = new URL(req.url).searchParams.get("q");
  if (!q || q.length > 200) return Response.json({ results: [] }, { status: 400 });
  try {
    const h = await (await fetch("https://html.duckduckgo.com/html/?q=" + encodeURIComponent(q), { headers: { "User-Agent": "Mozilla/5.0" } })).text(), out = [];
    const strip = s => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").trim();
    const re = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>(.*?)<\/a>/g; let m;
    while ((m = re.exec(h)) && out.length < 5) { let u = m[1]; const d = /uddg=([^&]+)/.exec(u); if (d) u = decodeURIComponent(d[1]); out.push({ title: strip(m[2]), snippet: strip(m[3]), url: u }); }
    return Response.json({ results: out });
  } catch { return Response.json({ results: [] }); }
};
