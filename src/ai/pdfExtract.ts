import type { PDFDocumentProxy } from "pdfjs-dist";
import type { NormImage, SourcePage } from "./types";

/** Bounded LRU of extracted page text: avoids re-extraction, caps memory (~40 pages). */
const CACHE_MAX = 40;
const cache = new Map<string, string>();

function cacheGet(k: string): string | undefined {
  const v = cache.get(k);
  if (v !== undefined) { cache.delete(k); cache.set(k, v); }
  return v;
}
function cacheSet(k: string, v: string) {
  cache.set(k, v);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
}
export const clearExtractCache = () => cache.clear();
export const extractCacheSize = () => cache.size;

export const MIN_TEXT_CHARS = 25;

export function assemble(items: { str?: string; hasEOL?: boolean; transform?: number[]; height?: number }[]): string {
  let out = "";
  let lastY: number | null = null;
  for (const it of items) {
    if (typeof it.str !== "string") continue;
    const y = it.transform ? it.transform[5] : null;
    if (lastY !== null && y !== null && it.height && Math.abs(lastY - y) > it.height * 1.8 && out && !out.endsWith("\n\n")) out += "\n";
    out += it.str;
    if (it.hasEOL) out += "\n";
    if (y !== null && it.str.trim()) lastY = y;
  }
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/-\n(?=[a-z])/g, "").trim();
}

export async function extractPageText(doc: PDFDocumentProxy, filePath: string, pageNo: number): Promise<string> {
  const key = `${filePath}\u0000${pageNo}`;
  const hit = cacheGet(key);
  if (hit !== undefined) return hit;
  const page = await doc.getPage(pageNo);
  try {
    const content = await page.getTextContent();
    const text = assemble(content.items as any[]);
    cacheSet(key, text);
    return text;
  } finally {
    page.cleanup();
  }
}

export const hasUsableText = (t: string) => t.replace(/\s/g, "").length >= MIN_TEXT_CHARS;

export interface ExtractOptions { signal?: AbortSignal; onProgress?: (done: number, total: number) => void }

/** Text only. Pages are extracted sequentially (pdf.js works in its own worker). */
export async function extractPages(doc: PDFDocumentProxy, filePath: string, pages: number[], opt: ExtractOptions = {}): Promise<SourcePage[]> {
  const out: SourcePage[] = [];
  for (let i = 0; i < pages.length; i++) {
    if (opt.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    out.push({ page: pages[i], text: await extractPageText(doc, filePath, pages[i]) });
    opt.onProgress?.(i + 1, pages.length);
    if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0)); // yield to the UI
  }
  return out;
}

/**
 * Render ONE page to a bounded-size JPEG for providers with image input.
 * Only used for pages without a text layer, or when the user asks for visual
 * understanding. The canvas is released immediately.
 */
async function renderExistingPage(page: Awaited<ReturnType<PDFDocumentProxy["getPage"]>>, opt: { maxDim?: number; quality?: number } = {}): Promise<NormImage> {
  const maxDim = opt.maxDim ?? 1400;
  const canvas = document.createElement("canvas");
  try {
    const base = page.getViewport({ scale: 1 });
    const pageWidth = Math.round(base.width);
    const pageHeight = Math.round(base.height);
    const scale = Math.min(2, maxDim / Math.max(base.width, base.height));
    const vp = page.getViewport({ scale });
    canvas.width = Math.max(1, Math.floor(vp.width));
    canvas.height = Math.max(1, Math.floor(vp.height));
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Could not create a canvas for the PDF page.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas } as any).promise;
    const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("encode failed"))), "image/jpeg", opt.quality ?? 0.8));
    const dataUrl: string = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
    return { mime: "image/jpeg", data: dataUrl.slice(dataUrl.indexOf(",") + 1), pageWidth, pageHeight };
  } finally {
    // Release the raster surface immediately; otherwise large page ranges can
    // pin multiple full-resolution canvases in renderer memory.
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function renderPageImage(doc: PDFDocumentProxy, pageNo: number, opt: { maxDim?: number; quality?: number } = {}): Promise<NormImage> {
  const page = await doc.getPage(pageNo);
  try { return await renderExistingPage(page, opt); }
  finally { page.cleanup(); }
}

/**
 * Optimized AI Bridge capture: extract searchable text and render the page from
 * one PDFPageProxy instead of fetching/initializing the same page twice.
 */
export async function capturePageForBridge(
  doc: PDFDocumentProxy,
  filePath: string,
  pageNo: number,
  opt: { maxDim?: number; quality?: number } = {},
): Promise<{ text: string; image: NormImage }> {
  const key = `${filePath}\u0000${pageNo}`;
  const page = await doc.getPage(pageNo);
  try {
    let text = cacheGet(key);
    if (text === undefined) {
      const content = await page.getTextContent();
      text = assemble(content.items as any[]);
      cacheSet(key, text);
    }
    const image = await renderExistingPage(page, opt);
    return { text, image };
  } finally {
    page.cleanup();
  }
}

/** Parse "3", "3-5", "1,4,7-9" into a sorted unique list within 1..max. */
export function parsePageSpec(spec: string, max: number): { pages: number[]; error?: string } {
  const set = new Set<number>();
  for (const part of spec.split(/[,،;\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d+)(?:[-–](\d+))?$/);
    if (!m) return { pages: [], error: `"${part}" is not a page or range.` };
    const a = parseInt(m[1], 10), b = m[2] ? parseInt(m[2], 10) : a;
    if (a < 1 || b < a || b > max) return { pages: [], error: `Pages must be between 1 and ${max}.` };
    for (let p = a; p <= b; p++) set.add(p);
    if (set.size > 400) return { pages: [], error: "Too many pages selected." };
  }
  return { pages: [...set].sort((x, y) => x - y) };
}
