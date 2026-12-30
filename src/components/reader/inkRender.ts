import type { Anchor, Box, Stroke } from "./inkTypes";
import { drawTextBlock } from "./inkTextBlock";
import {
  anchorPoint,
  arrowTangent,
  connector,
  getHandles,
  headLen,
  kindOf,
  ANCHORS,
} from "./inkGeometry";

// Selection / marquee colour follows the theme accent (ES live binding: every
// importer sees the new value after syncAccent()).
export let ACCENT = "#ef2b3a";
export let ACCENT_FILL = "rgba(239,43,58,0.10)";

export function syncAccent() {
  if (typeof document === "undefined") return;
  const v = getComputedStyle(document.documentElement)
    .getPropertyValue("--nm-accent")
    .trim()
    .split(/\s+/);
  if (v.length < 3) return;
  ACCENT = `rgb(${v[0]},${v[1]},${v[2]})`;
  ACCENT_FILL = `rgba(${v[0]},${v[1]},${v[2]},0.10)`;
}

if (typeof window !== "undefined") {
  window.addEventListener("margyn-theme-change", syncAccent);
  // first sync once the DOM/theme attribute exists
  queueMicrotask(syncAccent);
}
export const HIGHLIGHT_ALPHA = 0.4;

/** decoded image stamps (data URL → HTMLImageElement), LRU-capped */
const IMAGE_CACHE_MAX = 48;
const imageCache = new Map<string, HTMLImageElement>();
const imageWaiters = new Map<string, Set<() => void>>();

function touchImageCache(src: string, img: HTMLImageElement) {
  // Map keeps insertion order — re-insert to mark as most-recently used
  if (imageCache.has(src)) imageCache.delete(src);
  imageCache.set(src, img);
  while (imageCache.size > IMAGE_CACHE_MAX) {
    const oldest = imageCache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    imageCache.delete(oldest);
    imageWaiters.delete(oldest);
  }
}

export function getStrokeImage(
  src: string,
  onReady?: () => void,
): HTMLImageElement | null {
  if (!src) return null;
  let img = imageCache.get(src);
  if (img) {
    touchImageCache(src, img);
    if (img.complete && img.naturalWidth > 0) return img;
    if (onReady) {
      let set = imageWaiters.get(src);
      if (!set) {
        set = new Set();
        imageWaiters.set(src, set);
      }
      set.add(onReady);
    }
    return null;
  }
  img = new Image();
  // decode async without blocking main thread more than necessary
  try {
    (img as any).decoding = "async";
  } catch {}
  touchImageCache(src, img);
  if (onReady) {
    let set = imageWaiters.get(src);
    if (!set) {
      set = new Set();
      imageWaiters.set(src, set);
    }
    set.add(onReady);
  }
  img.onload = () => {
    const set = imageWaiters.get(src);
    if (set) {
      imageWaiters.delete(src);
      set.forEach((fn) => {
        try {
          fn();
        } catch {}
      });
    }
  };
  img.onerror = () => {
    imageCache.delete(src);
    imageWaiters.delete(src);
  };
  img.src = src;
  return null;
}

/**
 * Traces a freehand pen stroke as a chain of quadratic curves whose control
 * points are the samples and whose end points are the midpoints between
 * consecutive samples (a uniform quadratic B-spline): smooth, no overshoot,
 * and it needs NO look-ahead.
 *
 * This is the ONE definition of the pen curve. The live preview, the commit to
 * the static canvas and every later redraw (resize, undo, reload, eraser...)
 * all go through it, so the ink can never change shape after it was drawn.
 * (Before, the live path used midpoint curves while redraws used Catmull-Rom,
 * so strokes visibly "snapped" to a different shape on every repaint.)
 *
 * `extra` are additional trailing points (predicted samples) that are traced
 * as if they were part of `p`, without having to concatenate the arrays.
 */
export function tracePen(
  ctx: CanvasRenderingContext2D,
  p: number[],
  extra?: number[],
) {
  const na = p.length >> 1;
  const n = na + (extra ? extra.length >> 1 : 0);
  if (!n) return;
  const X = (i: number) => (i < na ? p[i * 2] : extra![(i - na) * 2]);
  const Y = (i: number) => (i < na ? p[i * 2 + 1] : extra![(i - na) * 2 + 1]);

  ctx.moveTo(X(0), Y(0));
  if (n === 1) {
    ctx.lineTo(X(0) + 0.01, Y(0));
    return;
  }
  for (let i = 1; i < n - 1; i++) {
    const cx = X(i),
      cy = Y(i);
    ctx.quadraticCurveTo(cx, cy, (cx + X(i + 1)) / 2, (cy + Y(i + 1)) / 2);
  }
  ctx.lineTo(X(n - 1), Y(n - 1));
}

/**
 * Same curve as `tracePen`, but starting at control point `from` (>= 1): the
 * path begins at the midpoint between samples `from` and `from + 1`, which is
 * exactly where a previously baked prefix (curve segments 1..from) ended.
 * Used by the live-stroke renderer so that only the newest samples have to be
 * re-stroked every frame, however long the stroke already is.
 */
export function tracePenFrom(
  ctx: CanvasRenderingContext2D,
  p: number[],
  from: number,
  extra?: number[],
) {
  const na = p.length >> 1;
  const n = na + (extra ? extra.length >> 1 : 0);
  if (from < 1 || n < from + 2) return;
  const X = (i: number) => (i < na ? p[i * 2] : extra![(i - na) * 2]);
  const Y = (i: number) => (i < na ? p[i * 2 + 1] : extra![(i - na) * 2 + 1]);

  ctx.moveTo((X(from) + X(from + 1)) / 2, (Y(from) + Y(from + 1)) / 2);
  for (let i = from + 1; i < n - 1; i++) {
    const cx = X(i),
      cy = Y(i);
    ctx.quadraticCurveTo(cx, cy, (cx + X(i + 1)) / 2, (cy + Y(i + 1)) / 2);
  }
  ctx.lineTo(X(n - 1), Y(n - 1));
}

/** Draws any element from its SCREEN-space flat points. */
export function paintStroke(
  ctx: CanvasRenderingContext2D,
  s: Stroke,
  p: number[],
) {
  const n = p.length >> 1;
  if (!n) return;
  const k = kindOf(s);
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = s.size;
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;

  switch (k) {
    case "text":
      drawTextBlock(ctx, s, p);
      break;

    case "image": {
      if (n < 2 || !s.image) break;
      const x = Math.min(p[0], p[2]);
      const y = Math.min(p[1], p[3]);
      const w = Math.abs(p[0] - p[2]);
      const h = Math.abs(p[1] - p[3]);
      if (w < 0.5 || h < 0.5) break;
      const img = getStrokeImage(s.image);
      if (img) {
        try {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(img, x, y, w, h);
        } catch {}
      } else {
        // placeholder while decoding
        ctx.save();
        ctx.strokeStyle = "rgba(56,189,248,0.5)";
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, w, h);
        ctx.restore();
      }
      break;
    }

    case "eraser": // legacy pixel-eraser strokes from older saves
      ctx.globalCompositeOperation = "destination-out";
      ctx.strokeStyle = "#000";
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      if (n === 1) ctx.lineTo(p[0] + 0.01, p[1]);
      for (let i = 1; i < n; i++) ctx.lineTo(p[i * 2], p[i * 2 + 1]);
      ctx.stroke();
      break;

    case "redaction-rect": {
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      for (let i = 0; i + 3 < p.length; i += 4) {
        const x0 = Math.min(p[i], p[i + 2]);
        const x1 = Math.max(p[i], p[i + 2]);
        const y0 = Math.min(p[i + 1], p[i + 3]);
        const y1 = Math.max(p[i + 1], p[i + 3]);
        ctx.rect(x0, y0, x1 - x0, y1 - y0);
      }
      ctx.fill();
      break;
    }

    case "highlight-rect": {
      ctx.globalCompositeOperation = "multiply";
      ctx.globalAlpha = HIGHLIGHT_ALPHA;
      // ONE path: overlapping rects are filled once (no darker seams)
      ctx.beginPath();
      for (let i = 0; i + 3 < p.length; i += 4) {
        const x0 = Math.min(p[i], p[i + 2]),
          x1 = Math.max(p[i], p[i + 2]),
          y0 = Math.min(p[i + 1], p[i + 3]),
          y1 = Math.max(p[i + 1], p[i + 3]);
        ctx.rect(x0, y0, x1 - x0, y1 - y0);
      }
      ctx.fill();
      break;
    }

    case "rectangle": {
      if (n < 2) break;
      ctx.lineJoin = "miter";
      ctx.strokeRect(
        Math.min(p[0], p[2]),
        Math.min(p[1], p[3]),
        Math.abs(p[0] - p[2]),
        Math.abs(p[1] - p[3]),
      );
      break;
    }
    case "circle": {
      if (n < 2) break;
      const rx = Math.abs(p[0] - p[2]) / 2,
        ry = Math.abs(p[1] - p[3]) / 2;
      if (rx < 0.01 && ry < 0.01) break;
      ctx.beginPath();
      ctx.ellipse(
        (p[0] + p[2]) / 2,
        (p[1] + p[3]) / 2,
        rx,
        ry,
        0,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
      break;
    }
    case "line":
      if (n < 2) break;
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      ctx.lineTo(p[2], p[3]);
      ctx.stroke();
      break;

    case "arrow": {
      if (n < 2) break;
      const cv = connector(p, s.start, s.end);
      const len = Math.hypot(cv.p3[0] - cv.p0[0], cv.p3[1] - cv.p0[1]);
      if (len < 0.5) break;
      const hl = Math.min(headLen(s.size), Math.max(len * 0.6, 4));
      const hw = hl * 0.42;
      const t = arrowTangent(cv);
      const tip = cv.p3;
      const ex = tip[0] - t[0] * hl * 0.7;
      const ey = tip[1] - t[1] * hl * 0.7;
      ctx.lineCap = "butt";
      ctx.beginPath();
      ctx.moveTo(cv.p0[0], cv.p0[1]);
      if (cv.curved)
        ctx.bezierCurveTo(cv.c1[0], cv.c1[1], cv.c2[0], cv.c2[1], ex, ey);
      else ctx.lineTo(ex, ey);
      ctx.stroke();
      const bx = tip[0] - t[0] * hl,
        by = tip[1] - t[1] * hl;
      ctx.beginPath();
      ctx.moveTo(tip[0], tip[1]);
      ctx.lineTo(bx - t[1] * hw, by + t[0] * hw);
      ctx.lineTo(bx + t[1] * hw, by - t[0] * hw);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = Math.max(1, s.size * 0.5);
      ctx.lineJoin = "round";
      ctx.stroke();
      break;
    }

    default: {
      // pen
      if (n === 1) {
        ctx.beginPath();
        ctx.arc(p[0], p[1], s.size / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        tracePen(ctx, p);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

/* ───────────── overlay UI ───────────── */

export interface SelInfo {
  boxes: Box[];
  bbox: Box | null;
  /** single line/arrow selected → endpoint handles instead of bbox */
  endpoints: [number, number][] | null;
}

export function drawSelectionUI(ctx: CanvasRenderingContext2D, info: SelInfo) {
  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = ACCENT;
  if (info.endpoints) {
    ctx.fillStyle = "#fff";
    ctx.lineWidth = 1.6;
    for (const [x, y] of info.endpoints) {
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
    return;
  }
  if (info.boxes.length > 1) {
    ctx.globalAlpha = 0.55;
    for (const b of info.boxes) ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w, b.h);
    ctx.globalAlpha = 1;
  }
  if (info.bbox) {
    const b = info.bbox;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w, b.h);
    ctx.fillStyle = "#fff";
    ctx.lineWidth = 1.5;
    for (const h of getHandles(b)) {
      ctx.beginPath();
      ctx.rect(h.x - 4, h.y - 4, 8, 8);
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function drawAnchorHints(
  ctx: CanvasRenderingContext2D,
  box: Box,
  active: Anchor | null,
) {
  ctx.save();
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 1.5;
  ctx.globalAlpha = 0.9;
  ctx.strokeRect(box.x, box.y, box.w, box.h);
  ctx.globalAlpha = 1;
  for (const a of ANCHORS) {
    const [x, y] = anchorPoint(box, a);
    ctx.beginPath();
    ctx.arc(x, y, a === active ? 6 : 4, 0, Math.PI * 2);
    ctx.fillStyle = a === active ? ACCENT : "#fff";
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

export function drawMarquee(ctx: CanvasRenderingContext2D, b: Box) {
  ctx.save();
  ctx.fillStyle = ACCENT_FILL;
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 1;
  ctx.fillRect(b.x, b.y, b.w, b.h);
  ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w, b.h);
  ctx.restore();
}

export function drawEraserRing(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "rgba(0,0,0,0.55)";
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.beginPath();
  ctx.arc(x, y, r - 1, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}
