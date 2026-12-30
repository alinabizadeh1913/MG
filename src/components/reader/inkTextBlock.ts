import type { Stroke, Box } from "./inkTypes";

/* ======================================================================
 * TEXT BLOCKS (the "T" tool)
 *
 * A text element is a normal Stroke with tool "text":
 *   points = [[x, y], [x + fontSize, y]]   (stored space)
 *     - the FIRST point is the top-left corner of the text box
 *     - the SECOND point only encodes the font size: because it is mapped
 *       through the same coordinate mapper as every other point, the font
 *       size follows page zoom / canvas zoom / resize-handle scaling
 *       exactly like the rest of the ink (on screen: fontPx = |x1 - x0|)
 *   text   = the content ("\n" separates lines)
 *   bold / italic / underline = style flags (applied to the whole block)
 *
 * Layout is shared by the canvas renderer, the hit-testing/bounds code, the
 * on-canvas <textarea> editor and the PDF export, so what you type is what
 * gets drawn, pixel for pixel.
 * ==================================================================== */

/** Latin glyphs come from Space Grotesk, Persian/Arabic glyphs from Vazirmatn. */
export const TEXT_FONT_STACK =
  '"Vazirmatn", "Space Grotesk", "Segoe UI", Tahoma, Arial, sans-serif';

export const TEXT_LINE_HEIGHT = 1.5;
/** Font sizes offered by the toolbar: 8 → 36 px, step 2. */
export const TEXT_SIZES: number[] = Array.from({ length: 15 }, (_, i) => 8 + i * 2);
export const DEFAULT_TEXT_SIZE = 18;
export const MIN_TEXT_PX = 4;

const RTL_RE = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LTR_RE = /[A-Za-z\u00C0-\u02B8\u0370-\u03FF\u0400-\u052F\u1E00-\u1FFF]/;

/**
 * Paragraph direction of a whole text block = direction of its first strong
 * character (Persian/Arabic/Hebrew → RTL, Latin/Greek/Cyrillic → LTR).
 */
export function detectRtl(text: string): boolean {
  // First strong character decides paragraph direction (Unicode BiDi base).
  // If the first letters are neutral/digits, fall back to a majority vote so
  // Persian blocks that open with "1." or Latin acronyms still render RTL.
  for (const ch of text) {
    if (RTL_RE.test(ch)) return true;
    if (LTR_RE.test(ch)) {
      let rtl = 0, ltr = 0;
      for (const c of text) {
        if (RTL_RE.test(c)) rtl++;
        else if (LTR_RE.test(c)) ltr++;
      }
      // Only flip to RTL when Persian/Arabic clearly dominates the block.
      return rtl > ltr * 1.2;
    }
  }
  return false;
}

export function fontPxOf(p: number[]): number {
  return Math.max(MIN_TEXT_PX, Math.abs((p[2] ?? p[0]) - p[0]));
}

export function fontString(fs: number, bold: boolean, italic: boolean): string {
  return `${italic ? "italic " : ""}${bold ? 700 : 400} ${fs}px ${TEXT_FONT_STACK}`;
}

export interface TextLayout {
  lines: { t: string; w: number }[];
  /** block width incl. a little slack for the caret */
  w: number;
  h: number;
  lh: number;
  rtl: boolean;
  /** distance from the top of a line box to its baseline */
  base: number;
}

let measureCtx: CanvasRenderingContext2D | null = null;
function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (measureCtx) return measureCtx;
  if (typeof document === "undefined") return null;
  measureCtx = document.createElement("canvas").getContext("2d");
  return measureCtx;
}

const layoutCache = new Map<string, TextLayout>();
let layoutCacheChars = 0;

export function clearTextLayoutCache() {
  layoutCache.clear();
  layoutCacheChars = 0;
}

export function layoutText(
  text: string,
  fs: number,
  bold: boolean,
  italic: boolean,
): TextLayout {
  const fsq = Math.round(fs * 10) / 10;
  const key = `${fsq}|${bold ? 1 : 0}${italic ? 1 : 0}|${text}`;
  const hit = layoutCache.get(key);
  if (hit) return hit;

  const ctx = getMeasureCtx();
  const raw = text.split("\n");
  const lh = Math.round(fsq * TEXT_LINE_HEIGHT * 100) / 100;
  let asc = fsq * 0.95;
  let desc = fsq * 0.25;
  const lines = raw.map((t) => ({ t, w: 0 }));
  if (ctx) {
    ctx.font = fontString(fsq, bold, italic);
    for (const ln of lines) ln.w = ln.t ? ctx.measureText(ln.t).width : 0;
    const m = ctx.measureText("Hg\u0628");
    if (typeof m.fontBoundingBoxAscent === "number") {
      asc = m.fontBoundingBoxAscent;
      desc = m.fontBoundingBoxDescent;
    }
  } else {
    for (const ln of lines) ln.w = ln.t.length * fsq * 0.55;
  }
  const maxW = lines.reduce((a, l) => Math.max(a, l.w), 0);
  const L: TextLayout = {
    lines,
    w: Math.max(fsq, Math.ceil(maxW + fsq * 0.35)),
    h: lines.length * lh,
    lh,
    rtl: detectRtl(text),
    base: (lh - (asc + desc)) / 2 + asc,
  };
  // bounded memory: at most 400 entries / ~150k characters of cached text
  if (layoutCache.size > 400 || layoutCacheChars > 150000) clearTextLayoutCache();
  layoutCache.set(key, L);
  layoutCacheChars += key.length;
  return L;
}

/** Box of a text stroke given its SCREEN-space points. */
export function textBox(s: Stroke, p: number[]): Box {
  const L = layoutText(s.text ?? "", fontPxOf(p), !!s.bold, !!s.italic);
  return { x: p[0], y: p[1], w: L.w, h: L.h };
}

/** Draws a text stroke from its SCREEN-space points. */
export function drawTextBlock(
  ctx: CanvasRenderingContext2D,
  s: Stroke,
  p: number[],
) {
  const text = s.text ?? "";
  if (!text) return;
  const fs = fontPxOf(p);
  const L = layoutText(text, fs, !!s.bold, !!s.italic);
  const x = p[0];
  const y = p[1];
  ctx.font = fontString(Math.round(fs * 10) / 10, !!s.bold, !!s.italic);
  ctx.fillStyle = s.color;
  ctx.textBaseline = "alphabetic";
  ctx.direction = L.rtl ? "rtl" : "ltr";
  ctx.textAlign = L.rtl ? "right" : "left";
  const ax = L.rtl ? x + L.w : x;
  const thick = Math.max(1, fs / 15);
  for (let i = 0; i < L.lines.length; i++) {
    const ln = L.lines[i];
    const by = y + i * L.lh + L.base;
    if (ln.t) ctx.fillText(ln.t, ax, by);
    if (s.underline && ln.w > 0) {
      const ux = L.rtl ? ax - ln.w : ax;
      ctx.fillRect(ux, by + Math.max(1.5, fs * 0.1), ln.w, thick);
    }
  }
}

/** Renders a text stroke to its own canvas (used by the PDF export). */
export function renderTextToCanvas(
  s: Stroke,
  fsPx: number,
): { canvas: HTMLCanvasElement; w: number; h: number } | null {
  if (typeof document === "undefined") return null;
  const text = s.text ?? "";
  if (!text.trim()) return null;
  const L = layoutText(text, fsPx, !!s.bold, !!s.italic);
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(L.w));
  c.height = Math.max(1, Math.ceil(L.h));
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  drawTextBlock(ctx, s, [0, 0, fsPx, 0]);
  return { canvas: c, w: L.w, h: L.h };
}

let fontsPromise: Promise<unknown> | null = null;
let fontsReady = false;
/**
 * Makes sure the @font-face files are really loaded (canvas never waits for
 * them), then calls `onReady` so the page can be repainted with the right
 * glyphs and metrics. Once the fonts are ready this is a no-op, so canvases
 * that mount later (PDF pages while scrolling) never repaint for nothing.
 */
export function ensureTextFonts(onReady?: () => void) {
  if (typeof document === "undefined" || !document.fonts) return;
  if (fontsReady) return;
  if (!fontsPromise) {
    const faces = [
      '400 16px "Space Grotesk"',
      '700 16px "Space Grotesk"',
      '400 16px "Vazirmatn"',
      '700 16px "Vazirmatn"',
    ];
    fontsPromise = Promise.all(
      faces.map((f) => document.fonts.load(f, "Aa\u06F1\u0628\u067E")),
    )
      .catch(() => {})
      .then(() => {
        fontsReady = true;
        clearTextLayoutCache();
      });
  }
  void fontsPromise.then(() => onReady?.());
}

/** Resolves once the text fonts are loaded (used before rasterising for export). */
export function whenTextFontsReady(): Promise<void> {
  return new Promise((res) => {
    if (typeof document === "undefined" || !document.fonts) return res();
    ensureTextFonts();
    (fontsPromise ?? Promise.resolve()).then(() => res());
  });
}
