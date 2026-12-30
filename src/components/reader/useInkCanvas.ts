"use client";

import { getKeyCode } from "@/lib/keys";
import { useShortcuts } from "@/providers/ShortcutProvider";
import { subscribeDpr, inkDpr } from "@/lib/dpr";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTool } from "@/providers/ToolProvider";
import { useContextMenu } from "@/providers/ContextMenuProvider";
import { saveDrawing, loadDrawing } from "@/db";
import {
  undoMarks,
  redoMarks,
  undoClearGroup,
  redoClearGroup,
  getActiveClearGroup,
  newGroupId,
} from "@/lib/clearHistory";
import {
  Undo2,
  Redo2,
  Trash2,
  Copy,
  Scissors,
  ClipboardPaste,
  Pencil,
  LayoutPanelLeft,
  Eraser,
} from "lucide-react";
import {
  anchorPoint,
  cornerBox,
  elementBounds,
  eraseGeometry,
  findNearestAnchor,
  flatten,
  getHandles,
  HANDLE_CURSOR,
  hitStroke,
  inflate,
  isBindable,
  kindOf,
  resizeFn,
  rnd,
  snap45,
  strokeInRect,
  uid,
  unionBoxes,
  type Mapper,
} from "./inkGeometry";
import {
  ACCENT,
  ACCENT_FILL,
  drawAnchorHints,
  drawEraserRing,
  drawMarquee,
  drawSelectionUI,
  paintStroke,
  getStrokeImage,
  tracePen,
  tracePenFrom,
  type SelInfo,
} from "./inkRender";
import { highlightRects, selectionRects, selectedCharacterIndexes, selectedTextFromRects } from "./inkText";
import {
  TEXT_FONT_STACK,
  ensureTextFonts,
  fontPxOf,
  layoutText,
  fontString,
} from "./inkTextBlock";
import { PointFilter, filterFor } from "./inkFilter";
import type { PenCursorState } from "./useSoftPenCursor";
import type {
  Anchor,
  Binding,
  Box,
  HandleId,
  Stroke,
  TextLine,
} from "./inkTypes";

export type { Stroke } from "./inkTypes";

type Kind = "margin" | "pdf";

interface Options {
  kind: Kind;
  filePath: string;
  page: number;
  toStored: Mapper;
  toScreen: Mapper;
  textLines?: TextLine[];
  onDeletePage?: () => void;
}

/**
 * Persisting = JSON.stringify of the page + SQLite UPDATE + whole-DB export + IPC.
 * That is a synchronous hitch on the UI thread, so it must never land right
 * when the user resumes writing (Persian handwriting pauses ~0.5-1 s between
 * words/dots). Wait for a REAL idle gap instead.
 */
const SAVE_DELAY_MS = 1500;
/** How long after the last ink input the app still counts as "inking". */
const INK_IDLE_MS = 1500;
/**
 * Samples closer than this to the previous kept one are dropped (they are still
 * fed to the noise filter). The quadratic B-spline + One-Euro smoothing makes
 * sub-half-pixel detail invisible, but it used to keep ~2x as many points as
 * needed, which made every long stroke slower to draw, save and repaint.
 */
const MIN_DIST2 = 0.5 * 0.5;
/**
 * LIVE STROKE RENDERING (the fix for "pen gets heavy on big canvases").
 * Re-stroking the WHOLE in-progress path (and clearing its whole bounding box)
 * on every frame is O(length of stroke): on a 3440x1440 canvas a long line or a
 * scribble costs more and more with every sample until the pen stutters.
 * Now only the newest LIVE_WINDOW samples are re-stroked per frame; once the
 * live part grows past BAKE_AFTER samples, the older part is stroked ONCE onto
 * an off-screen "frozen" canvas. Per-frame cost is therefore constant.
 * Strokes shorter than BAKE_AFTER samples (letters, words) never bake and are
 * drawn exactly as before. The committed stroke is still painted as ONE path
 * at pen-up, so the final ink is unchanged.
 */
const LIVE_WINDOW = 48;
const BAKE_AFTER = LIVE_WINDOW * 2;
/** Only fully opaque colours may be baked in chunks (alpha would show seams). */
const OPAQUE_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
/** Frozen canvas is released this long after its last use (keeps RAM low). */
const FROZEN_TTL_MS = 5000;
/** A pending save is never deferred longer than this because of pen activity. */
const MAX_SAVE_DEFER_MS = 20000;
/** Low-latency presentation for the ink canvases (set false if tearing is ever seen). */
const LOW_LATENCY_CANVAS = true;
/**
 * `pointerrawupdate` fires at the device rate (200-1000 Hz) and, as soon as a
 * listener exists, wakes the main thread for EVERY mouse/pen move even while
 * merely hovering. `getCoalescedEvents()` on the frame-aligned pointermove
 * already carries exactly the same samples, so drawing once per frame gives the
 * same ink with 3-5x fewer canvas flushes and no idle wake-ups.
 * Flip to true only to experiment.
 */
const USE_RAW_PEN = false;
const RAW_SUPPORTED =
  USE_RAW_PEN && typeof window !== "undefined" && "onpointerrawupdate" in window;
/** Timestamp of the last ink input; background saves are deferred while inking. */
function markInking() {
  if (typeof window !== "undefined")
    (window as any).__margynInkTs = performance.now();
}
const isInkingNow = () =>
  typeof window !== "undefined" &&
  performance.now() - ((window as any).__margynInkTs ?? -1e9) < INK_IDLE_MS;
const MAX_HISTORY = 100;
/**
 * Predicted samples are only a hint for the last few milliseconds. Every one
 * that is wrong makes the tip visibly wobble when it is replaced by the real
 * sample, so keep few of them (pen/touch only - a mouse is not predicted).
 */
const MAX_PREDICTED = 2;
const PREDICT_TTL_MS = 40;
/** DOMHighResTimeStamp of an event (synthetic / fake events may not carry one). */
const evT = (ev: { timeStamp?: number } | null | undefined) =>
  typeof ev?.timeStamp === "number" ? ev.timeStamp : performance.now();

/** Tools that need continuous hover feedback (cursor updates / overlay rings / anchor hints). */
const HOVER_TOOLS = new Set(["select", "arrow", "eraser"]);

/** history-cache keys of canvases that are currently mounted */
const mountedHistoryKeys = new Set<string>();

const globalHistoryCache = new Map<
  string,
  { past: Stroke[][]; future: Stroke[][] }
>();

interface PenState {
  kind: "pen";
  /** FILTERED samples of the stroke (screen space, flat x,y,x,y...) */
  pts: number[];
  /** area of the dynamic canvas covered by the last frame (what to clear next) */
  headBox: Box | null;
  predTimer: ReturnType<typeof setTimeout> | null;
  color: string;
  size: number;
  pid: number;
  /** latest RAW pointer position (used for the final point) */
  cx: number;
  cy: number;
  /** pointerType that started the stroke: "pen" | "mouse" | "touch" */
  ptype: string;
  /** noise filter fed with EVERY raw sample of this stroke */
  flt: PointFilter;
  /** timestamp of the newest sample fed to the filter */
  lastT: number;
  /** bounds of pts */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** true once raw (unaligned) pen samples are being received */
  rawSeen?: boolean;
  /**
   * Index of the last curve control point already baked into the frozen
   * canvas (0 = nothing baked). Segments 1..baked live in the frozen canvas.
   */
  baked: number;
  /** false for non-opaque colours: they always use the full-path redraw */
  bakeOk: boolean;
}

interface ShapeState {
  kind: "shape";
  tool: "rectangle" | "circle" | "line" | "arrow" | "clip";
  sx: number;
  sy: number;
  cx: number;
  cy: number;
  startB: Binding | null;
  startHint: { box: Box; anchor: Anchor } | null;
  previewBox: Box | null;
  color: string;
  size: number;
  pid: number;
}

interface HlState {
  kind: "hl";
  ax: number;
  ay: number;
  cx: number;
  cy: number;
  previewBox: Box | null;
  pid: number;
}

interface EraseState {
  kind: "erase";
  R: number;
  lx: number;
  ly: number;
  snap: Stroke[];
  changed: boolean;
  pid: number;
  cx: number;
  cy: number;
  /** PERF: last drawn eraser-ring rect (so we clear only that, not the whole canvas). */
  ringBox: Box | null;
  /** PERF: set when strokes changed; the repaint happens once per pointer event. */
  dirty: boolean;
  /** PERF: union of the (old) bounds of every stroke changed since the last repaint. */
  dirtyBox: Box | null;
}

interface TransformState {
  kind: "move" | "resize";
  sx: number;
  sy: number;
  cx: number;
  cy: number;
  movers: Stroke[];
  deps: Stroke[];
  ids: Set<string>;
  box: Box | null;
  handle: HandleId | null;
  previewBox: Box | null;
  pid: number;
}

interface EndpointState {
  kind: "endpoint";
  stroke: Stroke;
  which: 0 | 2;
  cx: number;
  cy: number;
  previewBox: Box | null;
  pid: number;
}

interface TextSelectState {
  kind: "text-select";
  lines: TextLine[];
  ax: number;
  ay: number;
  cx: number;
  cy: number;
  sourceStrokeId?: string;
  editOnClick?: boolean;
  previewBox: Box | null;
  pid: number;
}

interface MarqueeState {
  kind: "marquee";
  ax: number;
  ay: number;
  cx: number;
  cy: number;
  base: Set<string>;
  previewBox: Box | null;
  pid: number;
}

type DrawState =
  | PenState
  | ShapeState
  | HlState
  | EraseState
  | TransformState
  | EndpointState
  | MarqueeState
  | TextSelectState;

interface BindHit {
  id: string;
  anchor: Anchor;
  box: Box;
}

let activeInk: { token: object; clearSelection: () => void } | null = null;

/* ======================================================================
 * COPY / CUT / PASTE (works between pages, slides, margins and canvases)
 *
 * The clipboard is shared by every ink canvas of the app. Strokes are kept in
 * SCREEN space relative to the top-left corner of the copied group, because
 * every surface has its own "stored" coordinate system (normalised 0..1 for
 * PDF pages, raw px for margins, world units for the infinite canvas). On
 * paste they are placed in the target's screen space and converted with the
 * target's own mapper, so the same code works for every combination.
 * ==================================================================== */
interface ClipItem {
  stroke: Stroke;
  /** flat x,y,x,y... relative to the group's top-left corner (screen px) */
  rel: number[];
}
interface InkClip {
  items: ClipItem[];
  w: number;
  h: number;
}
interface InkInstance {
  token: object;
  canvas: () => HTMLCanvasElement | null;
  copy: (cut: boolean) => boolean;
  copyText: (cut: boolean) => boolean;
  hasSelection: () => boolean;
  hasCharSelection: () => boolean;
  pasteText: (text: string) => boolean;
  paste: (clip: InkClip) => boolean;
  /** place an external raster image (data URL + natural size) on this canvas */
  importImage: (
    src: string,
    nw: number,
    nh: number,
    clientX?: number,
    clientY?: number,
    n?: number,
  ) => boolean;
}

/** The on-canvas <textarea> of the Text tool (only one can be open at a time). */
interface TextEditor {
  el: HTMLTextAreaElement;
  /** stroke being edited (null = new text) */
  orig: Stroke | null;
  /** canvas CSS px: anchor x (LTR: left edge, RTL: right edge) and top y */
  ax: number;
  y: number;
  fs: number;
  b: boolean;
  i: boolean;
  u: boolean;
  color: string;
  /** last toolbar values that were applied (so an untouched value never overrides) */
  sync: { size: number; b: boolean; i: boolean; u: boolean; color: string };
  /** stored-space mapper at the time the editor was opened */
  map: (x: number, y: number) => [number, number];
  done: boolean;
  cleanup: () => void;
  commitFn: () => void;
}
/** Commits whichever Text-tool editor is currently open (any canvas). */
let openEditorCommit: (() => void) | null = null;

let inkClipboard: InkClip | null = null;
const inkInstances = new Set<InkInstance>();
const handledClipKeys = new WeakSet<Event>();
const lastPointer = { x: -1e9, y: -1e9 };
let pasteState: { clip: InkClip; token: object; x: number; y: number; n: number } | null =
  null;
let pointerTracking = false;

function ensurePointerTracking() {
  if (pointerTracking || typeof window === "undefined") return;
  pointerTracking = true;
  const upd = (e: PointerEvent | MouseEvent) => {
    lastPointer.x = e.clientX;
    lastPointer.y = e.clientY;
  };
  window.addEventListener("pointermove", upd, { capture: true, passive: true });
  window.addEventListener("pointerdown", upd, { capture: true, passive: true });
}

/** Bounding rect of a canvas that is really on screen, otherwise null. */
function visibleCanvasRect(c: HTMLCanvasElement | null): DOMRect | null {
  if (!c || !c.isConnected) return null;
  const anyC = c as any;
  if (
    typeof anyC.checkVisibility === "function" &&
    !anyC.checkVisibility({ checkVisibilityCSS: true })
  )
    return null;
  const r = c.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (Math.min(r.right, vw) - Math.max(r.left, 0) <= 0) return null;
  if (Math.min(r.bottom, vh) - Math.max(r.top, 0) <= 0) return null;
  return r;
}

/**
 * Which canvas receives a paste: the one under the pointer, else the one the
 * user drew on last (if still visible), else the largest visible one.
 */
function pickPasteTarget(): InkInstance | null {
  let best: InkInstance | null = null;
  let bestArea = 0;
  let active: InkInstance | null = null;
  for (const inst of inkInstances) {
    const r = visibleCanvasRect(inst.canvas());
    if (!r) continue;
    if (
      lastPointer.x >= r.left &&
      lastPointer.x <= r.right &&
      lastPointer.y >= r.top &&
      lastPointer.y <= r.bottom
    )
      return inst;
    if (activeInk && inst.token === activeInk.token) active = inst;
    const w = Math.min(r.right, window.innerWidth) - Math.max(r.left, 0);
    const h = Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0);
    if (w * h > bestArea) {
      bestArea = w * h;
      best = inst;
    }
  }
  return active ?? best;
}

/* ======================================================================
 * EXTERNAL IMAGE IMPORT (system paste + drag & drop)
 *
 * Images arrive only through Ctrl/Cmd+V (clipboard) or drag & drop. The
 * ORIGINAL file bytes are kept (no canvas re-encode), so resolution, colour
 * and aspect ratio are untouched. Each image becomes a normal `image` stroke:
 * select / move / resize / copy / delete / undo work on every surface.
 * ==================================================================== */
const MAX_IMPORT_BYTES = 60 * 1024 * 1024;
let imageImportInstalled = false;
let keyPasteFallback: ReturnType<typeof setTimeout> | null = null;
const importCascade = { token: null as object | null, x: 0, y: 0, n: 0, t: 0 };

function isEditableTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return (
    !!el &&
    (el.tagName === "INPUT" ||
      el.tagName === "TEXTAREA" ||
      el.isContentEditable === true)
  );
}

function readAsDataURL(blob: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
}

function measureImage(src: string): Promise<[number, number]> {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () =>
      res([im.naturalWidth || 300, im.naturalHeight || 300]);
    im.onerror = () => rej(new Error("decode"));
    im.src = src;
  });
}

function imageFilesFrom(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  const out: File[] = [];
  const seen = new Set<File>();
  if (dt.items && dt.items.length) {
    for (let i = 0; i < dt.items.length; i++) {
      const it = dt.items[i];
      if (it.kind !== "file") continue;
      const f = it.getAsFile();
      if (f && f.type.startsWith("image/") && !seen.has(f)) {
        seen.add(f);
        out.push(f);
      }
    }
  }
  if (!out.length && dt.files) {
    for (let i = 0; i < dt.files.length; i++) {
      const f = dt.files[i];
      if (f.type.startsWith("image/") && !seen.has(f)) {
        seen.add(f);
        out.push(f);
      }
    }
  }
  return out;
}

/**
 * Some desktop apps (notably slide editors) put BOTH a text representation and
 * a PNG preview on the clipboard when a text shape is copied. Prefer the text
 * representation so it remains editable in MARGYN. HTML is only a fallback
 * when the clipboard has no plain-text flavor; image-only HTML is ignored.
 */
function textFromClipboard(dt: DataTransfer | null): string {
  if (!dt) return "";
  const plain = dt.getData("text/plain");
  if (plain && plain.trim() && !/^data:image\//i.test(plain.trim())) return plain;

  const html = dt.getData("text/html");
  if (!html || typeof DOMParser === "undefined") return "";
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("script,style,meta,link,svg,canvas").forEach((el) => el.remove());
    const body = doc.body;
    if (!body || body.querySelector("img,video,canvas") && !(body.textContent ?? "").trim()) return "";
    return (body.innerText || body.textContent || "").replace(/\u00a0/g, " ");
  } catch {
    return "";
  }
}

/** data:image URL carried as text/uri-list or <img src> HTML (image dragged from a browser) */
function dataUrlFrom(dt: DataTransfer | null): string | null {
  if (!dt) return null;
  const uri = dt.getData("text/uri-list") || dt.getData("text/plain");
  if (uri && /^data:image\//i.test(uri.trim())) return uri.trim();
  const html = dt.getData("text/html");
  const m = html && html.match(/<img[^>]+src=["'](data:image\/[^"']+)["']/i);
  return m ? m[1] : null;
}

async function importSources(
  inst: InkInstance,
  items: (Blob | string)[],
  cx?: number,
  cy?: number,
) {
  for (const it of items) {
    try {
      if (typeof it !== "string" && it.size > MAX_IMPORT_BYTES) {
        console.warn("[margyn] image too large to import:", it.size);
        continue;
      }
      const src = typeof it === "string" ? it : await readAsDataURL(it);
      const [w, h] = await measureImage(src);
      const base = importCascade.token === inst.token ? importCascade : null;
      // repeated imports at the same spot cascade so they never hide each other
      const px = cx ?? lastPointer.x;
      const py = cy ?? lastPointer.y;
      const again =
        !!base &&
        Date.now() - base.t < 60000 &&
        Math.hypot(base.x - px, base.y - py) < 4;
      const k = again ? base!.n + 1 : 0;
      importCascade.token = inst.token;
      importCascade.x = px;
      importCascade.y = py;
      importCascade.n = k;
      importCascade.t = Date.now();
      inst.importImage(src, w, h, cx, cy, k);
    } catch (err) {
      console.warn("[margyn] image import failed", err);
    }
  }
}

/** Canvas under a client point (drop), otherwise the usual paste target. */
function pickDropTarget(x: number, y: number): InkInstance | null {
  for (const inst of inkInstances) {
    const r = visibleCanvasRect(inst.canvas());
    if (r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
      return inst;
  }
  return null;
}

function hasImageDrag(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  const types = Array.from(dt.types || []);
  if (!types.includes("Files")) return false;
  if (dt.items && dt.items.length) {
    for (let i = 0; i < dt.items.length; i++) {
      const t = dt.items[i].type;
      if (!t || t.startsWith("image/")) return true; // unknown type: decide on drop
    }
    return false;
  }
  return true;
}

function ensureImageImport() {
  if (imageImportInstalled || typeof window === "undefined") return;
  imageImportInstalled = true;

  window.addEventListener(
    "paste",
    (e: ClipboardEvent) => {
      if (isEditableTarget(e.target)) return;
      if (keyPasteFallback) {
        clearTimeout(keyPasteFallback);
        keyPasteFallback = null;
      }
      // Text has priority over a raster preview. Several external apps expose
      // copied text shapes as both text/plain (or text/html) and image/png; the
      // old image-first branch silently converted those editable text shapes
      // into flat images.
      const clipboardText = textFromClipboard(e.clipboardData);
      if (clipboardText.trim()) {
        const target = pickPasteTarget();
        if (target && target.pasteText(clipboardText)) {
          e.preventDefault();
          return;
        }
      }
      const files = imageFilesFrom(e.clipboardData);
      if (files.length) {
        const target = pickPasteTarget();
        if (!target) return;
        e.preventDefault();
        void importSources(target, files);
        return;
      }
      // no external image/text: behave like the in-app ink clipboard
      if (inkClipboard) {
        const target = pickPasteTarget();
        if (target) {
          e.preventDefault();
          target.paste(inkClipboard);
        }
      }
    },
    true,
  );

  window.addEventListener(
    "dragover",
    (e: DragEvent) => {
      if (!hasImageDrag(e.dataTransfer)) return;
      e.preventDefault(); // also stops Electron from navigating to the file
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    },
    true,
  );

  window.addEventListener(
    "drop",
    (e: DragEvent) => {
      const dt = e.dataTransfer;
      if (!dt) return;
      const files = imageFilesFrom(dt);
      const dataUrl = files.length ? null : dataUrlFrom(dt);
      if (!files.length && !dataUrl) return;
      e.preventDefault(); // never let the window navigate to a dropped image
      const target = pickDropTarget(e.clientX, e.clientY);
      if (!target) return;
      e.stopPropagation(); // keep PDF-open drop handlers out of it
      void importSources(
        target,
        files.length ? files : [dataUrl as string],
        e.clientX,
        e.clientY,
      );
    },
    true,
  );
}

/** Handles Ctrl/Cmd + C / X / V once per key event (every canvas hears it). */
function handleClipboardKey(e: KeyboardEvent, code: string): boolean {
  if (handledClipKeys.has(e)) return true;
  handledClipKeys.add(e);
  if (code === "KeyV") {
    // The native `paste` event decides (system image first, else the ink
    // clipboard). If the platform never fires it, fall back after a tick.
    if (e.repeat) return false;
    if (keyPasteFallback) clearTimeout(keyPasteFallback);
    keyPasteFallback = setTimeout(() => {
      keyPasteFallback = null;
      const clip = inkClipboard;
      const target = clip ? pickPasteTarget() : null;
      if (clip && target) target.paste(clip);
    }, 150);
    return false;
  }
  // A native selection elsewhere in the app keeps its normal copy behaviour.
  if (String(window.getSelection?.() ?? "").trim()) return false;
  // copy / cut: only from the canvas that owns the selection. A newly mounted
  // page can become "active" without having it, so ask the canvases.
  let src: InkInstance | null = null;
  for (const inst of inkInstances) {
    if (!inst.hasSelection()) continue;
    if (!src || (activeInk && inst.token === activeInk.token)) src = inst;
  }
  if (!src) return false;
  if (e.repeat) return false;
  const cut = code === "KeyX";
  // Without a character selection the objects themselves are cut (keeping their
  // styling in the in-app clipboard); the text is only mirrored to the system.
  const textOk = src.copyText(cut && src.hasCharSelection());
  const objectOk = src.copy(cut);
  // A newer object copy must not lose to stale system text on the next paste.
  if (objectOk && !textOk) void navigator.clipboard?.writeText("").catch(() => {});
  const ok = textOk || objectOk;
  if (ok) e.preventDefault();
  return ok;
}

export function useInkCanvas({
  kind,
  filePath,
  page,
  toStored,
  toScreen,
  textLines,
  onDeletePage,
}: Options) {
  const staticRef = useRef<HTMLCanvasElement>(null);
  const dynamicRef = useRef<HTMLCanvasElement>(null);
  const staticCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const dynamicCtxRef = useRef<CanvasRenderingContext2D | null>(null);

  const {
    tool,
    color,
    size,
    setTool,
    textSize,
    textBold,
    textItalic,
    textUnderline,
    setTextStyle,
  } = useTool();
  const { shortcuts } = useShortcuts();
  const marginComboRef = useRef(shortcuts.toggleMargin);
  marginComboRef.current = shortcuts.toggleMargin;
  const setTextStyleRef = useRef(setTextStyle);
  setTextStyleRef.current = setTextStyle;
  const { openMenu } = useContextMenu();
  const setToolRef = useRef(setTool);
  setToolRef.current = setTool;

  const cfg = useRef({
    tool,
    color,
    size,
    kind,
    filePath,
    page,
    toStored,
    toScreen,
    textLines,
    onDeletePage,
    textSize,
    textBold,
    textItalic,
    textUnderline,
  });
  cfg.current = {
    tool,
    color,
    size,
    kind,
    filePath,
    page,
    toStored,
    toScreen,
    textLines,
    onDeletePage,
    textSize,
    textBold,
    textItalic,
    textUnderline,
  };

  const linesRef = useRef<Stroke[]>([]);
  const loadedRef = useRef(false);
  const hasDrawnRef = useRef(false);
  const selRef = useRef<Set<string>>(new Set());
  const selectedTextRef = useRef<{ text: string; rects: number[][]; sourceStrokeId?: string } | null>(null);
  const pdfTextSelectCacheRef = useRef<{
    source: TextLine[];
    strokes: Stroke[];
    lines: TextLine[];
  } | null>(null);
  const hiddenRef = useRef<Set<string> | null>(null);
  const hist = useRef<{ past: Stroke[][]; future: Stroke[][] }>({
    past: [],
    future: [],
  });
  // PERF: besides pts/box we lazily memoise the corner-box and kind per stroke,
  // so arrow-hover (findBind) no longer allocates + recomputes them for every
  // stroke on every frame. Entries are keyed by the (immutable) Stroke object
  // and invalidated by mapVer exactly like before.
  const geomCache = useRef(
    new WeakMap<
      Stroke,
      {
        v: number;
        pts: number[];
        box: Box;
        cb?: Box;
        k?: ReturnType<typeof kindOf>;
      }
    >(),
  );
  const mapVer = useRef(0);

  const ix = useRef<DrawState | null>(null);
  const hover = useRef<{ x: number; y: number } | null>(null);
  const mods = useRef({ shift: false, alt: false });
  const rectRef = useRef<DOMRect | null>(null);
  const rectScaleRef = useRef(1);

  // ============================================================
  // PERF: rAF-throttled hover processing refs
  // ============================================================
  const hoverRafRef = useRef(0);
  const hoverRectCacheRef = useRef<{
    rect: DOMRect;
    scale: number;
    time: number;
  } | null>(null);
  const lastHitPosRef = useRef<{ x: number; y: number } | null>(null);
  // PERF: raw client coords of the latest hover event; converted to canvas
  // coords (and the layout rect read) at most once per animation frame.
  const hoverRawRef = useRef<{ x: number; y: number } | null>(null);

  // ============================================================
  // PERF: rAF-batched previews for shape / highlight / move / resize /
  // endpoint / marquee, plus duplicate-position skipping.
  // ============================================================
  const previewRafRef = useRef(0);
  const lastPrevRef = useRef({ x: NaN, y: NaN, m: -1 });
  // Invalidates a pending "clear the live copy after pen-up" (see handoffClear).
  const handoffTok = useRef(0);

  // ============================================================
  // PERF: selection memo (strokes + bounds), keyed on the identity of the
  // lines array, the selection Set and the coordinate-mapping version.
  // ============================================================
  const selCacheRef = useRef<{
    lines: Stroke[];
    sel: Set<string>;
    strokes: Stroke[];
    info: SelInfo | null;
    infoVer: number;
  } | null>(null);

  // ============================================================
  // PERF: idle-frame bounds tracking + signature skip
  // ============================================================
  const lastIdleBoundsRef = useRef<Box | null>(null);
  const lastIdleSigRef = useRef<string>("");

  // ============================================================
  // PERF: cursor React-state bailout
  // ============================================================
  const cursorRef = useRef<string>("default");

  // ============================================================
  // PERF: off-screen canvas holding the already-baked part of a long stroke
  // (see LIVE_WINDOW). Created lazily, released when idle.
  // ============================================================
  const frozenRef = useRef<HTMLCanvasElement | null>(null);
  const frozenCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  /** dirty bounds (CSS px) of the frozen canvas, null = clean */
  const frozenBoxRef = useRef<Box | null>(null);
  const frozenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** when the current pending save started waiting (for the defer cap) */
  const pendingSinceRef = useRef(0);

  const rafRef = useRef(0);
  const penUntil = useRef(0);
  const [hoverCursor, setHoverCursor] = useState("default");

  const pendingRef = useRef<{
    page: number;
    kind: Kind;
    filePath: string;
    lines: Stroke[];
  } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const api = useRef<any>(null);
  const me = useRef({
    token: {} as object,
    clearSelection: () => api.current?.clearSelection(),
  });

  const getCacheKey = useCallback(
    () => `${kind}:${filePath}:${page}`,
    [kind, filePath, page],
  );

  const MAX_HISTORY_CACHE_ENTRIES = 40;

  const saveHistoryToCache = useCallback(() => {
    const key = getCacheKey();
    globalHistoryCache.delete(key);
    globalHistoryCache.set(key, hist.current);

    if (globalHistoryCache.size > MAX_HISTORY_CACHE_ENTRIES) {
      const excess = globalHistoryCache.size - MAX_HISTORY_CACHE_ENTRIES;
      let removed = 0;
      for (const k of globalHistoryCache.keys()) {
        if (removed >= excess) break;
        if (k === key) continue;
        globalHistoryCache.delete(k);
        removed++;
      }
    }
  }, [getCacheKey]);

  const dpr = () => inkDpr();

  const computeRectScale = (c: HTMLCanvasElement, rect: DOMRect): number => {
    const cssW = c.offsetWidth;
    if (cssW > 0 && rect.width > 0) return rect.width / cssW;
    return 1;
  };

  const toCanvasCoords = (
    clientX: number,
    clientY: number,
    rect: DOMRect,
    scale = rectScaleRef.current,
  ) => {
    return [
      (clientX - rect.left) / scale,
      (clientY - rect.top) / scale,
    ] as const;
  };

  /**
   * PERF: cache the bounding rect for ~16ms so we do at most 1 layout read per
   * frame instead of one per pointermove. This alone cuts hover CPU by ~90% on
   * high-polling-rate mice / trackpads.
   */
  const getHoverRect = (c: HTMLCanvasElement) => {
    const now = performance.now();
    const cached = hoverRectCacheRef.current;
    if (cached && now - cached.time < 16) return cached;
    const rect = c.getBoundingClientRect();
    const scale = computeRectScale(c, rect);
    const entry = { rect, scale, time: now };
    hoverRectCacheRef.current = entry;
    return entry;
  };

  function setLiveTransform(ctx: CanvasRenderingContext2D) {
    const d = dpr();
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }

  function setStaticTransform(ctx: CanvasRenderingContext2D) {
    const d = dpr();
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }

  const getStaticCtx = () => {
    if (!staticCtxRef.current)
      staticCtxRef.current =
        staticRef.current?.getContext("2d", {
          desynchronized: LOW_LATENCY_CANVAS,
        }) ?? null;
    return staticCtxRef.current;
  };
  const getDynamicCtx = () => {
    if (!dynamicCtxRef.current)
      dynamicCtxRef.current =
        dynamicRef.current?.getContext("2d", {
          desynchronized: LOW_LATENCY_CANVAS,
        }) ?? null;
    return dynamicCtxRef.current;
  };

  const flush = useCallback((): Promise<void> => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const p = pendingRef.current;
    pendingRef.current = null;
    if (!p) return Promise.resolve();
    return Promise.resolve(saveDrawing(p.filePath, p.page, p.kind, p.lines))
      .then((ok) => {
        if (ok === false) {
          window.dispatchEvent(
            new CustomEvent("margyn-save-error", {
              detail: "Failed to save drawing. Please try again.",
            }),
          );
        } else {
          window.dispatchEvent(new Event("margyn-data-changed"));
        }
      })
      .catch(() => {
        window.dispatchEvent(
          new CustomEvent("margyn-save-error", {
            detail: "Failed to save drawing. Please try again.",
          }),
        );
      });
  }, []);

  const scheduleSave = useCallback(() => {
    const { page, kind, filePath } = cfg.current;
    if (!filePath) return;
    if (!pendingRef.current) pendingSinceRef.current = performance.now();
    pendingRef.current = {
      page,
      kind,
      filePath,
      lines: linesRef.current.slice(),
    };
    if (timerRef.current) clearTimeout(timerRef.current);
    // PERF: never serialise/encrypt/export while the pen is moving -> no hitches.
    // (Pen hovering counts as "moving"; the cap keeps data from waiting forever.)
    const stillBusy = () =>
      isInkingNow() &&
      performance.now() - pendingSinceRef.current < MAX_SAVE_DEFER_MS;
    const run = () => {
      if (stillBusy()) {
        timerRef.current = setTimeout(run, 400);
        return;
      }
      timerRef.current = null;
      const ric = (window as any).requestIdleCallback as
        | ((cb: () => void, o?: { timeout: number }) => number)
        | undefined;
      // Run inside a real idle period (falls back to a plain call).
      if (ric) ric(() => (stillBusy() ? scheduleSaveRetry() : void flush()), { timeout: 2000 });
      else void flush();
    };
    const scheduleSaveRetry = () => {
      timerRef.current = setTimeout(run, 400);
    };
    timerRef.current = setTimeout(run, SAVE_DELAY_MS);

    window.dispatchEvent(new Event("margyn-data-changed"));
  }, [flush]);

  const dropPendingSave = useCallback(() => {
    pendingRef.current = null;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    const handler = (e: Event) => {
      const evt = e as CustomEvent<{ register: (p: Promise<void>) => void }>;
      // an unfinished text edit must not be lost on export / save / close
      api.current?.commitEditor();
      const promise = flush();
      if (evt.detail && typeof evt.detail.register === "function") {
        evt.detail.register(promise);
      }
    };
    window.addEventListener("margyn-flush-ink", handler);
    return () => window.removeEventListener("margyn-flush-ink", handler);
  }, [flush]);

  function geom(s: Stroke) {
    let g = geomCache.current.get(s);
    if (!g || g.v !== mapVer.current) {
      const pts = flatten(s.points, cfg.current.toScreen);
      g = { v: mapVer.current, pts, box: elementBounds(s, pts) };
      geomCache.current.set(s, g);
    }
    return g;
  }

  const store = (x: number, y: number): number[] => {
    const [a, b] = cfg.current.toStored(x, y);
    return [rnd(a), rnd(b)];
  };
  /**
   * Text blocks keep their font size as the distance between their two points;
   * rounding both points independently (4 decimals) would make the size drift
   * a little on every move, so the second point is derived from the first with
   * extra precision.
   */
  const textStored = (q: number[]): number[][] => {
    const [ax, ay] = cfg.current.toStored(q[0], q[1]);
    const [bx] = cfg.current.toStored(q[2], q[3]);
    const p0 = [rnd(ax), rnd(ay)];
    return [p0, [p0[0] + Math.round((bx - ax) * 1e6) / 1e6, p0[1]]];
  };
  const toStoredPts = (q: number[], s?: Stroke): number[][] => {
    if (s && s.tool === "text" && q.length >= 4) return textStored(q);
    const out: number[][] = new Array(q.length >> 1);
    for (let i = 0; i < out.length; i++) out[i] = store(q[i * 2], q[i * 2 + 1]);
    return out;
  };

  /**
   * Repaints the static canvas. With `region` (CSS px) only that rectangle is
   * cleared and repainted (clipped) - the eraser uses this so that a stroke
   * being cut costs a few hundred pixels instead of the whole page.
   */
  function redrawStatic(region?: Box | null) {
    const c = staticRef.current;
    const ctx = getStaticCtx();
    if (!c || !ctx) return;

    const d = dpr();
    const cw = c.width / d;
    const ch = c.height / d;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    let rx0 = 0,
      ry0 = 0,
      rx1 = cw,
      ry1 = ch;
    let clipped = false;
    if (region) {
      rx0 = Math.max(0, Math.floor(region.x) - 2);
      ry0 = Math.max(0, Math.floor(region.y) - 2);
      rx1 = Math.min(cw, Math.ceil(region.x + region.w) + 2);
      ry1 = Math.min(ch, Math.ceil(region.y + region.h) + 2);
      if (rx1 <= rx0 || ry1 <= ry0) return;
      clipped = true;
      ctx.save();
      ctx.beginPath();
      ctx.rect(rx0 * d, ry0 * d, (rx1 - rx0) * d, (ry1 - ry0) * d);
      ctx.clip();
      ctx.clearRect(rx0 * d, ry0 * d, (rx1 - rx0) * d, (ry1 - ry0) * d);
    } else {
      ctx.clearRect(0, 0, c.width, c.height);
    }
    setStaticTransform(ctx);

    const hide = hiddenRef.current;
    const M = clipped ? 0 : 80;

    for (const s of linesRef.current) {
      if (hide && s.id && hide.has(s.id)) continue;

      const g = geom(s);
      const b = g.box;
      const pad = clipped ? (s.size || 0) / 2 + 4 : 0;

      if (b.x + b.w + M + pad < rx0 || b.x - M - pad > rx1) continue;
      if (b.y + b.h + M + pad < ry0 || b.y - M - pad > ry1) continue;

      paintStroke(ctx, s, g.pts);
    }
    if (clipped) ctx.restore();
  }

  function clearLive(b: Box | null) {
    if (!b) return;
    const ctx = getDynamicCtx();
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const d = dpr();
    ctx.clearRect(
      Math.floor(b.x * d),
      Math.floor(b.y * d),
      Math.ceil(b.w * d),
      Math.ceil(b.h * d),
    );
  }

  // ------------------------------------------------------------------
  // Frozen (baked) part of a long pen stroke - see LIVE_WINDOW.
  // ------------------------------------------------------------------
  function releaseFrozen() {
    frozenTimerRef.current = null;
    const X = ix.current;
    if (X && X.kind === "pen" && X.baked > 0) {
      // a stroke that still depends on it is in progress (pen held still)
      frozenTimerRef.current = setTimeout(releaseFrozen, FROZEN_TTL_MS);
      return;
    }
    const c = frozenRef.current;
    if (c) {
      c.width = 0;
      c.height = 0;
    }
    frozenRef.current = null;
    frozenCtxRef.current = null;
    frozenBoxRef.current = null;
  }

  function getFrozenCtx(): CanvasRenderingContext2D | null {
    const d = dynamicRef.current;
    if (!d) return null;
    let c = frozenRef.current;
    if (!c) {
      c = document.createElement("canvas");
      frozenRef.current = c;
      frozenCtxRef.current = null;
    }
    if (c.width !== d.width || c.height !== d.height) {
      c.width = d.width; // (also clears it)
      c.height = d.height;
      frozenCtxRef.current = null;
      frozenBoxRef.current = null;
    }
    if (!frozenCtxRef.current) frozenCtxRef.current = c.getContext("2d");
    if (frozenTimerRef.current) clearTimeout(frozenTimerRef.current);
    frozenTimerRef.current = setTimeout(releaseFrozen, FROZEN_TTL_MS);
    return frozenCtxRef.current;
  }

  /** Wipes whatever was baked (cheap: only the dirty rectangle). */
  function resetFrozen() {
    const X = ix.current;
    if (X && X.kind === "pen") X.baked = 0; // a live stroke falls back to the full redraw
    const b = frozenBoxRef.current;
    frozenBoxRef.current = null;
    const ctx = frozenCtxRef.current;
    if (!b || !ctx) return;
    const d = dpr();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(
      Math.floor(b.x * d) - 2,
      Math.floor(b.y * d) - 2,
      Math.ceil(b.w * d) + 5,
      Math.ceil(b.h * d) + 5,
    );
  }

  /**
   * Strokes curve segments baked+1 .. upTo of the pen stroke ONCE onto the
   * frozen canvas (same curve definition as tracePen, so it joins seamlessly).
   */
  function bakeChunk(X: PenState, upTo: number) {
    const ctx = getFrozenCtx();
    if (!ctx) return;
    const p = X.pts;
    const b = X.baked;
    const d = dpr();
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = X.size;
    ctx.strokeStyle = X.color;
    ctx.beginPath();
    if (b === 0) ctx.moveTo(p[0], p[1]);
    else ctx.moveTo((p[b * 2] + p[b * 2 + 2]) / 2, (p[b * 2 + 1] + p[b * 2 + 3]) / 2);
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (let i = Math.max(0, b); i <= upTo + 1; i++) {
      const px = p[i * 2],
        py = p[i * 2 + 1];
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
    }
    for (let i = b + 1; i <= upTo; i++) {
      ctx.quadraticCurveTo(
        p[i * 2],
        p[i * 2 + 1],
        (p[i * 2] + p[i * 2 + 2]) / 2,
        (p[i * 2 + 1] + p[i * 2 + 3]) / 2,
      );
    }
    ctx.stroke();
    const pad = X.size / 2 + 3;
    const nb: Box = { x: x0 - pad, y: y0 - pad, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 };
    frozenBoxRef.current = frozenBoxRef.current
      ? unionBoxes([frozenBoxRef.current, nb])
      : nb;
    X.baked = upTo;
  }

  /**
   * Clears a rectangle of the live canvas and, if part of the stroke is baked,
   * puts the baked pixels back into it. Clear and blit use the SAME integer
   * rectangle: restoring a larger area would add anti-aliased edge pixels on
   * top of identical ones and make the ink look bolder.
   */
  function eraseLive(b: Box, restore: boolean) {
    const c = dynamicRef.current;
    const ctx = getDynamicCtx();
    if (!c || !ctx) return;
    const d = dpr();
    const x0 = Math.max(0, Math.floor(b.x * d));
    const y0 = Math.max(0, Math.floor(b.y * d));
    const x1 = Math.min(c.width, Math.ceil((b.x + b.w) * d));
    const y1 = Math.min(c.height, Math.ceil((b.y + b.h) * d));
    if (x1 <= x0 || y1 <= y0) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(x0, y0, x1 - x0, y1 - y0);
    const f = frozenRef.current;
    if (restore && f && frozenBoxRef.current && f.width === c.width && f.height === c.height) {
      ctx.drawImage(f, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
    }
  }

  function clearLiveAll() {
    resetFrozen();
    const c = dynamicRef.current;
    const ctx = getDynamicCtx();
    if (!c || !ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    // Reset idle tracking so the next idle frame redraws correctly.
    lastIdleBoundsRef.current = null;
    lastIdleSigRef.current = "";
  }

  const resize = useCallback((w: number, h: number, force = false) => {
    hoverRectCacheRef.current = null;
    const s = staticRef.current;
    const d = dynamicRef.current;
    if (!s || !d) return;
    const r = dpr();
    const pw = Math.max(1, Math.round(w * r));
    const ph = Math.max(1, Math.round(h * r));
    let changed = force;
    for (const c of [s, d]) {
      if (c.width !== pw || c.height !== ph) {
        c.width = pw;
        c.height = ph;
        changed = true;
      }
      const sw = `${w}px`;
      const sh = `${h}px`;
      if (c.style.width !== sw) c.style.width = sw;
      if (c.style.height !== sh) c.style.height = sh;
    }
    if (changed) {
      mapVer.current++;
      ix.current = null;
      redrawStatic();
      clearLiveAll();
      // Resizing / zooming resets the overlay canvas. Repaint a still-active
      // selection afterwards so its frame does not disappear on resize.
      scheduleIdle();
    }
  }, []);

  function pushHistory(prev: Stroke[]) {
    const h = hist.current;
    h.past.push(prev);
    if (h.past.length > MAX_HISTORY) h.past.shift();
    h.future = [];
    saveHistoryToCache();
  }

  function commitLines(next: Stroke[]) {
    pushHistory(linesRef.current);
    linesRef.current = next;
    scheduleSave();
  }

  function sanitize(lines: Stroke[]): Stroke[] {
    const ids = new Set(lines.map((s) => s.id));
    return lines.map((s) => {
      const a = s.start && !ids.has(s.start.id);
      const b = s.end && !ids.has(s.end.id);
      return a || b
        ? { ...s, start: a ? null : s.start, end: b ? null : s.end }
        : s;
    });
  }

  function afterHistoryChange() {
    const ids = new Set(linesRef.current.map((s) => s.id!));
    // PERF: never mutate the selection Set in place (the selection memo is
    // keyed on its identity) - replace it only when something was dropped.
    const keep: string[] = [];
    selRef.current.forEach((id) => {
      if (ids.has(id)) keep.push(id);
    });
    if (keep.length !== selRef.current.size) selRef.current = new Set(keep);
    hiddenRef.current = null;
    scheduleSave();
    redrawStatic();
    clearLiveAll();
    scheduleIdle();
  }

  function undo(silent = false) {
    const h = hist.current;
    if (!loadedRef.current || ix.current || !h.past.length) return;
    const gid = undoMarks.get(h.past[h.past.length - 1]);
    if (gid) redoMarks.set(linesRef.current, gid);
    h.future.push(linesRef.current);
    linesRef.current = h.past.pop()!;
    saveHistoryToCache();
    afterHistoryChange();
    if (gid && silent !== true) void undoClearGroup(gid, me.current.token);
  }

  function redo(silent = false) {
    const h = hist.current;
    if (!loadedRef.current || ix.current || !h.future.length) return;
    const gid = redoMarks.get(h.future[h.future.length - 1]);
    h.past.push(linesRef.current);
    linesRef.current = h.future.pop()!;
    saveHistoryToCache();
    afterHistoryChange();
    if (gid && silent !== true) void redoClearGroup(gid, me.current.token);
  }

  function findBind(x: number, y: number, excludeId?: string): BindHit | null {
    const lines = linesRef.current;
    for (let i = lines.length - 1; i >= 0; i--) {
      const s = lines[i];
      if (s.id === excludeId) continue;
      const g = geom(s);
      const k = g.k ?? (g.k = kindOf(s));
      if (!isBindable(k)) continue;
      const b = g.cb ?? (g.cb = cornerBox(g.pts));
      const inside = x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
      let d: number;
      if (inside) d = Math.min(x - b.x, b.x + b.w - x, y - b.y, b.y + b.h - y);
      else {
        const dx = Math.max(b.x - x, 0, x - (b.x + b.w));
        const dy = Math.max(b.y - y, 0, y - (b.y + b.h));
        d = Math.hypot(dx, dy);
      }
      const near = findNearestAnchor(b, x, y);
      if (d <= 18 || near.dist <= 30)
        return { id: s.id!, anchor: near.anchor, box: b };
    }
    return null;
  }

  function hitTop(x: number, y: number): Stroke | null {
    const lines = linesRef.current;
    for (let i = lines.length - 1; i >= 0; i--) {
      const s = lines[i];
      // A Cut mask should not steal clicks from text that remains visible
      // immediately beside it; the mask itself remains selectable elsewhere.
      if (kindOf(s) === "redaction-rect" && (hitText(x, y) || hitPdfText(x, y)))
        continue;
      const g = geom(s);
      // PERF: cheap bounding-box reject before the (expensive) exact hit test.
      // The pad is deliberately generous (hit tolerance 6 + stroke size).
      const b = g.box;
      const pad = 8 + (s.size || 0);
      if (
        x < b.x - pad ||
        x > b.x + b.w + pad ||
        y < b.y - pad ||
        y > b.y + b.h + pad
      )
        continue;
      if (hitStroke(s, g.pts, x, y, 6)) return s;
    }
    return null;
  }

  function textLinesForStroke(stroke: Stroke): TextLine[] {
    const p = geom(stroke).pts;
    const fs = fontPxOf(p);
    const layout = layoutText(stroke.text ?? "", fs, !!stroke.bold, !!stroke.italic);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (ctx) ctx.font = fontString(fs, !!stroke.bold, !!stroke.italic);
    return layout.lines.map((line, index) => {
      const chars = Array.from(line.t);
      const boundaries = [0];
      let cursor = 0;
      for (const ch of chars) {
        cursor += ctx ? ctx.measureText(ch).width : fs * 0.55;
        boundaries.push(cursor);
      }
      const widthScale = cursor > 0 ? line.w / cursor : 1;
      const left = layout.rtl ? p[0] + layout.w - line.w : p[0];
      const xs = boundaries.map((v) =>
        layout.rtl ? left + line.w - v * widthScale : left + v * widthScale,
      ).sort((a, b) => a - b);
      return {
        top: p[1] + index * layout.lh,
        bottom: p[1] + index * layout.lh + fs,
        h: fs,
        rtl: layout.rtl,
        text: line.t,
        runs: [{ left, right: left + line.w, xs, text: line.t, rtl: layout.rtl }],
      };
    });
  }

  /**
   * Text covered by a Cut mask is no longer selectable. The source PDF remains
   * unchanged, but this keeps the reader's text layer consistent with what is
   * visibly left on the page after editing.
   */
  function pdfTextForSelect(): TextLine[] {
    const source: TextLine[] = cfg.current.textLines || [];
    const strokes: Stroke[] = linesRef.current;
    const cached = pdfTextSelectCacheRef.current;
    if (cached && cached.source === source && cached.strokes === strokes)
      return cached.lines;

    const masks: number[][] = [];
    for (const stroke of strokes) {
      if (kindOf(stroke) !== "redaction-rect") continue;
      const p = geom(stroke).pts;
      for (let i = 0; i + 3 < p.length; i += 4) {
        masks.push([
          Math.min(p[i], p[i + 2]),
          Math.min(p[i + 1], p[i + 3]),
          Math.max(p[i], p[i + 2]),
          Math.max(p[i + 1], p[i + 3]),
        ]);
      }
    }
    if (!masks.length) {
      pdfTextSelectCacheRef.current = { source, strokes, lines: source };
      return source;
    }

    const visible = source.map((line) => {
      const runs: TextLine["runs"] = [];
      for (let runIndex = 0; runIndex < line.runs.length; runIndex++) {
        const run = line.runs[runIndex];
        const chars: string[] = Array.from(run.text ?? "");
        if (!chars.length || run.xs.length < chars.length + 1) {
          const covered = masks.some(
            (m) => m[3] > line.top && m[1] < line.bottom && m[2] > run.left && m[0] < run.right,
          );
          if (!covered) runs.push({ ...run, selectionGroup: runIndex });
          continue;
        }

        const rtl = run.rtl ?? line.rtl;
        let segment: { char: string; left: number; right: number }[] = [];
        const flush = () => {
          if (!segment.length) return;
          const bounds = Array.from(
            new Set(segment.flatMap((g) => [g.left, g.right])),
          ).sort((a, b) => a - b);
          runs.push({
            ...run,
            selectionGroup: runIndex,
            left: bounds[0],
            right: bounds[bounds.length - 1],
            xs: bounds,
            text: segment.map((g) => g.char).join(""),
            rtl,
          });
          segment = [];
        };

        for (let i = 0; i < chars.length; i++) {
          const visualIndex = rtl ? chars.length - 1 - i : i;
          const a = run.xs[visualIndex];
          const b = run.xs[visualIndex + 1];
          const left = Math.min(a, b);
          const right = Math.max(a, b);
          const covered = masks.some(
            (m) =>
              m[3] > line.top &&
              m[1] < line.bottom &&
              right > m[0] + 0.01 &&
              left < m[2] - 0.01,
          );
          if (covered) flush();
          else segment.push({ char: chars[i], left, right });
        }
        flush();
      }

      // Keep the positioned runs in visual order. selectedTextFromRects reverses
      // that order for RTL lines when rebuilding logical clipboard text.
      runs.sort((a, b) => a.left - b.left);
      return { ...line, runs };
    });
    pdfTextSelectCacheRef.current = { source, strokes, lines: visible };
    return visible;
  }

  function hitPdfText(x: number, y: number): boolean {
    const lines = pdfTextForSelect();
    for (const line of lines) {
      if (y < line.top - 2 || y > line.bottom + 2) continue;
      if (line.runs.some((run) => x >= run.left - 3 && x <= run.right + 3))
        return true;
    }
    return false;
  }

  function drawTextSelectionRects(ctx: CanvasRenderingContext2D, rects: number[][]) {
    if (!rects.length) return;
    ctx.save();
    ctx.fillStyle = ACCENT_FILL;
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 0.7;
    for (const r of rects) {
      const w = Math.max(0, r[2] - r[0]);
      const h = Math.max(0, r[3] - r[1]);
      if (w < 0.5 || h < 0.5) continue;
      ctx.fillRect(r[0], r[1], w, h);
      ctx.strokeRect(r[0] + 0.25, r[1] + 0.25, Math.max(0, w - 0.5), Math.max(0, h - 0.5));
    }
    ctx.restore();
  }

  function textSelectionBounds(rects: number[][]): Box | null {
    return unionBoxes(
      rects.map((r) => ({ x: r[0], y: r[1], w: r[2] - r[0], h: r[3] - r[1] })),
    );
  }

  function drawTextSelectPreview(X: TextSelectState) {
    const ctx = getDynamicCtx();
    if (!ctx) return;
    if (X.previewBox) clearLive(X.previewBox);
    setLiveTransform(ctx);
    const rects = selectionRects(X.lines, X.ax, X.ay, X.cx, X.cy);
    drawTextSelectionRects(ctx, rects);
    selectedTextRef.current = {
      text: selectedTextFromRects(X.lines, rects),
      rects,
      sourceStrokeId: X.sourceStrokeId,
    };
    const bounds = textSelectionBounds(rects);
    X.previewBox = bounds ? inflate(bounds, 4) : null;
  }

  function selected(): Stroke[] {
    const sel = selRef.current;
    if (!sel.size) return [];
    const lines = linesRef.current;
    const c = selCacheRef.current;
    if (c && c.lines === lines && c.sel === sel) return c.strokes;
    const strokes = lines.filter((s) => s.id && sel.has(s.id));
    selCacheRef.current = { lines, sel, strokes, info: null, infoVer: -1 };
    return strokes;
  }

  function computeSelectionInfo(over?: Map<string, number[]>): SelInfo | null {
    const sel = selected();
    if (!sel.length) return null;
    const pts = (s: Stroke) => over?.get(s.id!) ?? geom(s).pts;
    const boxes = sel.map((s) => elementBounds(s, pts(s)));
    if (sel.length === 1) {
      const k = kindOf(sel[0]);
      if (k === "line" || k === "arrow") {
        const p = pts(sel[0]);
        return {
          boxes,
          bbox: null,
          endpoints: [
            [p[0], p[1]],
            [p[2], p[3]],
          ],
        };
      }
    }
    return {
      boxes,
      bbox: unionBoxes(boxes),
      endpoints: null,
    };
  }

  function selectionInfo(over?: Map<string, number[]>): SelInfo | null {
    // Live drag previews pass overridden points: always compute those fresh.
    if (over) return computeSelectionInfo(over);
    const sel = selected();
    if (!sel.length) return null;
    const c = selCacheRef.current!;
    if (c.infoVer !== mapVer.current) {
      c.info = computeSelectionInfo();
      c.infoVer = mapVer.current;
    }
    return c.info;
  }

  type HandleHit =
    | { type: "handle"; id: HandleId }
    | { type: "end"; which: 0 | 2 }
    | null;

  function hitHandle(x: number, y: number): HandleHit {
    const info = selectionInfo();
    if (!info) return null;
    if (info.endpoints) {
      for (let i = 0; i < 2; i++)
        if (Math.hypot(x - info.endpoints[i][0], y - info.endpoints[i][1]) <= 9)
          return { type: "end", which: (i * 2) as 0 | 2 };
      return null;
    }
    if (info.bbox)
      for (const h of getHandles(info.bbox))
        if (Math.abs(x - h.x) <= 8 && Math.abs(y - h.y) <= 8)
          return { type: "handle", id: h.id };
    return null;
  }

  function findDeps(ids: Set<string>): Stroke[] {
    return linesRef.current.filter(
      (s) =>
        s.tool === "arrow" &&
        !ids.has(s.id!) &&
        ((s.start && ids.has(s.start.id)) || (s.end && ids.has(s.end.id))),
    );
  }

  function computeTransformed(
    movers: Stroke[],
    deps: Stroke[],
    fn: (x: number, y: number) => [number, number],
  ): Map<string, number[]> {
    const out = new Map<string, number[]>();
    for (const s of movers) {
      const p = geom(s).pts;
      const q = new Array<number>(p.length);
      for (let i = 0; i < p.length; i += 2) {
        const r = fn(p[i], p[i + 1]);
        q[i] = r[0];
        q[i + 1] = r[1];
      }
      out.set(s.id!, q);
    }
    for (const a of movers.concat(deps)) {
      if (a.tool !== "arrow") continue;
      const q = out.get(a.id!) ?? geom(a).pts.slice();
      const ends: [Binding | null | undefined, number][] = [
        [a.start, 0],
        [a.end, 2],
      ];
      for (const [b, idx] of ends) {
        if (!b) continue;
        const sp = out.get(b.id);
        if (!sp) continue;
        const pt = anchorPoint(cornerBox(sp), b.anchor);
        q[idx] = pt[0];
        q[idx + 1] = pt[1];
      }
      out.set(a.id!, q);
    }
    return out;
  }

  function transformLines(
    ids: Set<string>,
    fn: (x: number, y: number) => [number, number],
  ): Stroke[] {
    const movers = linesRef.current.filter((s) => ids.has(s.id!));
    const deps = findDeps(ids);
    const out = computeTransformed(movers, deps, fn);
    return linesRef.current.map((s) => {
      const q = out.get(s.id!);
      if (!q) return s;
      const ns: Stroke = { ...s, points: toStoredPts(q, s) };
      if (ids.has(s.id!) && s.tool === "arrow") {
        if (s.start && !out.has(s.start.id)) ns.start = null;
        if (s.end && !out.has(s.end.id)) ns.end = null;
      }
      return ns;
    });
  }

  function transformFn(
    X: TransformState,
  ): (x: number, y: number) => [number, number] {
    if (X.kind === "move") {
      let dx = X.cx - X.sx,
        dy = X.cy - X.sy;
      if (mods.current.shift) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      return (x, y) => [x + dx, y + dy];
    }
    // images keep their aspect ratio on corner handles (edges stay free)
    const lockAspect =
      mods.current.shift ||
      (X.handle!.length === 2 && X.movers.some((m) => kindOf(m) === "image"));
    return resizeFn(
      X.box!,
      X.handle!,
      X.cx,
      X.cy,
      lockAspect,
      mods.current.alt,
    );
  }

  function eraseSegment(
    X: EraseState,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ) {
    const R = X.R;
    const bx0 = Math.min(x0, x1) - R,
      by0 = Math.min(y0, y1) - R,
      bx1 = Math.max(x0, x1) + R,
      by1 = Math.max(y0, y1) + R;
    const lines = linesRef.current;
    let next: Stroke[] | null = null;
    let anyChange = false;
    for (let i = 0; i < lines.length; i++) {
      const s = lines[i];
      const g = geom(s);
      const b = g.box;
      if (b.x > bx1 || b.x + b.w < bx0 || b.y > by1 || b.y + b.h < by0) {
        if (next) next.push(s);
        continue;
      }
      const res = eraseGeometry(s, g.pts, x0, y0, x1, y1, R);
      if (res === null) {
        if (next) next.push(s);
        continue;
      }
      anyChange = true;
      {
        const pd = (s.size || 0) + 8;
        const nb = { x: b.x - pd, y: b.y - pd, w: b.w + pd * 2, h: b.h + pd * 2 };
        X.dirtyBox = X.dirtyBox ? unionBoxes([X.dirtyBox, nb]) : nb;
      }
      if (!next) next = lines.slice(0, i);
      if (res === "remove") continue;
      const k = kindOf(s);
      if (k === "highlight-rect" || k === "redaction-rect") {
        next!.push({ ...s, points: toStoredPts(res[0]) });
      } else {
        res.forEach((part: number[], j: number) =>
          next!.push({
            ...s,
            id: j === 0 ? s.id : uid(),
            points: toStoredPts(part),
          }),
        );
      }
    }
    if (anyChange) {
      linesRef.current = next!;
      X.changed = true;
      X.dirty = true;
      // The repaint itself is done once per pointer event by flushEraseDirty()
      // (previously a FULL redrawStatic() ran for every coalesced sample).
    }
  }

  function flushEraseDirty(X: EraseState) {
    if (!X.dirty) return;
    X.dirty = false;
    const box = X.dirtyBox;
    X.dirtyBox = null;
    redrawStatic(box);
  }

  function eraserRingBox(x: number, y: number, R: number): Box {
    const p = R + 6;
    return { x: x - p, y: y - p, w: p * 2, h: p * 2 };
  }

  function shapeGeom(X: ShapeState) {
    const { tool: t, sx, sy, cx, cy, startB } = X;
    const { shift, alt } = mods.current;
    if (t === "line" || t === "arrow") {
      let ex = cx,
        ey = cy;
      let endB: Binding | null = null;
      let hint: BindHit | null = null;
      if (t === "arrow") {
        const b = findBind(cx, cy, startB?.id);
        if (b) {
          hint = b;
          endB = { id: b.id, anchor: b.anchor };
          [ex, ey] = anchorPoint(b.box, b.anchor);
        }
      }
      if (!endB && shift) {
        const [dx, dy] = snap45(cx - sx, cy - sy);
        ex = sx + dx;
        ey = sy + dy;
      }
      return { p: [sx, sy, ex, ey], endB, hint };
    }
    let dx = cx - sx,
      dy = cy - sy;
    if (shift) {
      const m = Math.max(Math.abs(dx), Math.abs(dy));
      dx = dx < 0 ? -m : m;
      dy = dy < 0 ? -m : m;
    }
    const p = alt
      ? [sx - dx, sy - dy, sx + dx, sy + dy]
      : [sx, sy, sx + dx, sy + dy];
    return { p, endB: null as Binding | null, hint: null as BindHit | null };
  }

  /**
   * Draws the WHOLE in-progress stroke (plus the predicted tail and, for
   * pen/mouse, the cursor artwork) on the dynamic canvas in one go.
   *
   * Everything visible while writing lives on ONE canvas and is rendered with
   * the same path function (tracePen) as the final stroke, so
   *  - there is no moving boundary between "already committed" and "live" ink
   *    (the old design drew finished segments on the static canvas and only
   *    the head on the dynamic one; with two independently presented
   *    low-latency canvases that boundary flickered / shimmered),
   *  - the tip can never differ from what is committed at pen-up,
   *  - there are no antialiasing seams between per-frame segments.
   * The cost is one path stroke of the points so far per frame (GPU raster),
   * far below a millisecond for ordinary handwriting strokes.
   */
  function drawPenHead(X: PenState, pred: number[], withIcon = true) {
    const ctx = getDynamicCtx();
    if (!ctx) return;

    const p = X.pts;
    const n = p.length >> 1;

    // PERF 1/2: once the live part of a long stroke exceeds BAKE_AFTER samples,
    // everything older than LIVE_WINDOW samples is stroked ONCE onto the frozen
    // canvas and never touched again.
    if (X.bakeOk && n - 2 - X.baked > BAKE_AFTER) {
      bakeChunk(X, n - 2 - LIVE_WINDOW);
    }

    // PERF 2/2: wipe only what the previous frame drew (window + prediction +
    // cursor artwork) and put the baked ink back underneath it.
    if (X.headBox) eraseLive(X.headBox, X.baked > 0);

    const lx = p[(n - 1) * 2];
    const ly = p[(n - 1) * 2 + 1];

    setLiveTransform(ctx);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = X.size;
    ctx.strokeStyle = X.color;
    ctx.fillStyle = X.color;

    // bounds of everything painted by THIS frame (the live window, not the
    // whole stroke, once part of it is baked)
    let x0 = X.x0,
      x1 = X.x1,
      y0 = X.y0,
      y1 = X.y1;
    if (X.baked > 0) {
      x0 = Infinity;
      y0 = Infinity;
      x1 = -Infinity;
      y1 = -Infinity;
      for (let i = X.baked; i < n; i++) {
        const px = p[i * 2],
          py = p[i * 2 + 1];
        if (px < x0) x0 = px;
        if (px > x1) x1 = px;
        if (py < y0) y0 = py;
        if (py > y1) y1 = py;
      }
    }

    if (n === 1 && !pred.length) {
      ctx.beginPath();
      ctx.arc(lx, ly, X.size / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      if (X.baked > 0) tracePenFrom(ctx, p, X.baked, pred);
      else tracePen(ctx, p, pred);
      ctx.stroke();
      for (let i = 0; i < pred.length; i += 2) {
        const bx = pred[i],
          by = pred[i + 1];
        if (bx < x0) x0 = bx;
        if (bx > x1) x1 = bx;
        if (by < y0) y0 = by;
        if (by > y1) y1 = by;
      }
    }

    const pad = X.size / 2 + 3;
    let bx0 = Math.floor(x0 - pad);
    let by0 = Math.floor(y0 - pad);
    let bx1 = bx0 + Math.ceil(x1 - x0 + pad * 2) + 1;
    let by1 = by0 + Math.ceil(y1 - y0 + pad * 2) + 1;

    // Paint the pen icon INTO the canvas, hot-spot exactly on the ink tip (the
    // predicted tip when there is one), in the same draw call as the ink.
    // Used for pen AND mouse strokes: the real cursor is hidden while a stroke
    // is in progress, so the icon can never be seen lagging behind the ink.
    if (withIcon) {
      const pc = (dynamicRef.current as unknown as {
        __penCursor?: PenCursorState;
      } | null)?.__penCursor;
      if (pc && pc.inStroke) {
        const bmp = pc.getBitmap(dpr());
        if (bmp) {
          const tipX = pred.length ? pred[pred.length - 2] : lx;
          const tipY = pred.length ? pred[pred.length - 1] : ly;
          // snap to whole device pixels so the bitmap stays razor sharp
          const dd = dpr();
          const ox = Math.round((tipX - pc.hx) * dd) / dd;
          const oy = Math.round((tipY - pc.hy) * dd) / dd;
          ctx.drawImage(bmp, ox, oy, 32, 32);
          bx0 = Math.min(bx0, Math.floor(ox) - 1);
          by0 = Math.min(by0, Math.floor(oy) - 1);
          bx1 = Math.max(bx1, Math.ceil(ox + 32) + 1);
          by1 = Math.max(by1, Math.ceil(oy + 32) + 1);
        }
      }
    }

    X.headBox = { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 };
  }

  /**
   * Pen-up hand-off. The finished stroke was just painted on the static canvas;
   * the two canvases are presented independently, so clearing the live copy in
   * the same frame could flash a one-frame gap. The live copy is pixel-identical,
   * so it is simply kept for two frames and removed afterwards.
   */
  function handoffClear(b: Box | null) {
    if (!b) return;
    const tok = ++handoffTok.current;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (handoffTok.current === tok && !ix.current) {
          clearLive(b);
          lastIdleBoundsRef.current = null;
          lastIdleSigRef.current = "";
          scheduleIdle();
        }
      }),
    );
  }

  function drawShapePreview(X: ShapeState) {
    const ctx = getDynamicCtx();
    if (!ctx) return;
    if (X.previewBox) clearLive(X.previewBox);
    setLiveTransform(ctx);

    const g = shapeGeom(X);
    if (X.tool === "clip") {
      const box = {
        x: Math.min(g.p[0], g.p[2]),
        y: Math.min(g.p[1], g.p[3]),
        w: Math.abs(g.p[0] - g.p[2]),
        h: Math.abs(g.p[1] - g.p[3]),
      };
      drawMarquee(ctx, box);
      X.previewBox = inflate(box, 6);
      return;
    }
    const stroke: Stroke = {
      points: [],
      color: X.color,
      size: X.size,
      tool: X.tool,
      start: X.startB,
      end: g.endB,
    };
    paintStroke(ctx, stroke, g.p);
    if (X.startHint)
      drawAnchorHints(ctx, X.startHint.box, X.startB?.anchor ?? null);
    if (g.hint) drawAnchorHints(ctx, g.hint.box, g.endB?.anchor ?? null);

    const b = elementBounds(stroke, g.p);
    X.previewBox = inflate(b, 6);
  }

  /**
   * Capture a CSS-pixel region from the page canvas under the ink layer,
   * compositing any already-drawn ink that falls inside the box.
   * Returns a JPEG data URL (size-capped) or null.
   */
  function captureRegion(box: Box): string | null {
    const dyn = dynamicRef.current;
    const stat = staticRef.current;
    if (!dyn || box.w < 4 || box.h < 4) return null;

    // Soft cap: keep stamps small for RAM / save size / GPU upload cost.
    // 1600 CSS-px on the long edge is plenty for slide snips on retina.
    const MAX_EDGE = 1600;
    const scaleDown = Math.min(1, MAX_EDGE / Math.max(box.w, box.h));
    const outW = Math.max(1, Math.round(box.w * scaleDown));
    const outH = Math.max(1, Math.round(box.h * scaleDown));

    // Find the page bitmap canvas (sibling under a common ancestor).
    let page: HTMLCanvasElement | null = null;
    let node: HTMLElement | null = dyn.parentElement;
    for (let depth = 0; depth < 8 && node; depth++, node = node.parentElement) {
      const canvases = node.querySelectorAll("canvas");
      for (const c of Array.from(canvases)) {
        if (c === dyn || c === stat) continue;
        const cv = c as HTMLCanvasElement;
        if (cv.width > 0 && cv.height > 0) {
          page = cv;
          break;
        }
      }
      if (page) break;
    }

    const out = document.createElement("canvas");
    out.width = outW;
    out.height = outH;
    const octx = out.getContext("2d", { alpha: true });
    if (!octx) return null;
    // Draw in output pixel space directly (no extra DPR blow-up)
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = "medium";
    octx.fillStyle = "#ffffff";
    octx.fillRect(0, 0, outW, outH);

    if (page) {
      const pr = page.getBoundingClientRect();
      const dr = dyn.getBoundingClientRect();
      if (pr.width > 1 && pr.height > 1 && dr.width > 1 && dr.height > 1) {
        const scaleX = dyn.clientWidth / dr.width;
        const scaleY = dyn.clientHeight / dr.height;
        const pageLeft = (pr.left - dr.left) * scaleX;
        const pageTop = (pr.top - dr.top) * scaleY;
        const pageW = pr.width * scaleX;
        const pageH = pr.height * scaleY;

        // source rect in page bitmap pixels, clamped
        let bx = ((box.x - pageLeft) / pageW) * page.width;
        let by = ((box.y - pageTop) / pageH) * page.height;
        let bw = (box.w / pageW) * page.width;
        let bh = (box.h / pageH) * page.height;
        // clamp to page bitmap
        if (bx < 0) {
          bw += bx;
          bx = 0;
        }
        if (by < 0) {
          bh += by;
          by = 0;
        }
        if (bx + bw > page.width) bw = page.width - bx;
        if (by + bh > page.height) bh = page.height - by;
        if (bw > 1 && bh > 1) {
          try {
            octx.drawImage(page, bx, by, bw, bh, 0, 0, outW, outH);
          } catch (e) {
            console.warn("[clip] page draw failed", e);
          }
        }
      }
    }

    // Composite existing ink in the region (static layer) — cheap if small
    if (stat && stat.width > 0 && stat.height > 0) {
      try {
        const sw = stat.clientWidth || dyn.clientWidth;
        const sh = stat.clientHeight || dyn.clientHeight;
        if (sw > 0 && sh > 0) {
          let sx = (box.x / sw) * stat.width;
          let sy = (box.y / sh) * stat.height;
          let bw = (box.w / sw) * stat.width;
          let bh = (box.h / sh) * stat.height;
          if (sx < 0) {
            bw += sx;
            sx = 0;
          }
          if (sy < 0) {
            bh += sy;
            sy = 0;
          }
          if (sx + bw > stat.width) bw = stat.width - sx;
          if (sy + bh > stat.height) bh = stat.height - sy;
          if (bw > 1 && bh > 1)
            octx.drawImage(stat, sx, sy, bw, bh, 0, 0, outW, outH);
        }
      } catch (e) {
        console.warn("[clip] ink composite failed", e);
      }
    }

    try {
      // JPEG is far smaller than PNG for photo/slide content → less RAM in
      // stroke.image, faster JSON save, cheaper GPU texture upload on paste.
      // quality 0.82 keeps text on slides readable without huge payloads.
      return out.toDataURL("image/jpeg", 0.82);
    } catch (e) {
      console.warn("[clip] toDataURL failed", e);
      return null;
    }
  }
  function drawHlPreview(X: HlState) {
    const ctx = getDynamicCtx();
    if (!ctx) return;
    if (X.previewBox) clearLive(X.previewBox);
    setLiveTransform(ctx);

    const rects = highlightRects(
      cfg.current.textLines || [],
      X.ax,
      X.ay,
      X.cx,
      X.cy,
      cfg.current.size,
    );
    if (!rects.length) {
      X.previewBox = null;
      return;
    }
    const flat: number[] = [];
    for (const r of rects) flat.push(r[0], r[1], r[2], r[3]);
    paintStroke(
      ctx,
      { points: [], color: cfg.current.color, size: 1, tool: "highlight-rect" },
      flat,
    );
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const r of rects) {
      if (r[0] < x0) x0 = r[0];
      if (r[1] < y0) y0 = r[1];
      if (r[2] > x1) x1 = r[2];
      if (r[3] > y1) y1 = r[3];
    }
    X.previewBox = { x: x0 - 3, y: y0 - 3, w: x1 - x0 + 6, h: y1 - y0 + 6 };
  }

  function drawTransformPreview(X: TransformState) {
    const ctx = getDynamicCtx();
    if (!ctx) return;
    if (X.previewBox) clearLive(X.previewBox);
    setLiveTransform(ctx);

    const fn = transformFn(X);
    const out = computeTransformed(X.movers, X.deps, fn);
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const s of X.movers.concat(X.deps)) {
      const q = out.get(s.id!);
      if (q) {
        paintStroke(ctx, s, q);
        const b = elementBounds(s, q);
        if (b.x < x0) x0 = b.x;
        if (b.y < y0) y0 = b.y;
        if (b.x + b.w > x1) x1 = b.x + b.w;
        if (b.y + b.h > y1) y1 = b.y + b.h;
      }
    }
    const info = selectionInfo(out);
    if (info) drawSelectionUI(ctx, info);
    if (x0 === Infinity) {
      X.previewBox = null;
      return;
    }
    X.previewBox = { x: x0 - 20, y: y0 - 20, w: x1 - x0 + 40, h: y1 - y0 + 40 };
  }

  function drawEndpointPreview(X: EndpointState) {
    const ctx = getDynamicCtx();
    if (!ctx) return;
    if (X.previewBox) clearLive(X.previewBox);
    setLiveTransform(ctx);

    const s = X.stroke;
    const base = geom(s).pts;
    const q = base.slice();
    let nx = X.cx,
      ny = X.cy;
    let bind: Binding | null = null;
    let hint: BindHit | null = null;
    if (kindOf(s) === "arrow") {
      const b = findBind(nx, ny);
      if (b) {
        hint = b;
        bind = { id: b.id, anchor: b.anchor };
        [nx, ny] = anchorPoint(b.box, b.anchor);
      }
    }
    if (!bind && mods.current.shift) {
      const o = X.which === 0 ? 2 : 0;
      const [dx, dy] = snap45(nx - q[o], ny - q[o + 1]);
      nx = q[o] + dx;
      ny = q[o + 1] + dy;
    }
    q[X.which] = nx;
    q[X.which + 1] = ny;
    const ns: Stroke = {
      ...s,
      start: X.which === 0 ? bind : s.start,
      end: X.which === 2 ? bind : s.end,
    };
    paintStroke(ctx, ns, q);
    if (hint) drawAnchorHints(ctx, hint.box, bind?.anchor ?? null);
    const info = selectionInfo(new Map([[s.id!, q]]));
    if (info) drawSelectionUI(ctx, info);
    const b = elementBounds(ns, q);
    X.previewBox = inflate(b, 12);
  }

  function scheduleIdle() {
    if (!rafRef.current) rafRef.current = requestAnimationFrame(idleFrame);
  }

  /**
   * PERF: fully rewritten idle frame.
   *
   * Old behaviour: on EVERY hover pointermove we cleared the ENTIRE dynamic
   * canvas (potentially millions of pixels at devicePixelRatio 2×) and
   * redrew the whole overlay. On systems with high-polling-rate mice / large
   * canvases this was the dominant CPU cost of the whole app.
   *
   * New behaviour:
   *   • We compute a cheap signature of what should be on screen.
   *   • If the signature is unchanged since the last frame → do nothing.
   *   • Otherwise clear ONLY the previous bounds and redraw the new overlay.
   *
   * Visual result: identical. CPU cost: typically 0 (no-op) or a tiny
   * (~40×40 px) clear+draw for the eraser ring.
   */
  function idleFrame() {
    rafRef.current = 0;
    if (ix.current) return;
    const ctx = getDynamicCtx();
    if (!ctx) return;

    const t = cfg.current.tool;
    let sig = "";
    let drawFn: (() => Box | null) | null = null;

    if (t === "select") {
      const info = selectionInfo();
      const textRects = selectedTextRef.current?.rects ?? [];
      const textBounds = textSelectionBounds(textRects);
      let textHash = 0;
      for (const r of textRects) {
        textHash = (textHash * 31 + r[0] + r[1] + r[2] + r[3]) | 0;
      }
      if (!info && !textBounds) {
        sig = "";
      } else if (info?.bbox) {
        const b = info.bbox;
        let hash = 0;
        for (const bx of info.boxes) {
          hash = (hash * 31 + bx.x + bx.y + bx.w + bx.h) | 0;
        }
        sig = `s:${info.boxes.length}:${hash}:t:${textHash}`;
        drawFn = () => {
          drawSelectionUI(ctx, info);
          drawTextSelectionRects(ctx, textRects);
          const combined = textBounds ? unionBoxes([b, textBounds])! : b;
          const pad = 10;
          return {
            x: combined.x - pad,
            y: combined.y - pad,
            w: combined.w + pad * 2,
            h: combined.h + pad * 2,
          };
        };
      } else if (info?.endpoints) {
        let hash = 0;
        let x0 = Infinity,
          y0 = Infinity,
          x1 = -Infinity,
          y1 = -Infinity;
        for (const [ex, ey] of info.endpoints) {
          hash = (hash * 31 + ex + ey) | 0;
          if (ex < x0) x0 = ex;
          if (ex > x1) x1 = ex;
          if (ey < y0) y0 = ey;
          if (ey > y1) y1 = ey;
        }
        sig = `e:${hash}:t:${textHash}`;
        drawFn = () => {
          drawSelectionUI(ctx, info);
          drawTextSelectionRects(ctx, textRects);
          const endpointsBox = { x: x0 - 10, y: y0 - 10, w: x1 - x0 + 20, h: y1 - y0 + 20 };
          if (!textBounds) return endpointsBox;
          return unionBoxes([endpointsBox, textBounds])!;
        };
      } else if (textBounds) {
        sig = `t:${textHash}`;
        drawFn = () => {
          drawTextSelectionRects(ctx, textRects);
          return inflate(textBounds, 4);
        };
      }
    } else if (t === "arrow" && hover.current) {
      const b = findBind(hover.current.x, hover.current.y);
      if (b) {
        sig = `a:${b.id}:${b.anchor}`;
        const hb = b.box;
        drawFn = () => {
          drawAnchorHints(ctx, hb, b.anchor);
          const pad = 10;
          return {
            x: hb.x - pad,
            y: hb.y - pad,
            w: hb.w + pad * 2,
            h: hb.h + pad * 2,
          };
        };
      }
    } else if (t === "eraser" && hover.current) {
      const h = hover.current;
      const r = (cfg.current.size * 3) / 2;
      sig = `r:${h.x.toFixed(1)}:${h.y.toFixed(1)}:${r}`;
      drawFn = () => {
        drawEraserRing(ctx, h.x, h.y, r);
        return { x: h.x - r - 2, y: h.y - r - 2, w: r * 2 + 4, h: r * 2 + 4 };
      };
    }

    if (sig === lastIdleSigRef.current) return; // Nothing changed — zero cost.

    if (lastIdleBoundsRef.current) clearLive(lastIdleBoundsRef.current);
    lastIdleBoundsRef.current = null;
    lastIdleSigRef.current = sig;

    if (drawFn) {
      setLiveTransform(ctx);
      lastIdleBoundsRef.current = drawFn();
    }
  }

  /**
   * PERF: setCursor now uses a ref to bail out BEFORE calling React's
   * setState. This prevents React from scheduling a re-render check on every
   * single mouse move (which was a non-trivial cost on 120–1000 Hz devices).
   */
  const setCursor = (v: string) => {
    if (v !== cursorRef.current) {
      cursorRef.current = v;
      setHoverCursor(v);
    }
  };

  function setActive() {
    const m = me.current;
    if (activeInk && activeInk.token !== m.token) activeInk.clearSelection();
    activeInk = m;
  }

  /**
   * Feeds one RAW sample through the noise filter and appends the filtered
   * point. The filter sees every sample (even those that end up skipped as too
   * close) so its speed estimate stays correct.
   */
  function addPenPoint(X: PenState, x: number, y: number, t: number): boolean {
    if (t > X.lastT) X.lastT = t;
    const [fx, fy] = X.flt.filter(x, y, t);
    const p = X.pts;
    const n = p.length;
    if (n) {
      const dx = fx - p[n - 2];
      const dy = fy - p[n - 1];
      if (dx * dx + dy * dy < MIN_DIST2) return false;
    }
    p.push(fx, fy);
    if (fx < X.x0) X.x0 = fx;
    if (fx > X.x1) X.x1 = fx;
    if (fy < X.y0) X.y0 = fy;
    if (fy > X.y1) X.y1 = fy;
    return true;
  }

  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    if (ix.current) {
      // A pointerdown while a stroke is "active" means its pointerup/cancel was
      // lost (driver glitch, focus change, pen leaving the digitiser range...).
      // Never let that freeze writing: commit what we have and start fresh.
      const old = ix.current as unknown as {
        pid: number;
        cx?: number;
        cy?: number;
      };
      if (old.pid === e.pointerId || e.pointerType === "pen") {
        const r0 = rectRef.current;
        const sc = rectScaleRef.current || 1;
        finish(
          {
            pointerId: old.pid,
            clientX: r0 ? r0.left + (old.cx ?? 0) * sc : 0,
            clientY: r0 ? r0.top + (old.cy ?? 0) * sc : 0,
            shiftKey: false,
            altKey: false,
            pointerType: e.pointerType,
            nativeEvent: {},
            preventDefault: () => {},
            stopPropagation: () => {},
          } as unknown as React.PointerEvent<HTMLCanvasElement>,
          true,
        );
        if (ix.current) ix.current = null;
      } else {
        return;
      }
    }
    // Tablet secondary button / mouse right-click → canvas context menu
    // (Windows Ink often never fires a real `contextmenu` event for pen buttons).
    const isSecondary =
      e.button === 2 ||
      (e.pointerType === "pen" &&
        e.button !== 0 &&
        e.button !== 1 &&
        (e.buttons & 2) !== 0);
    if (isSecondary) {
      e.preventDefault();
      e.stopPropagation();
      try {
        (e.currentTarget as HTMLCanvasElement).setPointerCapture?.(e.pointerId);
        (e.currentTarget as HTMLCanvasElement).releasePointerCapture?.(e.pointerId);
      } catch {}
      openCanvasMenu(e.clientX, e.clientY);
      return;
    }
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (e.pointerType === "touch" && performance.now() < penUntil.current)
      return;
    const c = dynamicRef.current;
    if (!c) return;

    // a Text-tool editor that is still open is finished by any new click
    if (openEditorCommit) openEditorCommit();

    hasDrawnRef.current = true;
    markInking();

    const t = cfg.current.tool;
    const rect = c.getBoundingClientRect();
    rectRef.current = rect;
    rectScaleRef.current = computeRectScale(c, rect);
    hoverRectCacheRef.current = {
      rect,
      scale: rectScaleRef.current,
      time: performance.now(),
    };
    const [x, y] = toCanvasCoords(e.clientX, e.clientY, rect);
    mods.current = { shift: e.shiftKey, alt: e.altKey };
    setActive();

    if (t === "text") {
      // The editor opens right AFTER the click is released: pen / touch
      // devices fire their compatibility mouse events at that moment, which
      // would otherwise steal the focus from the new <textarea>.
      const hit = hitText(x, y);
      let opened = false;
      const open = () => {
        if (opened) return;
        opened = true;
        off();
        if (hit) beginTextEdit(hit);
        else beginNewText(x, y);
      };
      const onUp = () => {
        setTimeout(open, 25);
      };
      const off = () => {
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("pointercancel", onUp, true);
      };
      window.addEventListener("pointerup", onUp, true);
      window.addEventListener("pointercancel", onUp, true);
      setTimeout(open, 900);
      return;
    }

    try {
      c.setPointerCapture(e.pointerId);
    } catch {}
    if (e.pointerType === "pen") penUntil.current = Infinity;
    hover.current = null;
    hoverRawRef.current = null;
    lastPrevRef.current.x = NaN;
    lastPrevRef.current.y = NaN;
    lastPrevRef.current.m = -1;
    handoffTok.current++; // cancel a pending post-stroke clear of the previous stroke
    clearLiveAll();

    const { color, size } = cfg.current;

    switch (t) {
      case "pen": {
        const t0 = evT(e.nativeEvent);
        const flt = new PointFilter(filterFor(e.pointerType));
        flt.filter(x, y, t0); // seeds the filter; the first point is kept as-is
        const X: PenState = {
          kind: "pen",
          pts: [x, y],
          headBox: null,
          predTimer: null,
          color,
          size,
          pid: e.pointerId,
          cx: x,
          cy: y,
          ptype: e.pointerType,
          flt,
          lastT: t0,
          x0: x,
          y0: y,
          x1: x,
          y1: y,
          baked: 0,
          bakeOk: OPAQUE_COLOR.test(color),
        };
        ix.current = X;
        if (e.pointerType === "pen" || e.pointerType === "mouse") {
          const pc = (c as unknown as { __penCursor?: PenCursorState })
            .__penCursor;
          // Only take over the cursor if the artwork can really be painted.
          if (pc && pc.img && pc.getBitmap(dpr())) {
            pc.active = () => ix.current?.kind === "pen";
            pc.setStroke(true, e.pointerType);
          }
        }
        drawPenHead(X, []);
        break;
      }

      case "eraser": {
        const X: EraseState = {
          kind: "erase",
          R: (size * 3) / 2,
          lx: x,
          ly: y,
          snap: linesRef.current,
          changed: false,
          pid: e.pointerId,
          cx: x,
          cy: y,
          ringBox: null,
          dirty: false,
          dirtyBox: null,
        };
        ix.current = X;
        eraseSegment(X, x, y, x, y);
        flushEraseDirty(X);
        const ctx = getDynamicCtx()!;
        setLiveTransform(ctx);
        drawEraserRing(ctx, x, y, X.R);
        X.ringBox = eraserRingBox(x, y, X.R);
        break;
      }

      case "highlighter": {
        const X: HlState = {
          kind: "hl",
          ax: x,
          ay: y,
          cx: x,
          cy: y,
          previewBox: null,
          pid: e.pointerId,
        };
        ix.current = X;
        drawHlPreview(X);
        break;
      }

      case "clip":
      case "rectangle":
      case "circle":
      case "line":
      case "arrow": {
        let sx = x,
          sy = y;
        let startB: Binding | null = null;
        let startHint: BindHit | null = null;
        if (t === "arrow") {
          const b = findBind(x, y);
          if (b) {
            startHint = b;
            startB = { id: b.id, anchor: b.anchor };
            [sx, sy] = anchorPoint(b.box, b.anchor);
          }
        }
        const X: ShapeState = {
          kind: "shape",
          tool: t,
          sx,
          sy,
          cx: x,
          cy: y,
          startB,
          startHint,
          previewBox: null,
          color,
          size,
          pid: e.pointerId,
        };
        ix.current = X;
        break;
      }

      case "select": {
        const h = hitHandle(x, y);
        if (h && h.type === "end") {
          selectedTextRef.current = null;
          const s = selected()[0];
          hiddenRef.current = new Set([s.id!]);
          redrawStatic();
          const X: EndpointState = {
            kind: "endpoint",
            stroke: s,
            which: h.which,
            cx: x,
            cy: y,
            previewBox: null,
            pid: e.pointerId,
          };
          ix.current = X;
        } else if (h && h.type === "handle") {
          selectedTextRef.current = null;
          const info = selectionInfo()!;
          startTransform("resize", x, y, info.bbox!, h.id, e.pointerId);
        } else {
          const hit = hitTop(x, y);
          if (hit && kindOf(hit) === "text" && !e.shiftKey) {
            const now = performance.now();
            const lc = lastTextClick.current;
            const editOnClick = !!lc && lc.id === hit.id && now - lc.t < 450;
            const alreadySelected = selRef.current.has(hit.id!);
            selectedTextRef.current = null;

            // Once a text block is selected, dragging it moves the whole object.
            // A quick second click keeps the familiar double-click-to-edit path.
            if (alreadySelected && !editOnClick) {
              lastTextClick.current = { id: hit.id!, t: now };
              startTransform("move", x, y, null, null, e.pointerId);
            } else {
              lastTextClick.current = { id: hit.id!, t: now };
              const lines = textLinesForStroke(hit);
              // A character drag is not an object drag. Remove the source text
              // block from the object selection so an asynchronous clipboard
              // fallback cannot accidentally cut the entire annotation.
              const keep = new Set(selRef.current);
              keep.delete(hit.id!);
              selRef.current = keep;
              ix.current = {
                kind: "text-select",
                lines,
                ax: x,
                ay: y,
                cx: x,
                cy: y,
                sourceStrokeId: hit.id,
                editOnClick,
                previewBox: null,
                pid: e.pointerId,
              };
            }
          } else if (hit) {
            selectedTextRef.current = null;
            const id = hit.id!;
            if (e.shiftKey) {
              if (selRef.current.has(id)) {
                const ns = new Set(selRef.current);
                ns.delete(id);
                selRef.current = ns;
                try { c.releasePointerCapture(e.pointerId); } catch {}
                scheduleIdle();
                if (e.pointerType === "pen") penUntil.current = performance.now() + 600;
                return;
              }
              selRef.current = new Set(selRef.current).add(id);
            } else if (!selRef.current.has(id)) {
              selRef.current = new Set([id]);
            }
            startTransform("move", x, y, null, null, e.pointerId);
          } else if (!e.shiftKey && hitPdfText(x, y)) {
            selectedTextRef.current = null;
            selRef.current = new Set();
            ix.current = {
              kind: "text-select",
              lines: pdfTextForSelect(),
              ax: x,
              ay: y,
              cx: x,
              cy: y,
              previewBox: null,
              pid: e.pointerId,
            };
          } else {
            selectedTextRef.current = null;
            const keep = e.shiftKey ? new Set<string>(selRef.current) : new Set<string>();
            selRef.current = new Set(keep);
            const X: MarqueeState = {
              kind: "marquee",
              ax: x,
              ay: y,
              cx: x,
              cy: y,
              base: keep,
              previewBox: null,
              pid: e.pointerId,
            };
            ix.current = X;
          }
        }
        break;
      }
    }
  }

  function startTransform(
    k: "move" | "resize",
    x: number,
    y: number,
    box: Box | null,
    handle: HandleId | null,
    pid: number,
  ) {
    const movers = selected();
    const ids = new Set(movers.map((s) => s.id!));
    const deps = findDeps(ids);
    hiddenRef.current = new Set([...ids, ...deps.map((s) => s.id!)]);
    redrawStatic();
    const X: TransformState = {
      kind: k,
      sx: x,
      sy: y,
      cx: x,
      cy: y,
      movers,
      deps,
      ids,
      box,
      handle,
      previewBox: null,
      pid,
    };
    ix.current = X;
  }

  function updateHoverCursor(x: number, y: number) {
    const t = cfg.current.tool;
    if (t !== "select") return;

    // PERF: skip hit-testing if the pointer is at the exact same position
    // (common on some OSes that emit redundant pointermove events).
    const last = lastHitPosRef.current;
    if (last && last.x === x && last.y === y) return;
    lastHitPosRef.current = { x, y };

    // Selection handles must win over the I-beam. Otherwise text objects look
    // selectable but their resize handles can never be reached with the mouse.
    const h = hitHandle(x, y);
    if (h) {
      setCursor(h.type === "end" ? "crosshair" : HANDLE_CURSOR[h.id]);
      return;
    }

    const textHit = hitText(x, y);
    if (textHit || hitPdfText(x, y)) {
      setCursor(textHit && selRef.current.has(textHit.id!) ? "move" : "text");
      return;
    }

    // Nothing selected -> no move cursor is possible, so the O(n) hit test
    // over every stroke can be skipped entirely.
    if (!selRef.current.size) {
      setCursor("default");
      return;
    }

    // The "move" cursor only appears when the TOP-most hit stroke is selected,
    // so if the pointer is nowhere near any selected stroke the answer is
    // "default" without scanning the whole page.
    let nearSelected = false;
    for (const s of selected()) {
      const b = geom(s).box;
      const pad = 8 + (s.size || 0);
      if (
        x >= b.x - pad &&
        x <= b.x + b.w + pad &&
        y >= b.y - pad &&
        y <= b.y + b.h + pad
      ) {
        nearSelected = true;
        break;
      }
    }
    if (!nearSelected) {
      setCursor("default");
      return;
    }

    const hit = hitTop(x, y);
    setCursor(hit && selRef.current.has(hit.id!) ? "move" : "default");
  }

  /**
   * PERF: hover handling for select/arrow/eraser is rAF-throttled so we do at
   * most ONE layout read, ONE hit-test and ONE overlay redraw per animation
   * frame no matter how many pointermove events the OS fires. The pointermove
   * handler itself now only stores the raw client coordinates.
   */
  function processHover() {
    hoverRafRef.current = 0;
    if (ix.current) return;
    const raw = hoverRawRef.current;
    if (!raw) return;
    const c = dynamicRef.current;
    if (!c) return;
    const t = cfg.current.tool;
    if (!HOVER_TOOLS.has(t)) return;

    const { rect, scale } = getHoverRect(c);
    const x = (raw.x - rect.left) / scale;
    const y = (raw.y - rect.top) / scale;
    hover.current = { x, y };
    rectRef.current = rect;
    rectScaleRef.current = scale;

    if (t === "select") updateHoverCursor(x, y);
    scheduleIdle();
  }

  function scheduleHover() {
    if (!hoverRafRef.current) {
      hoverRafRef.current = requestAnimationFrame(processHover);
    }
  }

  function drawMarqueePreview(X: MarqueeState) {
    const ctx = getDynamicCtx();
    if (!ctx) return;
    if (X.previewBox) clearLive(X.previewBox);
    setLiveTransform(ctx);

    const r: Box = {
      x: Math.min(X.ax, X.cx),
      y: Math.min(X.ay, X.cy),
      w: Math.abs(X.ax - X.cx),
      h: Math.abs(X.ay - X.cy),
    };
    const hits = new Set<string>(X.base);
    for (const s of linesRef.current)
      if (strokeInRect(s, geom(s).pts, r)) hits.add(s.id!);
    selRef.current = hits;
    drawMarquee(ctx, r);
    const textLines = pdfTextForSelect();
    const textRects = selectionRects(textLines, X.ax, X.ay, X.cx, X.cy, "box");
    selectedTextRef.current = {
      text: selectedTextFromRects(textLines, textRects),
      rects: textRects,
    };
    drawTextSelectionRects(ctx, textRects);
    const info = selectionInfo();
    if (info) {
      ctx.save();
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.7;
      for (const b of info.boxes)
        ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w, b.h);
      ctx.restore();
    }
    X.previewBox = inflate(r, 20);
  }

  /** Draws the latest state of the active (non-pen, non-eraser) interaction. */
  function runPreview() {
    previewRafRef.current = 0;
    const X = ix.current;
    if (!X) return;
    switch (X.kind) {
      case "shape":
        drawShapePreview(X);
        break;
      case "hl":
        drawHlPreview(X);
        break;
      case "move":
      case "resize":
        drawTransformPreview(X);
        break;
      case "endpoint":
        drawEndpointPreview(X);
        break;
      case "marquee":
        drawMarqueePreview(X);
        break;
      case "text-select":
        drawTextSelectPreview(X);
        break;
    }
  }

  function schedulePreview() {
    if (!previewRafRef.current)
      previewRafRef.current = requestAnimationFrame(runPreview);
  }

  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    const X = ix.current;
    const c = dynamicRef.current;
    if (!c) return;
    mods.current = { shift: e.shiftKey, alt: e.altKey };

    if (!X) {
      if (e.pointerType === "touch") return;
      // A hovering pen means "about to write": keep heavy saves out of the way.
      if (e.pointerType === "pen") markInking();
      const t = cfg.current.tool;
      // PERF: tools that don't produce hover feedback exit immediately,
      // skipping getBoundingClientRect() entirely on every pointermove.
      if (!HOVER_TOOLS.has(t)) return;

      // PERF: just remember the raw position; all real work happens once per
      // frame inside processHover().
      const raw = hoverRawRef.current;
      if (raw) {
        raw.x = e.clientX;
        raw.y = e.clientY;
      } else {
        hoverRawRef.current = { x: e.clientX, y: e.clientY };
      }
      scheduleHover();
      return;
    }

    if (e.pointerId !== X.pid) return;
    const r = rectRef.current;
    if (!r) return;
    const [cxScaled, cyScaled] = toCanvasCoords(e.clientX, e.clientY, r);

    const ne = e.nativeEvent as PointerEvent & {
      getPredictedEvents?: () => PointerEvent[];
      getCoalescedEvents?: () => PointerEvent[];
    };
    X.cx = cxScaled;
    X.cy = cyScaled;

    if (X.kind === "pen") {
      markInking();
      if (!(RAW_SUPPORTED && X.rawSeen)) {
        const co = ne.getCoalescedEvents?.();
        const list = co && co.length ? co : [ne];
        let added = false;
        for (const ev of list) {
          const [ex, ey] = toCanvasCoords(ev.clientX, ev.clientY, r);
          if (addPenPoint(X, ex, ey, evT(ev))) added = true;
        }
        if (!added) return;
      }
      // (when raw samples are flowing, points were already added by
      //  rawPen(); this frame-aligned event only refreshes the prediction)

      const pred: number[] = [];
      // A mouse has no meaningful prediction; pen/touch only.
      const pe = X.ptype !== "mouse" ? ne.getPredictedEvents?.() : undefined;
      if (pe && pe.length) {
        const n = X.pts.length;
        let lx = X.pts[n - 2],
          ly = X.pts[n - 1];
        // Reject wild predictions: a jump far larger than the recent step is
        // an extrapolation error and would show as a flick at the tip.
        const ref =
          n >= 4 ? Math.hypot(lx - X.pts[n - 4], ly - X.pts[n - 3]) : 0;
        const maxJump = Math.max(12, ref * 4);
        for (let i = 0; i < pe.length && i < MAX_PREDICTED; i++) {
          const [qx, qy] = toCanvasCoords(pe[i].clientX, pe[i].clientY, r);
          const d2 = (qx - lx) ** 2 + (qy - ly) ** 2;
          if (d2 < 0.25) continue;
          if (d2 > maxJump * maxJump) break;
          pred.push(qx, qy);
          lx = qx;
          ly = qy;
        }
      }
      drawPenHead(X, pred);

      if (X.predTimer) clearTimeout(X.predTimer);
      X.predTimer = pred.length
        ? setTimeout(() => {
            X.predTimer = null;
            if (ix.current === X) drawPenHead(X, []);
          }, PREDICT_TTL_MS)
        : null;
      return;
    }

    if (X.kind === "erase") {
      const co = ne.getCoalescedEvents?.();
      const list = co && co.length ? co : [ne];
      for (const ev of list) {
        const [px, py] = toCanvasCoords(ev.clientX, ev.clientY, r);
        eraseSegment(X, X.lx, X.ly, px, py);
        X.lx = px;
        X.ly = py;
      }
      // PERF: ONE repaint per event (not one per coalesced sample) and clear
      // only the old ring rect, not the whole overlay canvas.
      flushEraseDirty(X);
      const ctx = getDynamicCtx()!;
      if (X.ringBox) clearLive(X.ringBox);
      setLiveTransform(ctx);
      drawEraserRing(ctx, X.cx, X.cy, X.R);
      X.ringBox = eraserRingBox(X.cx, X.cy, X.R);
      return;
    }

    // shape / hl / move / resize / endpoint / marquee:
    // PERF: skip if nothing changed, otherwise coalesce into one draw per frame.
    const mk = (e.shiftKey ? 1 : 0) | (e.altKey ? 2 : 0);
    const lp = lastPrevRef.current;
    if (lp.x === cxScaled && lp.y === cyScaled && lp.m === mk) return;
    lp.x = cxScaled;
    lp.y = cyScaled;
    lp.m = mk;
    schedulePreview();
  }

  /**
   * Native `pointerrawupdate` handler: commits pen samples immediately at the
   * device rate instead of waiting for the next frame-aligned `pointermove`.
   */
  function rawPen(ev: PointerEvent) {
    const X = ix.current;
    if (!X || X.kind !== "pen" || ev.pointerId !== X.pid) return;
    const r = rectRef.current;
    if (!r) return;
    markInking();
    X.rawSeen = true;
    const co = (ev as any).getCoalescedEvents?.() as PointerEvent[] | undefined;
    const list = co && co.length ? co : [ev];
    let added = false;
    for (const s of list) {
      const [sx, sy] = toCanvasCoords(s.clientX, s.clientY, r);
      if (addPenPoint(X, sx, sy, evT(s))) added = true;
    }
    if (!added) return;
    drawPenHead(X, []);
  }

  function finish(e: React.PointerEvent<HTMLCanvasElement>, ok: boolean) {
    const X = ix.current;
    if (!X || e.pointerId !== X.pid) return;
    const r = rectRef.current;
    if (r) {
      const [cxScaled, cyScaled] = toCanvasCoords(e.clientX, e.clientY, r);
      X.cx = cxScaled;
      X.cy = cyScaled;
    }
    mods.current = { shift: e.shiftKey, alt: e.altKey };
    if (e.pointerType === "pen") penUntil.current = performance.now() + 600;

    // A preview may still be waiting for the next frame. The result is about to
    // be committed/cleared, so drop it - except the marquee, whose selection is
    // computed by the preview pass and must reflect the final pointer position.
    if (previewRafRef.current) {
      cancelAnimationFrame(previewRafRef.current);
      previewRafRef.current = 0;
      if (X.kind === "marquee") drawMarqueePreview(X);
      else if (X.kind === "text-select") drawTextSelectPreview(X);
    }

    switch (X.kind) {
      case "pen": {
        ix.current = null;
        if (X.predTimer) {
          clearTimeout(X.predTimer);
          X.predTimer = null;
        }
        (
          dynamicRef.current as unknown as { __penCursor?: PenCursorState } | null
        )?.__penCursor?.setStroke(false);
        const native = e.nativeEvent as PointerEvent & {
          getCoalescedEvents?: () => PointerEvent[];
        };
        const finalSamples = native.getCoalescedEvents?.();
        if (ok && finalSamples && r) {
          for (const sample of finalSamples) {
            const [sx, sy] = toCanvasCoords(sample.clientX, sample.clientY, r);
            addPenPoint(X, sx, sy, evT(sample));
          }
        }
        if (ok) addPenPoint(X, X.cx, X.cy, evT(native));

        const n = X.pts.length >> 1;
        if (n >= 1) {
          const stroke: Stroke = {
            id: uid(),
            points: toStoredPts(X.pts),
            color: X.color,
            size: X.size,
            tool: "pen",
          };
          // Same path function as the live preview -> identical pixels.
          const sctx = getStaticCtx()!;
          setStaticTransform(sctx);
          paintStroke(sctx, stroke, X.pts);
          // Keep an identical live copy for two frames (see handoffClear), but
          // without the cursor artwork: the real cursor is back from now on.
          drawPenHead(X, [], false);
          {
            // The baked part of a long stroke is on the live canvas too, so the
            // delayed clear must cover the whole stroke, not just the last frame.
            const pd = X.size / 2 + 4;
            const whole: Box = {
              x: X.x0 - pd,
              y: X.y0 - pd,
              w: X.x1 - X.x0 + pd * 2,
              h: X.y1 - X.y0 + pd * 2,
            };
            handoffClear(X.headBox ? unionBoxes([X.headBox, whole]) : whole);
          }
          X.headBox = null;
          resetFrozen();
          commitLines(linesRef.current.concat(stroke));
        } else if (X.headBox) {
          clearLive(X.headBox);
        }
        resetFrozen();
        break;
      }

      case "erase": {
        ix.current = null;
        clearLiveAll();
        if (X.changed) {
          const cleaned = sanitize(linesRef.current);
          pushHistory(X.snap);
          linesRef.current = cleaned;
          scheduleSave();
        }
        break;
      }

      case "shape": {
        ix.current = null;
        if (!ok) {
          clearLiveAll();
          break;
        }
        const g = shapeGeom(X);
        const dist = Math.hypot(g.p[2] - g.p[0], g.p[3] - g.p[1]);
        if (dist >= 3) {
          if (X.tool === "clip") {
            clearLiveAll();
            const box = {
              x: Math.min(g.p[0], g.p[2]),
              y: Math.min(g.p[1], g.p[3]),
              w: Math.abs(g.p[0] - g.p[2]),
              h: Math.abs(g.p[1] - g.p[3]),
            };
            const dataUrl = captureRegion(box);
            if (!dataUrl) break;
            const stroke: Stroke = {
              id: uid(),
              points: toStoredPts([box.x, box.y, box.x + box.w, box.y + box.h]),
              color: "#000000",
              size: 1,
              tool: "image",
              image: dataUrl,
            };
            // warm cache once; single redraw when decoded (or immediate if cached)
            hasDrawnRef.current = true;
            markInking();
            setActive();
            commitLines(linesRef.current.concat(stroke));
            selRef.current = new Set([stroke.id!]);
            inkClipboard = {
              items: [
                {
                  stroke: {
                    ...stroke,
                    points: stroke.points.map((q) => q.slice()),
                  },
                  rel: [0, 0, box.w, box.h],
                },
              ],
              w: box.w,
              h: box.h,
            };
            pasteState = null;
            setToolRef.current("select");
            const paint = () => {
              redrawStatic();
              scheduleIdle();
            };
            getStrokeImage(dataUrl, paint);
            paint();
            break;
          }
          const stroke: Stroke = {
            id: uid(),
            points: toStoredPts(g.p),
            color: X.color,
            size: X.size,
            tool: X.tool,
            start: X.startB,
            end: g.endB,
          };
          const ctx = getStaticCtx()!;
          // final geometry on the live canvas, then static, then drop live
          // two frames later: no blank/flicker frame between the canvases.
          drawShapePreview(X);
          setStaticTransform(ctx);
          paintStroke(ctx, stroke, g.p);
          handoffClear(X.previewBox);
          commitLines(linesRef.current.concat(stroke));
        } else {
          clearLiveAll();
        }
        break;
      }

      case "hl": {
        ix.current = null;
        if (!ok) {
          clearLiveAll();
          break;
        }
        const rects = highlightRects(
          cfg.current.textLines || [],
          X.ax,
          X.ay,
          X.cx,
          X.cy,
          cfg.current.size,
        );
        clearLiveAll();
        if (rects.length) {
          const pts: number[][] = [];
          for (const q of rects) pts.push(store(q[0], q[1]), store(q[2], q[3]));
          const stroke: Stroke = {
            id: uid(),
            points: pts,
            color: cfg.current.color,
            size: 1,
            tool: "highlight-rect",
          };
          const ctx = getStaticCtx()!;
          setStaticTransform(ctx);
          paintStroke(
            ctx,
            stroke,
            flatten(stroke.points, cfg.current.toScreen),
          );
          commitLines(linesRef.current.concat(stroke));
        }
        break;
      }

      case "move":
      case "resize": {
        ix.current = null;
        const moved = ok && Math.hypot(X.cx - X.sx, X.cy - X.sy) > 2;
        if (moved) drawTransformPreview(X);
        hiddenRef.current = null;
        if (moved) {
          commitLines(transformLines(X.ids, transformFn(X)));
        }
        redrawStatic();
        // Always bring the selection frame + handles back after the gesture ends.
        // Previously a no-drag click (select without moving) only cleared the live
        // canvas and never re-drew the overlay, so handles vanished on mouse-up.
        if (moved) handoffClear(X.previewBox);
        else clearLiveAll();
        lastIdleSigRef.current = "";
        scheduleIdle();
        break;
      }

      case "endpoint": {
        ix.current = null;
        hiddenRef.current = null;
        if (ok) drawEndpointPreview(X);
        else clearLiveAll();
        if (ok) {
          const s = X.stroke;
          const base = geom(s).pts;
          const q = base.slice();
          let nx = X.cx,
            ny = X.cy;
          let bind: Binding | null = null;
          if (kindOf(s) === "arrow") {
            const b = findBind(nx, ny);
            if (b) {
              bind = { id: b.id, anchor: b.anchor };
              [nx, ny] = anchorPoint(b.box, b.anchor);
            }
          }
          if (!bind && mods.current.shift) {
            const o = X.which === 0 ? 2 : 0;
            const [dx, dy] = snap45(nx - q[o], ny - q[o + 1]);
            nx = q[o] + dx;
            ny = q[o + 1] + dy;
          }
          q[X.which] = nx;
          q[X.which + 1] = ny;
          const ns: Stroke = {
            ...s,
            points: toStoredPts(q),
            start: X.which === 0 ? bind : s.start,
            end: X.which === 2 ? bind : s.end,
          };
          commitLines(linesRef.current.map((x) => (x.id === ns.id ? ns : x)));
        }
        redrawStatic();
        if (ok) handoffClear(X.previewBox);
        else clearLiveAll();
        lastIdleSigRef.current = "";
        scheduleIdle();
        break;
      }

      case "marquee": {
        ix.current = null;
        // Final hit-test at the release point (in case the last preview frame was skipped)
        drawMarqueePreview(X);
        clearLiveAll();
        lastIdleSigRef.current = "";
        scheduleIdle();
        break;
      }

      case "text-select": {
        const moved = ok && Math.hypot(X.cx - X.ax, X.cy - X.ay) > 2;
        // Finalize the character selection from the last drag endpoints BEFORE
        // clearing the live layer, so the highlight survives pointer-up and
        // remains available for Copy / Cut / Delete.
        if (moved) {
          const rects = selectionRects(X.lines, X.ax, X.ay, X.cx, X.cy);
          const text = selectedTextFromRects(X.lines, rects);
          if (rects.length && text) {
            selectedTextRef.current = {
              text,
              rects,
              sourceStrokeId: X.sourceStrokeId,
            };
            // Keep text-object selection empty so Ctrl+C targets character text,
            // not the whole annotation stroke.
            if (X.sourceStrokeId) {
              const keep = new Set(selRef.current);
              keep.delete(X.sourceStrokeId);
              selRef.current = keep;
            }
            lastTextClick.current = null;
          } else {
            selectedTextRef.current = null;
          }
        } else {
          selectedTextRef.current = null;
          if (X.editOnClick && X.sourceStrokeId) {
            const source = linesRef.current.find((s) => s.id === X.sourceStrokeId);
            lastTextClick.current = null;
            selRef.current = new Set();
            if (source) setTimeout(() => beginTextEdit(source), 0);
          } else if (X.sourceStrokeId) {
            selRef.current = new Set([X.sourceStrokeId]);
            lastTextClick.current = { id: X.sourceStrokeId, t: performance.now() };
          } else {
            selRef.current = new Set();
            lastTextClick.current = null;
          }
        }
        ix.current = null;
        clearLiveAll();
        lastIdleSigRef.current = "";
        scheduleIdle();
        if (e.pointerType === "pen") penUntil.current = performance.now() + 600;
        break;
      }
    }
  }

  function clearSelection() {
    const hadText = !!selectedTextRef.current;
    if (!selRef.current.size && !hadText) return;
    selRef.current = new Set();
    selectedTextRef.current = null;
    scheduleIdle();
  }

  function addTextRedaction(rects: number[][]): boolean {
    if (!rects.length) return false;
    const points: number[][] = [];
    for (const r of rects) {
      if (r.length < 4 || r[2] - r[0] < 0.5 || r[3] - r[1] < 0.5) continue;
      points.push(store(r[0], r[1]), store(r[2], r[3]));
    }
    if (!points.length) return false;
    const mask: Stroke = {
      id: uid(),
      points,
      color: "#ffffff",
      size: 1,
      tool: "redaction-rect",
    };
    commitLines(linesRef.current.concat(mask));
    return true;
  }

  function removeTextSelection(
    selection: { text: string; rects: number[][]; sourceStrokeId?: string },
    { maskSource = true }: { maskSource?: boolean } = {},
  ): boolean {
    if (!selection.rects.length) return false;
    const source = selection.sourceStrokeId
      ? linesRef.current.find((s) => s.id === selection.sourceStrokeId && kindOf(s) === "text")
      : undefined;
    if (source) {
      const indexes = new Set(
        selectedCharacterIndexes(textLinesForStroke(source), selection.rects),
      );
      if (indexes.size) {
        const chars = Array.from(source.text ?? "");
        const nextText = chars.filter((_, i) => !indexes.has(i)).join("");
        const next = nextText
          ? linesRef.current.map((s) => s.id === source.id ? { ...s, text: nextText } : s)
          : linesRef.current.filter((s) => s.id !== source.id);
        commitLines(next);
        const keep = new Set(selRef.current);
        keep.delete(source.id!);
        selRef.current = keep;
        return true;
      }
    }
    // An annotation selection never falls through to masking the page, and
    // neither does Delete/Backspace on the document's own text.
    if (selection.sourceStrokeId || !maskSource) return false;
    return addTextRedaction(selection.rects);
  }

  function deleteSelected() {
    const ids = selRef.current;
    const textSelection = selectedTextRef.current;
    const hasText = !!textSelection?.rects.length;
    if (!ids.size && !hasText) return;
    if (ids.size)
      commitLines(sanitize(linesRef.current.filter((s) => !ids.has(s.id!))));
    // Original PDF text is only deselected: deleting must not alter the page.
    if (hasText) removeTextSelection(textSelection!, { maskSource: false });
    selRef.current = new Set();
    selectedTextRef.current = null;
    redrawStatic();
    scheduleIdle();
  }

  /* ------------------------------------------------------------------
   * TEXT TOOL
   * ---------------------------------------------------------------- */
  const edRef = useRef<TextEditor | null>(null);
  const lastTextClick = useRef<{ id: string; t: number } | null>(null);

  function hitText(x: number, y: number): Stroke | null {
    const lines = linesRef.current;
    for (let i = lines.length - 1; i >= 0; i--) {
      const s = lines[i];
      if (kindOf(s) !== "text") continue;
      const b = geom(s).box;
      if (x >= b.x - 4 && x <= b.x + b.w + 4 && y >= b.y - 4 && y <= b.y + b.h + 4)
        return s;
    }
    return null;
  }

  /** Positions + styles the <textarea> so it matches the canvas rendering exactly. */
  function layoutEditor(ed: TextEditor) {
    const c = dynamicRef.current;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const sc = computeRectScale(c, rect);
    const L = layoutText(ed.el.value, ed.fs, ed.b, ed.i);
    const left = L.rtl ? ed.ax - L.w : ed.ax;
    const st = ed.el.style;
    st.left = `${rect.left + left * sc}px`;
    st.top = `${rect.top + ed.y * sc}px`;
    st.width = `${L.w}px`;
    st.height = `${L.h}px`;
    st.transform = sc !== 1 ? `scale(${sc})` : "none";
    st.fontSize = `${ed.fs}px`;
    st.lineHeight = `${L.lh}px`;
    st.fontWeight = ed.b ? "700" : "400";
    st.fontStyle = ed.i ? "italic" : "normal";
    st.textDecoration = ed.u ? "underline" : "none";
    st.color = ed.color;
    st.caretColor = ed.color;
    ed.el.dir = L.rtl ? "rtl" : "ltr";
  }

  function commitEditor(ctx?: { page: number; kind: Kind; filePath: string }) {
    const ed = edRef.current;
    if (!ed || ed.done) return;
    ed.done = true;
    edRef.current = null;
    if (openEditorCommit === ed.commitFn) openEditorCommit = null;
    const raw = ed.el.value
      .replace(/\r\n?/g, "\n")
      .replace(/\t/g, "    ")
      .replace(/\s+$/, "");
    ed.cleanup();
    hiddenRef.current = null;

    const lines = linesRef.current;
    const put = (next: Stroke[]) => {
      if (ctx) {
        // unmounting: the props already belong to another page, so save
        // explicitly under the page this editor was opened on
        pushHistory(linesRef.current);
        linesRef.current = next;
        pendingRef.current = { ...ctx, lines: next.slice() };
      } else commitLines(next);
    };
    const L = layoutText(raw, ed.fs, ed.b, ed.i);
    const left = L.rtl ? ed.ax - L.w : ed.ax;
    const points = (): number[][] => {
      const [ax, ay] = ed.map(left, ed.y);
      const [bx] = ed.map(left + ed.fs, ed.y);
      const p0 = [rnd(ax), rnd(ay)];
      return [p0, [p0[0] + Math.round((bx - ax) * 1e6) / 1e6, p0[1]]];
    };

    if (ed.orig) {
      const old = lines.find((s) => s.id === ed.orig!.id);
      if (old) {
        if (!raw) {
          put(sanitize(lines.filter((s) => s !== old)));
          selRef.current = new Set();
        } else {
          const oldFs = fontPxOf(geom(old).pts);
          const changed =
            raw !== (old.text ?? "") ||
            !!old.bold !== ed.b ||
            !!old.italic !== ed.i ||
            !!old.underline !== ed.u ||
            old.color !== ed.color ||
            Math.abs(oldFs - ed.fs) > 0.01;
          if (changed)
            put(
              lines.map((s) =>
                s === old
                  ? {
                      ...old,
                      text: raw,
                      color: ed.color,
                      bold: ed.b,
                      italic: ed.i,
                      underline: ed.u,
                      points: points(),
                    }
                  : s,
              ),
            );
        }
      }
    } else if (raw.trim()) {
      const ns: Stroke = {
        id: uid(),
        tool: "text",
        size: 1,
        color: ed.color,
        text: raw,
        bold: ed.b,
        italic: ed.i,
        underline: ed.u,
        points: points(),
      };
      put(lines.concat(ns));
    }
    if (!ctx) {
      redrawStatic();
      scheduleIdle();
    }
  }

  function openTextEditor(o: {
    orig: Stroke | null;
    ax: number;
    y: number;
    text: string;
    fs: number;
    b: boolean;
    i: boolean;
    u: boolean;
    color: string;
  }) {
    if (openEditorCommit) openEditorCommit();
    const c = dynamicRef.current;
    if (!c || typeof document === "undefined") return;

    const el = document.createElement("textarea");
    el.value = o.text;
    el.spellcheck = false;
    el.setAttribute("wrap", "off");
    el.setAttribute("autocomplete", "off");
    el.setAttribute("data-ink-text-editor", "1");
    const st = el.style;
    st.position = "fixed";
    st.zIndex = "2147483000";
    st.margin = "0";
    st.padding = "0";
    st.border = "0";
    st.outline = "1px dashed rgba(56,189,248,0.9)";
    st.outlineOffset = "4px";
    st.background = "transparent";
    st.resize = "none";
    st.overflow = "hidden";
    st.whiteSpace = "pre";
    st.transformOrigin = "0 0";
    st.boxSizing = "content-box";
    st.textAlign = "start";
    st.fontFamily = TEXT_FONT_STACK;
    st.userSelect = "text";
    (st as any).webkitUserSelect = "text";
    st.tabSize = "4";
    st.pointerEvents = "auto";
    st.minWidth = "0";
    st.minHeight = "0";
    st.maxWidth = "none";
    st.maxHeight = "none";

    const ed: TextEditor = {
      el,
      orig: o.orig,
      ax: o.ax,
      y: o.y,
      fs: o.fs,
      b: o.b,
      i: o.i,
      u: o.u,
      color: o.color,
      sync: {
        size: cfg.current.textSize,
        b: cfg.current.textBold,
        i: cfg.current.textItalic,
        u: cfg.current.textUnderline,
        color: cfg.current.color,
      },
      map: cfg.current.toStored,
      done: false,
      cleanup: () => {},
      commitFn: () => api.current?.commitEditor(),
    };

    const toggle = (k: "b" | "i" | "u") => {
      ed[k] = !ed[k];
      ed.sync[k] = ed[k];
      setTextStyleRef.current(
        k === "b"
          ? { textBold: ed.b }
          : k === "i"
            ? { textItalic: ed.i }
            : { textUnderline: ed.u },
      );
      layoutEditor(ed);
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      const mod = ev.ctrlKey || ev.metaKey;
      const code = getKeyCode(ev);
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        api.current?.commitEditor();
        return;
      }
      if (mod && (ev.key === "Enter" || code === "Enter")) {
        ev.preventDefault();
        ev.stopPropagation();
        api.current?.commitEditor();
        return;
      }
      if (mod && !ev.altKey && !ev.shiftKey) {
        if (code === "KeyB") {
          ev.preventDefault();
          ev.stopPropagation();
          toggle("b");
          return;
        }
        if (code === "KeyI") {
          ev.preventDefault();
          ev.stopPropagation();
          toggle("i");
          return;
        }
        if (code === "KeyU") {
          ev.preventDefault();
          ev.stopPropagation();
          toggle("u");
          return;
        }
      }
      if (ev.key === "Tab" && !mod) {
        ev.preventDefault();
        el.setRangeText("    ", el.selectionStart, el.selectionEnd, "end");
        layoutEditor(ed);
      }
    };
    const onInput = () => layoutEditor(ed);
    const onBlur = () => api.current?.commitEditor();
    // The toolbar must not steal focus (otherwise choosing a size / colour or
    // pressing B / I / U would end the edit).
    const onWinDown = (ev: MouseEvent) => {
      const t = ev.target as HTMLElement | null;
      if (
        t &&
        t.closest &&
        t.closest("[data-ink-toolbar]") &&
        !t.closest("input, textarea, select")
      )
        ev.preventDefault();
    };
    const onWinWheel = (ev: Event) => {
      if (ev.target === el) return;
      api.current?.commitEditor();
    };
    const onWinScroll = (ev: Event) => {
      // the editor's own (caret) scrolling must not end the edit
      if (ev.target === el) return;
      api.current?.commitEditor();
    };
    const onWinResize = () => api.current?.commitEditor();

    el.addEventListener("keydown", onKeyDown);
    el.addEventListener("input", onInput);
    el.addEventListener("blur", onBlur);
    window.addEventListener("mousedown", onWinDown, true);
    window.addEventListener("wheel", onWinWheel, { capture: true, passive: true });
    window.addEventListener("scroll", onWinScroll, true);
    window.addEventListener("resize", onWinResize);
    ed.cleanup = () => {
      el.removeEventListener("keydown", onKeyDown);
      el.removeEventListener("input", onInput);
      el.removeEventListener("blur", onBlur);
      window.removeEventListener("mousedown", onWinDown, true);
      window.removeEventListener("wheel", onWinWheel, true);
      window.removeEventListener("scroll", onWinScroll, true);
      window.removeEventListener("resize", onWinResize);
      el.remove();
    };

    edRef.current = ed;
    openEditorCommit = ed.commitFn;
    document.body.appendChild(el);
    if (o.orig) {
      hiddenRef.current = new Set([o.orig.id!]);
      redrawStatic();
    }
    layoutEditor(ed);
    const focus = () => {
      if (edRef.current !== ed) return;
      try {
        el.focus({ preventScroll: true });
        el.setSelectionRange(el.value.length, el.value.length);
      } catch {}
    };
    focus();
    setTimeout(focus, 0);
    setTimeout(focus, 60);
  }

  function beginNewText(x: number, y: number) {
    const q = cfg.current;
    openTextEditor({
      orig: null,
      ax: x,
      y: y - q.textSize * 0.75,
      text: "",
      fs: q.textSize,
      b: q.textBold,
      i: q.textItalic,
      u: q.textUnderline,
      color: q.color,
    });
  }

  function beginTextEdit(s: Stroke) {
    const p = geom(s).pts;
    const fs = fontPxOf(p);
    const L = layoutText(s.text ?? "", fs, !!s.bold, !!s.italic);
    selRef.current = new Set();
    openTextEditor({
      orig: s,
      ax: L.rtl ? p[0] + L.w : p[0],
      y: p[1],
      text: s.text ?? "",
      fs,
      b: !!s.bold,
      i: !!s.italic,
      u: !!s.underline,
      color: s.color,
    });
    // make the toolbar show this text's style (one atomic update)
    setTextStyleRef.current({
      tool: "text",
      textSize: Math.round(fs),
      textBold: !!s.bold,
      textItalic: !!s.italic,
      textUnderline: !!s.underline,
      color: s.color,
    });
    const ed = edRef.current;
    if (ed)
      ed.sync = {
        size: Math.round(fs),
        b: !!s.bold,
        i: !!s.italic,
        u: !!s.underline,
        color: s.color,
      };
  }

  function duplicateSelected() {
    const sel = selected();
    if (!sel.length) return;
    const idMap = new Map<string, string>();
    sel.forEach((s) => idMap.set(s.id!, uid()));
    const clones = sel.map((s) => {
      const p = geom(s).pts.map((v) => v + 16);
      return {
        ...s,
        id: idMap.get(s.id!)!,
        points: toStoredPts(p, s),
        start:
          s.start && idMap.has(s.start.id)
            ? { ...s.start, id: idMap.get(s.start.id)! }
            : null,
        end:
          s.end && idMap.has(s.end.id)
            ? { ...s.end, id: idMap.get(s.end.id)! }
            : null,
      } as Stroke;
    });
    commitLines(linesRef.current.concat(clones));
    selRef.current = new Set(clones.map((s) => s.id!));
    redrawStatic();
    scheduleIdle();
  }

  /** Copy selected document characters to the operating-system clipboard. */
  function copyText(cut: boolean): boolean {
    let selection = selectedTextRef.current;
    let text = selection?.text ?? "";
    // Fallback: if the user selected whole text annotation(s) as objects
    // (no character drag), still put their plain text on the system clipboard.
    if ((!text || !selection?.rects.length)) {
      const textStrokes = selected().filter((s) => kindOf(s) === "text" && (s.text ?? "").trim());
      if (textStrokes.length) {
        text = textStrokes.map((s) => s.text ?? "").join("\n");
        // Synthetic selection so Cut can still remove the objects below.
        selection = {
          text,
          rects: textStrokes.map((s) => {
            const b = geom(s).box;
            return [b.x, b.y, b.x + b.w, b.y + b.h];
          }),
          sourceStrokeId: textStrokes.length === 1 ? textStrokes[0].id : undefined,
        };
      }
    }
    if (!text || !selection?.rects.length) return false;

    let copied = false;
    // `execCommand` is the only synchronous fallback on some Electron builds;
    // use it during the trusted key event before trying the async Clipboard API.
    const active = document.activeElement as HTMLElement | null;
    const helper = document.createElement("textarea");
    helper.value = text;
    helper.setAttribute("readonly", "");
    helper.style.position = "fixed";
    helper.style.opacity = "0";
    helper.style.pointerEvents = "none";
    helper.style.left = "-10000px";
    document.body.appendChild(helper);
    helper.select();
    try { copied = document.execCommand("copy"); } catch {}
    helper.remove();
    try { active?.focus({ preventScroll: true }); } catch {}
    const applyCut = () => {
      // Character-level cut (PDF or annotation partial text)
      // Same selection object: a later selection must not be cut by an earlier copy.
      if (selectedTextRef.current === selection) {
        removeTextSelection(selection);
        selectedTextRef.current = null;
        redrawStatic();
        scheduleIdle();
        return;
      }
      // Whole text-annotation cut via the fallback path
      const textIds = new Set(
        selected().filter((s) => kindOf(s) === "text").map((s) => s.id!).filter(Boolean),
      );
      if (textIds.size) {
        commitLines(sanitize(linesRef.current.filter((s) => !textIds.has(s.id!))));
        selRef.current = new Set();
        selectedTextRef.current = null;
        redrawStatic();
        scheduleIdle();
      }
    };

    if (!copied) {
      try {
        if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(text).then(() => {
            if (cut) applyCut();
          }).catch((error) => {
            console.warn("[margyn] text clipboard write failed", error);
          });
          return true;
        }
      } catch (error) {
        console.warn("[margyn] text clipboard write failed", error);
      }
    }

    if (cut && copied) applyCut();
    return copied;
  }

  /** Paste plain text as a normal editable text annotation on THIS canvas. */
  function pasteText(text: string): boolean {
    if (!loadedRef.current || ix.current || !text || !text.trim()) return false;
    const c = dynamicRef.current;
    if (!c) return false;
    const rect = c.getBoundingClientRect();
    const sc = computeRectScale(c, rect);
    const cw = c.offsetWidth;
    const ch = c.offsetHeight;
    if (!cw || !ch || rect.width < 2 || rect.height < 2) return false;

    const raw = text
      .replace(/\r\n?/g, "\n")
      .replace(/\u0000/g, "")
      .replace(/\t/g, "    ")
      .replace(/[ \t]+$/gm, "");
    if (!raw.trim()) return false;

    const inside =
      lastPointer.x >= rect.left && lastPointer.x <= rect.right &&
      lastPointer.y >= rect.top && lastPointer.y <= rect.bottom;
    const mx = inside
      ? lastPointer.x
      : (Math.max(rect.left, 0) + Math.min(rect.right, window.innerWidth)) / 2;
    const my = inside
      ? lastPointer.y
      : (Math.max(rect.top, 0) + Math.min(rect.bottom, window.innerHeight)) / 2;
    const [x, y] = toCanvasCoords(mx, my, rect, sc);
    const fs = Math.max(6, cfg.current.textSize || 18);
    const bold = !!cfg.current.textBold;
    const italic = !!cfg.current.textItalic;
    const L = layoutText(raw, fs, bold, italic);
    const left = L.rtl ? x - L.w : x;
    const top = y - fs * 0.75;
    const stroke: Stroke = {
      id: uid(),
      points: textStored([left, top, left + fs, top]),
      color: cfg.current.color || "#111111",
      size: 1,
      tool: "text",
      text: raw,
      bold,
      italic,
      underline: !!cfg.current.textUnderline,
    };

    hasDrawnRef.current = true;
    markInking();
    setActive();
    selectedTextRef.current = null;
    lastTextClick.current = null;
    commitLines(linesRef.current.concat(stroke));
    selRef.current = new Set([stroke.id!]);
    setToolRef.current("select");
    clearLiveAll();
    redrawStatic();
    lastIdleBoundsRef.current = null;
    lastIdleSigRef.current = "";
    scheduleIdle();
    setTimeout(scheduleIdle, 50);
    return true;
  }

  function hasCharSelection(): boolean {
    return !!selectedTextRef.current?.text && !!selectedTextRef.current.rects.length;
  }
  function hasSelection(): boolean {
    return selRef.current.size > 0 || !!selectedTextRef.current?.rects.length;
  }

  /** Copy (or cut) the current selection into the shared clipboard. */
  function copySelected(cut: boolean): boolean {
    const sel = selected();
    if (!sel.length) return false;
    const boxes = sel.map((s) => geom(s).box);
    const bb = unionBoxes(boxes);
    if (!bb) return false;
    const idSet = new Set(sel.map((s) => s.id!));
    const items: ClipItem[] = sel.map((s) => {
      const pts = geom(s).pts;
      const rel = new Array<number>(pts.length);
      for (let i = 0; i < pts.length; i += 2) {
        rel[i] = pts[i] - bb.x;
        rel[i + 1] = pts[i + 1] - bb.y;
      }
      return {
        stroke: {
          ...s,
          points: s.points.map((q) => q.slice()),
          start: s.start && idSet.has(s.start.id) ? { ...s.start } : null,
          end: s.end && idSet.has(s.end.id) ? { ...s.end } : null,
        },
        rel,
      };
    });
    inkClipboard = { items, w: bb.w, h: bb.h };
    pasteState = null;
    if (cut) {
      commitLines(sanitize(linesRef.current.filter((s) => !idSet.has(s.id!))));
      selRef.current = new Set();
      redrawStatic();
      scheduleIdle();
    }
    return true;
  }

  /** Paste the shared clipboard into THIS canvas (under the pointer / centred). */
  function pasteClip(clip: InkClip): boolean {
    if (!loadedRef.current || ix.current || !clip.items.length) return false;
    const c = dynamicRef.current;
    if (!c) return false;
    const rect = c.getBoundingClientRect();
    const sc = computeRectScale(c, rect);
    const cw = c.offsetWidth;
    const ch = c.offsetHeight;
    if (!cw || !ch || rect.width < 2 || rect.height < 2) return false;

    const inside =
      lastPointer.x >= rect.left &&
      lastPointer.x <= rect.right &&
      lastPointer.y >= rect.top &&
      lastPointer.y <= rect.bottom;
    let mx: number, my: number;
    if (inside) {
      mx = lastPointer.x;
      my = lastPointer.y;
    } else {
      mx =
        (Math.max(rect.left, 0) + Math.min(rect.right, window.innerWidth)) / 2;
      my =
        (Math.max(rect.top, 0) + Math.min(rect.bottom, window.innerHeight)) / 2;
    }
    const [cx, cy] = toCanvasCoords(mx, my, rect, sc);

    // repeated pastes at the same spot cascade so they never hide each other
    const ps = pasteState;
    const again =
      !!ps &&
      ps.clip === clip &&
      ps.token === me.current.token &&
      Math.hypot(ps.x - mx, ps.y - my) < 4;
    const n = again ? ps!.n + 1 : 0;
    pasteState = { clip, token: me.current.token, x: mx, y: my, n };
    const off = 16 * n;

    let ox = cx - clip.w / 2 + off;
    let oy = cy - clip.h / 2 + off;
    // keep the group on the page / viewport whenever it fits
    if (clip.w <= cw) ox = Math.min(Math.max(ox, 0), cw - clip.w);
    if (clip.h <= ch) oy = Math.min(Math.max(oy, 0), ch - clip.h);

    const idMap = new Map<string, string>();
    clip.items.forEach((it) => idMap.set(it.stroke.id!, uid()));
    const clones: Stroke[] = clip.items.map((it) => {
      const abs = new Array<number>(it.rel.length);
      for (let i = 0; i < abs.length; i += 2) {
        abs[i] = it.rel[i] + ox;
        abs[i + 1] = it.rel[i + 1] + oy;
      }
      const st = it.stroke;
      return {
        ...st,
        id: idMap.get(st.id!)!,
        points: toStoredPts(abs, st),
        start:
          st.start && idMap.has(st.start.id)
            ? { ...st.start, id: idMap.get(st.start.id)! }
            : null,
        end:
          st.end && idMap.has(st.end.id)
            ? { ...st.end, id: idMap.get(st.end.id)! }
            : null,
      } as Stroke;
    });

    hasDrawnRef.current = true;
    markInking();
    setActive();
    commitLines(linesRef.current.concat(clones));
    selRef.current = new Set(clones.map((s) => s.id!));
    selectedTextRef.current = null;
    lastTextClick.current = null;
    // the selection frame is only shown by the select tool
    if (cfg.current.tool !== "select") setToolRef.current("select");
    clearLiveAll();
    redrawStatic();
    lastIdleBoundsRef.current = null;
    lastIdleSigRef.current = "";
    scheduleIdle();
    setTimeout(scheduleIdle, 60);
    return true;
  }

  /** Place an imported raster image (natural size nw x nh) on THIS canvas. */
  function addImage(
    src: string,
    nw: number,
    nh: number,
    clientX?: number,
    clientY?: number,
    n = 0,
  ): boolean {
    if (!loadedRef.current || ix.current) return false;
    const c = dynamicRef.current;
    if (!c) return false;
    const rect = c.getBoundingClientRect();
    const sc = computeRectScale(c, rect);
    const cw = c.offsetWidth;
    const ch = c.offsetHeight;
    if (!cw || !ch || rect.width < 2 || rect.height < 2) return false;

    let mx = clientX;
    let my = clientY;
    if (mx === undefined || my === undefined) {
      const inside =
        lastPointer.x >= rect.left &&
        lastPointer.x <= rect.right &&
        lastPointer.y >= rect.top &&
        lastPointer.y <= rect.bottom;
      if (inside) {
        mx = lastPointer.x;
        my = lastPointer.y;
      } else {
        mx =
          (Math.max(rect.left, 0) + Math.min(rect.right, window.innerWidth)) /
          2;
        my =
          (Math.max(rect.top, 0) + Math.min(rect.bottom, window.innerHeight)) /
          2;
      }
    }
    const [px, py] = toCanvasCoords(mx, my, rect, sc);

    // 1:1 physical pixels (captures are device pixels); shrink uniformly to
    // fit the surface - aspect ratio is never altered.
    const dpr = window.devicePixelRatio || 1;
    let w = Math.max(1, nw / dpr);
    let h = Math.max(1, nh / dpr);
    const fit = Math.min(1, (cw * 0.9) / w, (ch * 0.9) / h);
    w *= fit;
    h *= fit;
    const off = 16 * n;
    let ox = px - w / 2 + off;
    let oy = py - h / 2 + off;
    if (w <= cw) ox = Math.min(Math.max(ox, 0), cw - w);
    if (h <= ch) oy = Math.min(Math.max(oy, 0), ch - h);

    const stroke: Stroke = {
      id: uid(),
      points: toStoredPts([ox, oy, ox + w, oy + h]),
      color: "#000000",
      size: 1,
      tool: "image",
      image: src,
    };
    hasDrawnRef.current = true;
    markInking();
    setActive();
    commitLines(linesRef.current.concat(stroke));
    selRef.current = new Set([stroke.id!]);
    selectedTextRef.current = null;
    lastTextClick.current = null;
    if (cfg.current.tool !== "select") setToolRef.current("select");
    clearLiveAll();
    lastIdleBoundsRef.current = null;
    lastIdleSigRef.current = "";
    const paint = () => {
      redrawStatic();
      scheduleIdle();
    };
    getStrokeImage(src, paint);
    paint();
    setTimeout(scheduleIdle, 60);
    return true;
  }

  function nudge(dx: number, dy: number) {
    const ids = selRef.current;
    if (!ids.size) return;
    commitLines(transformLines(ids, (x, y) => [x + dx, y + dy]));
    redrawStatic();
    scheduleIdle();
  }

  function recolor(c: string) {
    const ids = selRef.current;
    if (!ids.size) return;
    commitLines(
      linesRef.current.map((s) => (ids.has(s.id!) ? { ...s, color: c } : s)),
    );
    redrawStatic();
    scheduleIdle();
  }

  function selectAll() {
    selRef.current = new Set(
      linesRef.current.filter((s) => kindOf(s) !== "eraser").map((s) => s.id!),
    );
    scheduleIdle();
  }

  function onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement | null;
    if (
      t &&
      (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)
    )
      return;
    const mod = e.ctrlKey || e.metaKey;
    const code = getKeyCode(e);

    // Copy / cut / paste are routed globally (the target canvas is not
    // necessarily the one that was drawn on last), so they run before the
    // "is this the active canvas" guard below.
    if (
      mod &&
      !e.altKey &&
      !e.shiftKey &&
      (code === "KeyC" || code === "KeyX" || code === "KeyV")
    ) {
      handleClipboardKey(e, code);
      return;
    }

    if (!activeInk || activeInk.token !== me.current.token) return;

    if (mod && code === "KeyZ") {
      e.preventDefault();
      e.shiftKey ? redo() : undo();
      return;
    }
    if (mod && code === "KeyY") {
      e.preventDefault();
      redo();
      return;
    }

    if (code === "Delete" || code === "Backspace") {
      if ((selRef.current.size > 0 || selectedTextRef.current?.rects.length) && !mod && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        deleteSelected();
        return;
      }
    }

    if (cfg.current.tool !== "select" || ix.current) return;
    if (mod && code === "KeyA") {
      e.preventDefault();
      selectAll();
      return;
    }
    if (!selRef.current.size) return;
    if (mod && code === "KeyD") {
      e.preventDefault();
      duplicateSelected();
      return;
    }
    const step = e.shiftKey ? 10 : 1;
    switch (code) {
      case "Enter":
      case "NumpadEnter":
      case "F2": {
        const sel = selected();
        if (sel.length === 1 && kindOf(sel[0]) === "text") {
          e.preventDefault();
          beginTextEdit(sel[0]);
        }
        break;
      }
      case "Escape":
        clearSelection();
        break;
      case "ArrowLeft":
        e.preventDefault();
        nudge(-step, 0);
        break;
      case "ArrowRight":
        e.preventDefault();
        nudge(step, 0);
        break;
      case "ArrowUp":
        e.preventDefault();
        nudge(0, -step);
        break;
      case "ArrowDown":
        e.preventDefault();
        nudge(0, step);
        break;
    }
  }

  function onModKey(e: KeyboardEvent) {
    if (mods.current.shift === e.shiftKey && mods.current.alt === e.altKey)
      return;
    mods.current = { shift: e.shiftKey, alt: e.altKey };
    const X = ix.current;
    if (X && (X.kind === "shape" || X.kind === "endpoint")) {
      if (X.kind === "shape") drawShapePreview(X);
      else drawEndpointPreview(X);
    }
  }

  api.current = {
    redraw: redrawStatic,
    clearSelection,
    undo,
    redo,
    recolor,
    copySelected,
    copyText,
    hasSelection,
    hasCharSelection,
    pasteText,
    pasteClip,
    addImage,
    commitEditor,
    layoutEditor,
    onKey,
    onModKey,
    down,
    move,
    finish,
    rawPen,
  };

  useEffect(() => {
    const cacheKey = getCacheKey();
    const hadCachedHistory = globalHistoryCache.has(cacheKey);
    hist.current = globalHistoryCache.get(cacheKey) || { past: [], future: [] };
    mountedHistoryKeys.add(cacheKey);

    let alive = true;
    loadedRef.current = false;
    hasDrawnRef.current = false;
    ix.current = null;
    hiddenRef.current = null;
    selRef.current = new Set();
    selectedTextRef.current = null;
    linesRef.current = [];
    clearLiveAll();
    redrawStatic();

    const loadPromise = Promise.resolve(loadDrawing(filePath, page, kind));
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Load timeout")), 5000),
    );

    Promise.race([loadPromise, timeoutPromise])
      .then((saved: unknown) => {
        if (!alive) return;

        const arr = Array.isArray(saved) ? (saved as Stroke[]) : [];
        for (const s of arr) if (!s.id) s.id = uid();

        if (hasDrawnRef.current && linesRef.current.length > 0) {
          const savedIds = new Set(arr.map((s) => s.id));
          const userStrokes = linesRef.current.filter(
            (s) => !savedIds.has(s.id!),
          );
          linesRef.current = [...arr, ...userStrokes];
        } else {
          linesRef.current = arr;
        }

        loadedRef.current = true;

        // This page was not mounted when "clear all" ran: give it an undo
        // entry so Ctrl+Z works here too and restores the whole document.
        if (!hadCachedHistory && arr.length === 0 && filePath) {
          const g = getActiveClearGroup(filePath);
          if (g && hist.current.past.length === 0) {
            const empty: Stroke[] = [];
            undoMarks.set(empty, g.id);
            hist.current.past.push(empty);
          }
        }
        // Decode image stamps so the first paint is sharp
        for (const s of linesRef.current) {
          if (s.image)
            getStrokeImage(s.image, () => {
              if (alive) redrawStatic();
            });
        }
        redrawStatic();
      })
      .catch((err) => {
        console.error("Failed to load drawing or timed out:", err);
        if (alive) {
          loadedRef.current = true;
        }
      });

    return () => {
      alive = false;
      // an unfinished text edit is saved under the page it was typed on
      commitEditor({ page, kind, filePath });
      flush();
      mountedHistoryKeys.delete(cacheKey);
      globalHistoryCache.set(cacheKey, hist.current);
    };
  }, [filePath, page, kind, flush, getCacheKey]);

  useEffect(() => {
    if (!activeInk || kind === "pdf") {
      activeInk = me.current;
    }
  }, [kind]);

  // register this canvas for the shared copy / paste clipboard
  useEffect(() => {
    ensurePointerTracking();
    ensureImageImport();
    const inst: InkInstance = {
      token: me.current.token,
      canvas: () => dynamicRef.current,
      hasSelection: () => !!api.current?.hasSelection(),
      hasCharSelection: () => !!api.current?.hasCharSelection(),
      copy: (cut) => !!api.current?.copySelected(cut),
      copyText: (cut) => !!api.current?.copyText(cut),
      pasteText: (text) => !!api.current?.pasteText(text),
      paste: (clip) => !!api.current?.pasteClip(clip),
      importImage: (src, nw, nh, x, y, n) =>
        !!api.current?.addImage(src, nw, nh, x, y, n),
    };
    inkInstances.add(inst);
    return () => {
      inkInstances.delete(inst);
    };
  }, []);

  useEffect(() => {
    const claimActive = () => {
      if (activeInk && activeInk.token !== me.current.token)
        activeInk.clearSelection();
      activeInk = me.current;
    };

    // Clearing is recorded as a normal history step so it can be undone/redone.
    const clearWithHistory = (gid?: string) => {
      dropPendingSave();
      const prev = linesRef.current;
      // Clearing an already-cleared layer must not add an invisible undo step
      // (e.g. Delete pressed twice or held down).
      const last = hist.current.past[hist.current.past.length - 1];
      const alreadyCleared = prev.length === 0 && !!last && undoMarks.has(last);
      if (!alreadyCleared && (gid || prev.length > 0)) {
        pushHistory(prev);
        if (gid) undoMarks.set(prev, gid);
      }
      // A stroke that is still being drawn (pen on the screen while the pen
      // button triggers "clear") must be cancelled too, otherwise it would be
      // committed again on pen-up and the page would not look cleared.
      if (ix.current) {
        const X = ix.current as { predTimer?: ReturnType<typeof setTimeout> | null };
        if (X.predTimer) clearTimeout(X.predTimer);
        ix.current = null;
      }
      if (previewRafRef.current) {
        cancelAnimationFrame(previewRafRef.current);
        previewRafRef.current = 0;
      }
      linesRef.current = [];
      selRef.current = new Set();
      hiddenRef.current = null;
      redrawStatic();
      clearLiveAll();
      scheduleSave();
    };

    const handleClearPage = (e: Event) => {
      const det = (e as CustomEvent<{ gid?: string; filePath?: string } | undefined>)
        .detail;
      // split view: only the document the event is meant for may react
      if (det?.filePath && det.filePath !== cfg.current.filePath) return;
      const gid = det?.gid;
      claimActive();
      clearWithHistory(gid);
    };

    const handleClearAll = (e: Event) => {
      const det = (e as CustomEvent<{ gid?: string; filePath?: string } | undefined>)
        .detail;
      if (det?.filePath && det.filePath !== cfg.current.filePath) return;
      const gid = det?.gid;
      // Pages that are not mounted can't be undone through their own
      // history any more (their DB rows are gone) -> drop stale history.
      const own = getCacheKey();
      for (const key of Array.from(globalHistoryCache.keys())) {
        if (
          key !== own &&
          key.startsWith(`${kind}:${filePath}:`) &&
          !mountedHistoryKeys.has(key)
        ) {
          globalHistoryCache.delete(key);
        }
      }
      claimActive();
      clearWithHistory(gid);
    };

    // Margin-only clear (the broom button in the margin panel). Unlike
    // `margyn-clear-page-*` this is ignored by every PDF ink layer, so the
    // slide drawings of the same page are left untouched. It is a normal
    // history step -> Ctrl+Z on the margin restores it.
    const handleClearMargin = (e: Event) => {
      if (cfg.current.kind !== "margin") return;
      const det = (e as CustomEvent<{ filePath?: string } | undefined>).detail;
      if (det?.filePath && det.filePath !== cfg.current.filePath) return;
      if (!loadedRef.current) return;
      if (!linesRef.current.length && !ix.current) return;
      claimActive();
      clearWithHistory();
      void flush();
    };

    const handleGroupUndo = (e: Event) => {
      const d = (e as CustomEvent<{ gid: string; origin: object }>).detail;
      if (!d || d.origin === me.current.token) return;
      const h = hist.current;
      const top = h.past[h.past.length - 1];
      if (top && undoMarks.get(top) === d.gid) undo(true);
    };

    const handleGroupRedo = (e: Event) => {
      const d = (e as CustomEvent<{ gid: string; origin: object }>).detail;
      if (!d || d.origin === me.current.token) return;
      const h = hist.current;
      const top = h.future[h.future.length - 1];
      if (top && redoMarks.get(top) === d.gid) redo(true);
    };

    const handleReload = () => {
      dropPendingSave();
      Promise.resolve(loadDrawing(filePath, page, kind))
        .then((saved: unknown) => {
          const arr = Array.isArray(saved) ? (saved as Stroke[]) : [];
          for (const s of arr) if (!s.id) s.id = uid();
          linesRef.current = arr;
          selRef.current = new Set();
          hist.current = { past: [], future: [] };
          saveHistoryToCache();
          for (const st of arr) {
            if (st.image)
              getStrokeImage(st.image, () => redrawStatic());
          }
          redrawStatic();
          clearLiveAll();
        })
        .catch(console.error);
    };

    const handleDiscard = () => {
      dropPendingSave();
      linesRef.current = [];
      selRef.current = new Set();
      hist.current = { past: [], future: [] };
      hiddenRef.current = null;
      globalHistoryCache.delete(getCacheKey());
      redrawStatic();
      clearLiveAll();
    };

    const handleGlobalPointerUp = (e: PointerEvent) => {
      if (ix.current && ix.current.pid === e.pointerId) {
        const c = dynamicRef.current;
        if (c) {
          const fakeEvent = {
            pointerId: e.pointerId,
            clientX: e.clientX,
            clientY: e.clientY,
            shiftKey: e.shiftKey,
            altKey: e.altKey,
            pointerType: e.pointerType,
            nativeEvent: e,
            preventDefault: () => {},
            stopPropagation: () => {},
          };
          finish(fakeEvent as any, true);
        }
      }
    };

    const handleGlobalPointerCancel = (e: PointerEvent) => {
      if (ix.current && ix.current.pid === e.pointerId) {
        const c = dynamicRef.current;
        if (c) {
          const fakeEvent = {
            pointerId: e.pointerId,
            clientX: e.clientX,
            clientY: e.clientY,
            shiftKey: e.shiftKey,
            altKey: e.altKey,
            pointerType: e.pointerType,
            nativeEvent: e,
            preventDefault: () => {},
            stopPropagation: () => {},
          };
          finish(fakeEvent as any, false);
        }
      }
    };

    const handleWindowBlur = () => {
      if (ix.current) {
        ix.current = null;
        clearLiveAll();
        redrawStatic();
        scheduleIdle();
      } else {
        const hasPersistentSelection =
          cfg.current.tool === "select" &&
          (selRef.current.size > 0 || !!selectedTextRef.current?.rects.length);
        if (!hasPersistentSelection && lastIdleBoundsRef.current) {
          clearLive(lastIdleBoundsRef.current);
          lastIdleBoundsRef.current = null;
          lastIdleSigRef.current = "";
        }
      }
      hover.current = null;
      hoverRawRef.current = null;
      lastHitPosRef.current = null;
      setCursor("default");
    };

    const handleFocus = () => {
      const d = dynamicRef.current;
      const s = staticRef.current;
      if (d && s && d.parentElement) {
        resize(d.parentElement.clientWidth, d.parentElement.clientHeight, true);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flush();
        handleWindowBlur();
      } else if (document.visibilityState === "visible") {
        handleFocus();
      }
    };

    const mine = () => activeInk?.token === me.current.token;
    const handleUndo = () => mine() && undo();
    const handleRedo = () => mine() && redo();
    const key = (e: KeyboardEvent) => api.current.onKey(e);
    const mod = (e: KeyboardEvent) => api.current.onModKey(e);

    const handleClearActiveInk = () => {
      if (activeInk?.token === me.current.token) {
        activeInk = null;
        clearSelection();
      }
    };

    const rawCanvas = dynamicRef.current;
    const onRaw = (ev: Event) => api.current.rawPen(ev as PointerEvent);
    if (RAW_SUPPORTED && rawCanvas)
      rawCanvas.addEventListener("pointerrawupdate", onRaw);
    // Moving between laptop panel / monitor changes devicePixelRatio:
    // re-create the backing stores so strokes stay sharp and correctly mapped.
    const unsubDpr = subscribeDpr(handleFocus);

    window.addEventListener("pointerup", handleGlobalPointerUp);
    window.addEventListener("pointercancel", handleGlobalPointerCancel);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    window.addEventListener("margyn-clear-all", handleClearAll);
    window.addEventListener("margyn-clear-margin", handleClearMargin);
    window.addEventListener("margyn-group-undo", handleGroupUndo);
    window.addEventListener("margyn-group-redo", handleGroupRedo);
    window.addEventListener(`margyn-clear-page-${page}`, handleClearPage);
    window.addEventListener("margyn-reload-all", handleReload);
    window.addEventListener("margyn-undo", handleUndo);
    window.addEventListener("margyn-redo", handleRedo);
    window.addEventListener("pagehide", flush);
    window.addEventListener("keydown", key, true);
    window.addEventListener("keydown", mod);
    window.addEventListener("keyup", mod);
    window.addEventListener("margyn-clear-active-ink", handleClearActiveInk);

    return () => {
      if (RAW_SUPPORTED && rawCanvas)
        rawCanvas.removeEventListener("pointerrawupdate", onRaw);
      unsubDpr();
      window.removeEventListener("pointerup", handleGlobalPointerUp);
      window.removeEventListener("pointercancel", handleGlobalPointerCancel);
      window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibilityChange);

      window.removeEventListener("margyn-clear-all", handleClearAll);
      window.removeEventListener("margyn-clear-margin", handleClearMargin);
      window.removeEventListener("margyn-group-undo", handleGroupUndo);
      window.removeEventListener("margyn-group-redo", handleGroupRedo);
      window.removeEventListener(`margyn-clear-page-${page}`, handleClearPage);
      window.removeEventListener("margyn-reload-all", handleReload);
      window.removeEventListener("margyn-undo", handleUndo);
      window.removeEventListener("margyn-redo", handleRedo);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keydown", mod);
      window.removeEventListener("keyup", mod);
      window.removeEventListener(
        "margyn-clear-active-ink",
        handleClearActiveInk,
      );
      if (activeInk === me.current) activeInk = null;
    };
  }, [
    page,
    kind,
    filePath,
    flush,
    dropPendingSave,
    getCacheKey,
    saveHistoryToCache,
    resize,
  ]);

  useEffect(() => {
    if (tool !== "text") commitEditor();
    if (tool !== "select") selRef.current = new Set();
    hover.current = null;
    hoverRawRef.current = null;
    lastHitPosRef.current = null;
    setCursor("default");
    if (ix.current) {
      ix.current = null;
      clearLiveAll();
      redrawStatic();
    }
    scheduleIdle();
  }, [tool]);

  // Toolbar changes (size / B / I / U / colour) apply live to an open editor.
  useEffect(() => {
    const ed = edRef.current;
    if (!ed || ed.done) return;
    const sy = ed.sync;
    if (textSize !== sy.size) {
      ed.fs = textSize;
      sy.size = textSize;
    }
    if (textBold !== sy.b) {
      ed.b = textBold;
      sy.b = textBold;
    }
    if (textItalic !== sy.i) {
      ed.i = textItalic;
      sy.i = textItalic;
    }
    if (textUnderline !== sy.u) {
      ed.u = textUnderline;
      sy.u = textUnderline;
    }
    if (color !== sy.color) {
      ed.color = color;
      sy.color = color;
    }
    layoutEditor(ed);
  }, [textSize, textBold, textItalic, textUnderline, color]);

  // Canvas never waits for web fonts: repaint once they are really loaded.
  useEffect(() => {
    let alive = true;
    ensureTextFonts(() => {
      if (!alive) return;
      if (!linesRef.current.some((s) => s.tool === "text")) return;
      mapVer.current++;
      redrawStatic();
      scheduleIdle();
    });
    return () => {
      alive = false;
    };
  }, []);

  const prevColor = useRef(color);
  useEffect(() => {
    if (prevColor.current === color) return;
    prevColor.current = color;
    if (cfg.current.tool === "select" && selRef.current.size) recolor(color);
  }, [color]);

  useEffect(
    () => () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (hoverRafRef.current) cancelAnimationFrame(hoverRafRef.current);
      if (previewRafRef.current) cancelAnimationFrame(previewRafRef.current);
      if (frozenTimerRef.current) clearTimeout(frozenTimerRef.current);
      const f = frozenRef.current;
      if (f) {
        f.width = 0;
        f.height = 0;
      }
      frozenRef.current = null;
      frozenCtxRef.current = null;
    },
    [],
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => api.current.down(e),
    [],
  );
  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => api.current.move(e),
    [],
  );
  const onPointerUp = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => api.current.finish(e, true),
    [],
  );
  const onPointerCancel = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => api.current.finish(e, false),
    [],
  );
  const onPointerEnter = useCallback(() => {
    setActive();
  }, []);
  const onPointerLeave = useCallback(() => {
    hover.current = null;
    hoverRawRef.current = null;
    lastHitPosRef.current = null;
    hoverRectCacheRef.current = null;
    if (!ix.current) {
      setCursor("default");
      // The selection frame is persistent UI, not a hover preview. Keep it
      // visible after mouse-up even when the pointer leaves the canvas; only
      // transient hover overlays (eraser ring / anchor hint) should disappear.
      const hasPersistentSelection =
        cfg.current.tool === "select" &&
        (selRef.current.size > 0 || !!selectedTextRef.current?.rects.length);
      if (!hasPersistentSelection && lastIdleBoundsRef.current) {
        clearLive(lastIdleBoundsRef.current);
        lastIdleBoundsRef.current = null;
        lastIdleSigRef.current = "";
      }
    }
  }, []);

  function openCanvasMenu(clientX: number, clientY: number) {
      const hasSelection = selRef.current.size > 0;

      const selNow = selected();
      const canEditText = selNow.length === 1 && kindOf(selNow[0]) === "text";
      const menuItems: any[] = [
        {
          label: "Undo",
          icon: Undo2,
          shortcut: "Ctrl+Z",
          onClick: () => undo(),
          disabled: !hist.current.past.length,
        },
        {
          label: "Redo",
          icon: Redo2,
          shortcut: "Ctrl+Shift+Z",
          onClick: () => redo(),
          disabled: !hist.current.future.length,
        },
        ...(canEditText
          ? [
              {
                label: "Edit Text",
                icon: Pencil,
                shortcut: "Enter",
                onClick: () => beginTextEdit(selNow[0]),
              },
            ]
          : []),
        { separator: true },
        {
          label: "Cut",
          icon: Scissors,
          shortcut: "Ctrl+X",
          onClick: () => copySelected(true),
          disabled: !hasSelection,
        },
        {
          label: "Copy",
          icon: Copy,
          shortcut: "Ctrl+C",
          onClick: () => copySelected(false),
          disabled: !hasSelection,
        },
        {
          label: "Paste",
          icon: ClipboardPaste,
          shortcut: "Ctrl+V",
          onClick: () => {
            // paste where the menu was opened
            lastPointer.x = clientX;
            lastPointer.y = clientY;
            if (inkClipboard) pasteClip(inkClipboard);
          },
          disabled: !inkClipboard,
        },
        {
          label: "Duplicate Selected",
          icon: Copy,
          shortcut: "Ctrl+D",
          onClick: () => duplicateSelected(),
          disabled: !hasSelection,
        },
        {
          label: "Delete Selected",
          icon: Trash2,
          danger: true,
          shortcut: "Del",
          onClick: () => deleteSelected(),
          disabled: !hasSelection,
        },
        { separator: true },
        {
          label: "Clear Current Page",
          icon: Eraser,
          onClick: () =>
            window.dispatchEvent(
              new CustomEvent(`margyn-clear-page-${cfg.current.page}`, {
                detail: { gid: newGroupId(), filePath: cfg.current.filePath },
              }),
            ),
        },
        {
          label: "Toggle Margin",
          icon: LayoutPanelLeft,
          shortcut: marginComboRef.current
            .split("+")
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
            .join("+"),
          onClick: () =>
            window.dispatchEvent(
              new CustomEvent("margyn-shortcut", {
                detail: marginComboRef.current,
              }),
            ),
        },
      ];

      if (cfg.current.onDeletePage) {
        menuItems.push({ separator: true });
        menuItems.push({
          label: "Delete This Page",
          icon: Trash2,
          danger: true,
          onClick: cfg.current.onDeletePage,
        });
      }

      openMenu(clientX, clientY, menuItems);
  }

  const onContextMenu = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      e.preventDefault();
      e.stopPropagation();
      openCanvasMenu(e.clientX, e.clientY);
    },
    [openMenu, undo, redo, duplicateSelected, deleteSelected, copySelected, pasteClip],
  );

  return {
    staticRef,
    dynamicRef,
    resize,
    redraw: redrawStatic,
    hoverCursor,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onLostPointerCapture: onPointerCancel,
      onPointerEnter,
      onPointerLeave,
      onContextMenu,
    },
  };
}
