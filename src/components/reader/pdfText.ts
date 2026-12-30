import type { TextLine, TextRun } from "./inkTypes";

let measureCtx: CanvasRenderingContext2D | null = null;
const widthCache = new Map<string, number>();

const RTL_RE = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LTR_RE = /[A-Za-z\u00C0-\u02B8\u0370-\u03FF\u0400-\u052F\u1E00-\u1FFF]/;

/** Strong-character direction vote for a string (Persian/Arabic/Hebrew vs Latin). */
function contentRtlVotes(text: string): { rtl: number; ltr: number } {
  let rtl = 0;
  let ltr = 0;
  for (const ch of text) {
    if (RTL_RE.test(ch)) rtl++;
    else if (LTR_RE.test(ch)) ltr++;
  }
  return { rtl, ltr };
}

function isRtlRun(str: string, pdfDir: unknown): boolean {
  const votes = contentRtlVotes(str);
  if (votes.rtl || votes.ltr) return votes.rtl > votes.ltr;
  // Fall back to pdf.js only when the run has no strong letters
  return pdfDir === "rtl";
}

function charW(ch: string): number {
  let w = widthCache.get(ch);
  if (w !== undefined) return w;
  if (!measureCtx) {
    measureCtx = document.createElement("canvas").getContext("2d");
    if (measureCtx) measureCtx.font = "100px sans-serif";
  }
  w = measureCtx ? measureCtx.measureText(ch).width / 100 : 0.5;
  if (ch === " ") w = Math.max(w, 0.25);
  w = Math.max(w, 0.05);
  widthCache.set(ch, w);
  return w;
}

interface Acc {
  baseline: number;
  h: number;
  runs: TextRun[];
  rtlVotes: number;
  ltrVotes: number;
  text: string;
}

/**
 * Turns pdf.js text items into straight text lines with per-character x
 * boundaries (estimated proportionally – good enough for snapping).
 * Rotated/vertical text is ignored. Returns [] for scanned PDFs.
 *
 * Direction is inferred primarily from script content (Persian → RTL,
 * English → LTR). pdf.js `item.dir` is only a fallback when the run has
 * no strong letters — many Persian PDFs are incorrectly tagged as LTR.
 */
export function buildTextLines(
  items: any[],
  viewport: { scale: number; transform: number[] },
  Util: { transform: (a: number[], b: number[]) => number[] },
): TextLine[] {
  const acc: Acc[] = [];

  for (const item of items) {
    const str: string | undefined = item?.str;
    if (!str || !str.trim()) continue;
    const tx = Util.transform(viewport.transform, item.transform);
    const fh = Math.hypot(tx[2], tx[3]);
    if (fh < 1 || Math.abs(tx[1]) > fh * 0.05) continue;
    const width = item.width * viewport.scale;
    if (!(width > 0)) continue;

    const left = tx[4];
    const right = left + width;
    const rtl = isRtlRun(str, item.dir);
    const chars = Array.from(str);
    const ws = chars.map(charW);
    const total = ws.reduce((a, b) => a + b, 0) || 1;
    // Always store character boundaries in visual left→right order so
    // selection geometry stays consistent regardless of reading direction.
    const xs: number[] = [];
    if (rtl) {
      // Logical index 0 sits on the right edge; accumulate toward the left.
      let cum = 0;
      const edges: number[] = [right];
      for (let i = 0; i < chars.length; i++) {
        cum += ws[i] || 0;
        edges.push(right - (width * cum) / total);
      }
      // edges are right→left; reverse into left→right visual slots matching
      // logical characters reversed: xs[0]=leftmost, xs[n]=rightmost.
      for (let i = edges.length - 1; i >= 0; i--) xs.push(edges[i]);
    } else {
      let cum = 0;
      for (let i = 0; i <= chars.length; i++) {
        const f = cum / total;
        xs.push(left + width * f);
        cum += ws[i] || 0;
      }
    }

    const baseline = tx[5];
    let line = acc.find((l) => Math.abs(l.baseline - baseline) < Math.max(l.h, fh) * 0.4);
    if (!line) {
      line = { baseline, h: fh, runs: [], rtlVotes: 0, ltrVotes: 0, text: "" };
      acc.push(line);
    }
    line.h = Math.max(line.h, fh);
    const votes = contentRtlVotes(str);
    line.rtlVotes += votes.rtl;
    line.ltrVotes += votes.ltr;
    if (!votes.rtl && !votes.ltr && rtl) line.rtlVotes++;
    line.text += str;
    line.runs.push({ left, right, xs, text: str, rtl });
  }

  acc.sort((a, b) => a.baseline - b.baseline);
  return acc.map((l) => {
    l.runs.sort((a, b) => a.left - b.left);
    const lineRtl =
      l.rtlVotes || l.ltrVotes
        ? l.rtlVotes > l.ltrVotes
        : l.runs.filter((r) => r.rtl).length > l.runs.length / 2;
    return {
      top: l.baseline - l.h * 0.88,
      bottom: l.baseline + l.h * 0.22,
      h: l.h,
      rtl: lineRtl,
      runs: l.runs,
      text: l.text,
    };
  });
}
