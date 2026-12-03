import { useMemo, useState } from "react";

const KEYWORDS = new Set([
  "def", "class", "return", "if", "elif", "else", "for", "while", "try", "except",
  "finally", "with", "as", "import", "from", "in", "is", "not", "and", "or",
  "None", "True", "False", "lambda", "yield", "global", "nonlocal", "pass",
  "break", "continue", "raise", "assert", "del", "async", "await", "match", "case"
]);

type Seg = { t: string; c: string };

const TOKEN_RE =
  /("""[\s\S]*?"""|'''[\s\S]*?'''|#[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|@[A-Za-z_]\w*|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b|\s+|[^\s])/g;

function tokenize(src: string): Seg[] {
  const out: Seg[] = [];
  let m: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(src))) {
    const s = m[0];
    let c = "py-plain";
    if (s.startsWith("#")) c = "py-comment";
    else if (s.startsWith('"') || s.startsWith("'")) c = "py-string";
    else if (s.startsWith("@")) c = "py-decorator";
    else if (/^\d/.test(s)) c = "py-number";
    else if (KEYWORDS.has(s)) c = "py-keyword";
    else if (/^[A-Za-z_]/.test(s)) c = "py-name";
    out.push({ t: s, c });
  }
  return out;
}

function toLines(src: string): Seg[][] {
  const lines: Seg[][] = [[]];
  for (const seg of tokenize(src)) {
    const parts = seg.t.split("\n");
    parts.forEach((p, i) => {
      if (i > 0) lines.push([]);
      if (p) lines[lines.length - 1].push({ t: p, c: seg.c });
    });
  }
  return lines;
}

export default function PythonPreview({ code, name }: { code: string; name?: string }) {
  const [open, setOpen] = useState(true);
  const [copied, setCopied] = useState(false);
  const lines = useMemo(() => toLines(code), [code]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* Clipboard nicht verfügbar */
    }
  }

  return (
    <div className="py-preview">
      <div className="py-head">
        <button className="py-toggle" onClick={() => setOpen((v) => !v)} type="button">
          {open ? "▾" : "▸"} {name || "script.py"}
        </button>
        <span className="py-meta">{lines.length} Zeilen</span>
        <button className="py-copy" onClick={copy} type="button">
          {copied ? "Kopiert" : "Kopieren"}
        </button>
      </div>
      {open && (
        <pre className="py-code">
          {lines.map((ln, i) => (
            <div className="py-line" key={i}>
              <span className="py-ln">{i + 1}</span>
              <code>
                {ln.map((s, j) => (
                  <span key={j} className={s.c}>
                    {s.t}
                  </span>
                ))}
              </code>
            </div>
          ))}
        </pre>
      )}
    </div>
  );
}

