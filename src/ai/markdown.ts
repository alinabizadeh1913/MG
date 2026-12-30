/** Small, dependency-free Markdown subset parser for lessons. Output is data; the
 *  React layer renders it as elements (never dangerouslySetInnerHTML). */

export type Inline =
  | { t: "text"; v: string }
  | { t: "b" | "i" | "code" | "math"; v: string };

export type CalloutKind = "note" | "important" | "definition" | "example" | "warning" | "takeaways";

export type Block =
  | { t: "h"; level: 1 | 2 | 3 | 4; text: string }
  | { t: "p"; text: string }
  | { t: "ul" | "ol"; items: string[]; start?: number }
  | { t: "quote"; text: string; kind?: CalloutKind }
  | { t: "code"; lang: string; text: string }
  | { t: "math"; text: string }
  | { t: "table"; head: string[]; rows: string[][]; align: ("l" | "c" | "r" | null)[] }
  | { t: "hr" };

const CALLOUT: [RegExp, CalloutKind][] = [
  [/^\*{0,2}(note|نکته)\s*[:：]\*{0,2}\s*/i, "note"],
  [/^\*{0,2}(important|مهم)\s*[:：]\*{0,2}\s*/i, "important"],
  [/^\*{0,2}(definition|تعریف)\s*[:：]\*{0,2}\s*/i, "definition"],
  [/^\*{0,2}(example|مثال)\s*[:：]\*{0,2}\s*/i, "example"],
  [/^\*{0,2}(warning|هشدار)\s*[:：]\*{0,2}\s*/i, "warning"],
  [/^\*{0,2}(key takeaways?|نکات کلیدی)\s*[:：]\*{0,2}\s*/i, "takeaways"],
];

const splitRow = (l: string) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
const isSep = (l: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l) && l.includes("-");

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const fence = line.match(/^\s*(`{3,}|~{3,})\s*([\w+-]*)/);
    if (fence) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) buf.push(lines[i++]);
      i++; // closing fence (or EOF while streaming)
      out.push({ t: "code", lang: fence[2] || "", text: buf.join("\n") });
      continue;
    }
    if (/^\s*\$\$/.test(line)) {
      let buf = line.trim().slice(2);
      if (buf.includes("$$")) { out.push({ t: "math", text: buf.slice(0, buf.indexOf("$$")).trim() }); i++; continue; }
      i++;
      const parts = [buf];
      while (i < lines.length && !lines[i].includes("$$")) parts.push(lines[i++]);
      if (i < lines.length) parts.push(lines[i].slice(0, lines[i].indexOf("$$")));
      i++;
      out.push({ t: "math", text: parts.join("\n").trim() });
      continue;
    }
    const h = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) { out.push({ t: "h", level: Math.min(4, h[1].length) as 1 | 2 | 3 | 4, text: h[2] }); i++; continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push({ t: "hr" }); i++; continue; }
    if (line.includes("|") && i + 1 < lines.length && isSep(lines[i + 1])) {
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map((c) => (c.startsWith(":") && c.endsWith(":") ? "c" : c.endsWith(":") ? "r" : c.startsWith(":") ? "l" : null)) as ("l" | "c" | "r" | null)[];
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) rows.push(splitRow(lines[i++]));
      out.push({ t: "table", head, rows, align });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ""));
      let text = buf.join("\n").trim();
      let kind: CalloutKind | undefined;
      for (const [rx, k] of CALLOUT) { const m = text.match(rx); if (m) { kind = k; text = text.replace(rx, ""); break; } }
      out.push({ t: "quote", text, kind });
      continue;
    }
    const ul = line.match(/^\s*[-*+•]\s+(.*)$/);
    const ol = line.match(/^\s*(\d{1,3})[.)]\s+(.*)$/);
    if (ul || ol) {
      const ordered = !!ol;
      const start = ol ? parseInt(ol[1], 10) : undefined;
      const items: string[] = [];
      while (i < lines.length) {
        const l = lines[i];
        const mu = l.match(/^\s*[-*+•]\s+(.*)$/), mo = l.match(/^\s*\d{1,3}[.)]\s+(.*)$/);
        if (ordered ? mo : mu) { items.push((ordered ? mo![1] : mu![1]).trim()); i++; }
        else if (l.trim() && /^\s{2,}\S/.test(l) && items.length) { items[items.length - 1] += " " + l.trim(); i++; }
        else break;
      }
      out.push({ t: ordered ? "ol" : "ul", items, start });
      continue;
    }
    const buf: string[] = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !/^\s*(#{1,6}\s|>|[-*+•]\s|\d{1,3}[.)]\s|```|~~~|\$\$)/.test(lines[i]) && !(lines[i].includes("|") && i + 1 < lines.length && isSep(lines[i + 1]))) buf.push(lines[i++].trim());
    out.push({ t: "p", text: buf.join(" ") });
  }
  return out;
}

const INLINE = /(`[^`\n]+`)|(\$[^$\n]+\$)|(\*\*[^*\n]+\*\*|__[^_\n]+__)|(\*[^*\s][^*\n]*\*|_[^_\s][^_\n]*_)/;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let rest = text;
  for (let guard = 0; rest && guard < 2000; guard++) {
    const m = INLINE.exec(rest);
    if (!m) { out.push({ t: "text", v: rest }); break; }
    if (m.index > 0) out.push({ t: "text", v: rest.slice(0, m.index) });
    const tok = m[0];
    if (m[1]) out.push({ t: "code", v: tok.slice(1, -1) });
    else if (m[2]) {
      const inner = tok.slice(1, -1);
      // "$5 and $10" is money, not math
      if (/^\s|\s$/.test(inner) || /^\d/.test(inner) && !/[\\^_{}=+\-*/]/.test(inner)) out.push({ t: "text", v: tok });
      else out.push({ t: "math", v: inner });
    } else if (m[3]) out.push({ t: "b", v: tok.slice(2, -2) });
    else out.push({ t: "i", v: tok.slice(1, -1) });
    rest = rest.slice(m.index + tok.length);
  }
  // merge adjacent text
  return out.reduce<Inline[]>((acc, x) => {
    const l = acc[acc.length - 1];
    if (l && l.t === "text" && x.t === "text") l.v += x.v; else acc.push(x);
    return acc;
  }, []);
}

/* ---------------------------- LaTeX -> readable ---------------------------- */

const SUP: Record<string, string> = { "0":"⁰","1":"¹","2":"²","3":"³","4":"⁴","5":"⁵","6":"⁶","7":"⁷","8":"⁸","9":"⁹","+":"⁺","-":"⁻","=":"⁼","(":"⁽",")":"⁾",n:"ⁿ",i:"ⁱ",x:"ˣ",y:"ʸ",a:"ᵃ",b:"ᵇ",c:"ᶜ",d:"ᵈ",e:"ᵉ",k:"ᵏ",m:"ᵐ",t:"ᵗ" };
const SUB: Record<string, string> = { "0":"₀","1":"₁","2":"₂","3":"₃","4":"₄","5":"₅","6":"₆","7":"₇","8":"₈","9":"₉","+":"₊","-":"₋","=":"₌","(":"₍",")":"₎",a:"ₐ",e:"ₑ",i:"ᵢ",j:"ⱼ",k:"ₖ",m:"ₘ",n:"ₙ",o:"ₒ",x:"ₓ",t:"ₜ" };
const SYMBOLS: Record<string, string> = {
  alpha:"α",beta:"β",gamma:"γ",delta:"δ",epsilon:"ε",varepsilon:"ε",zeta:"ζ",eta:"η",theta:"θ",iota:"ι",kappa:"κ",lambda:"λ",mu:"μ",nu:"ν",xi:"ξ",pi:"π",rho:"ρ",sigma:"σ",tau:"τ",phi:"φ",varphi:"φ",chi:"χ",psi:"ψ",omega:"ω",
  Gamma:"Γ",Delta:"Δ",Theta:"Θ",Lambda:"Λ",Xi:"Ξ",Pi:"Π",Sigma:"Σ",Phi:"Φ",Psi:"Ψ",Omega:"Ω",
  times:"×",cdot:"·",div:"÷",pm:"±",mp:"∓",leq:"≤",le:"≤",geq:"≥",ge:"≥",neq:"≠",ne:"≠",approx:"≈",equiv:"≡",sim:"∼",propto:"∝",
  to:"→",rightarrow:"→",leftarrow:"←",Rightarrow:"⇒",Leftarrow:"⇐",leftrightarrow:"↔",Leftrightarrow:"⇔",mapsto:"↦",
  infty:"∞",partial:"∂",nabla:"∇",sum:"∑",prod:"∏",int:"∫",oint:"∮",sqrt:"√",in:"∈",notin:"∉",subset:"⊂",subseteq:"⊆",supset:"⊃",cup:"∪",cap:"∩",emptyset:"∅",forall:"∀",exists:"∃",neg:"¬",land:"∧",lor:"∨",ldots:"…",cdots:"⋯",degree:"°",circ:"∘",angle:"∠",perp:"⊥",parallel:"∥",therefore:"∴",because:"∵",hbar:"ħ",ell:"ℓ",Re:"ℜ",Im:"ℑ",
  mathbb:"",mathbf:"",mathrm:"",mathit:"",mathcal:"",boldsymbol:"",left:"",right:"",quad:" ",qquad:"  ",",":" ",";":" ","!":"",
};

function mapScript(s: string, map: Record<string, string>, mark: string): string {
  const mapped = [...s].map((c) => map[c]);
  return mapped.every(Boolean) ? mapped.join("") : `${mark}(${s})`;
}

function group(src: string, i: number): [string, number] {
  if (src[i] === "{") {
    let d = 0, j = i;
    for (; j < src.length; j++) { if (src[j] === "{") d++; else if (src[j] === "}") { d--; if (d === 0) break; } }
    return [src.slice(i + 1, j), j + 1];
  }
  return [src[i] ?? "", i + 1];
}

export function texToUnicode(tex: string, depth = 0): string {
  if (depth > 6) return tex;
  let s = "", i = 0;
  while (i < tex.length) {
    const c = tex[i];
    if (c === "\\") {
      const m = /^\\([A-Za-z]+|.)/.exec(tex.slice(i));
      if (!m) { i++; continue; }
      const cmd = m[1];
      i += m[0].length;
      if (cmd === "frac" || cmd === "dfrac") {
        const [a, ia] = group(tex, i); const [b, ib] = group(tex, ia); i = ib;
        const A = texToUnicode(a, depth + 1), B = texToUnicode(b, depth + 1);
        s += `${A.length > 1 && /[+\-\s]/.test(A) ? `(${A})` : A}⁄${B.length > 1 && /[+\-\s]/.test(B) ? `(${B})` : B}`;
      } else if (cmd === "sqrt") {
        const [a, ia] = group(tex, i); i = ia; const A = texToUnicode(a, depth + 1);
        s += `√${A.length > 1 ? `(${A})` : A}`;
      } else if (cmd === "text" || cmd === "mathrm" || cmd === "operatorname" || cmd === "mathbf" || cmd === "mathit" || cmd === "mathbb" || cmd === "mathcal" || cmd === "boldsymbol") {
        const [a, ia] = group(tex, i); i = ia; s += texToUnicode(a, depth + 1);
      } else if (cmd in SYMBOLS) s += SYMBOLS[cmd];
      else if (/^[a-z]+$/i.test(cmd)) s += cmd; // sin, cos, log, lim…
      else s += cmd; // escaped char like \% \{
    } else if (c === "^" || c === "_") {
      const [a, ia] = group(tex, i + 1); i = ia;
      const inner = texToUnicode(a, depth + 1);
      s += c === "^" ? mapScript(inner, SUP, "^") : mapScript(inner, SUB, "_");
    } else if (c === "{" || c === "}") i++;
    else { s += c; i++; }
  }
  return s.replace(/\s+/g, " ").trim();
}

/** direction of a text run for dir="auto"-like decisions in tests/UI */
export function isRtlText(s: string): boolean {
  const m = s.match(/[\p{L}]/u);
  return !!m && /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(m[0]);
}
