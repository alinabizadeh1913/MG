import type { TextLine } from "./inkTypes";

/** nearest line by vertical distance; -1 when nothing is reasonably close */
function pickLine(lines: TextLine[], y: number, strict: boolean): number {
  let best = -1,
    bestD = Infinity;
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    const d = y < L.top ? L.top - y : y > L.bottom ? y - L.bottom : 0;
    const dc = Math.abs(y - (L.top + L.bottom) / 2);
    const score = d * 1000 + dc;
    if (score < bestD) {
      bestD = score;
      best = i;
    }
  }
  if (best < 0) return -1;
  const L = lines[best];
  const d = y < L.top ? L.top - y : y > L.bottom ? y - L.bottom : 0;
  if (strict && d > L.h * 1.2) return -1;
  return best;
}

/** snap x to the closest character boundary on a line */
function snapX(line: TextLine, x: number): number {
  let best = x,
    bd = Infinity;
  for (const r of line.runs) {
    if (x <= r.left) {
      if (r.left - x < bd) {
        bd = r.left - x;
        best = r.left;
      }
      continue;
    }
    if (x >= r.right) {
      if (x - r.right < bd) {
        bd = x - r.right;
        best = r.right;
      }
      continue;
    }
    for (const bx of r.xs) {
      const d = Math.abs(bx - x);
      if (d < bd) {
        bd = d;
        best = bx;
      }
    }
  }
  return best;
}

/** pieces of the line between x0 and x1, merged across word gaps */
function lineRects(line: TextLine, x0: number, x1: number): number[][] {
  if (x1 < x0) [x0, x1] = [x1, x0];
  const pieces: number[][] = [];
  for (const r of line.runs) {
    const l = Math.max(r.left, x0),
      rr = Math.min(r.right, x1);
    if (rr - l > 0.5) pieces.push([l, rr]);
  }
  const merged: number[][] = [];
  const gap = line.h * 0.45;
  for (const p of pieces) {
    const last = merged[merged.length - 1];
    if (last && p[0] - last[1] <= gap) last[1] = Math.max(last[1], p[1]);
    else merged.push([p[0], p[1]]);
  }
  return merged.map(([l, r]) => [l, line.top, r, line.bottom]);
}

/**
 * Both drag ends are far from any text line: behave like a box-select and
 * take the text that lies inside the dragged rectangle.
 */
function boxSelect(
  lines: TextLine[],
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number[][] {
  const x0 = Math.min(ax, bx),
    x1 = Math.max(ax, bx),
    y0 = Math.min(ay, by),
    y1 = Math.max(ay, by);
  const out: number[][] = [];
  for (const L of lines) {
    const cy = (L.top + L.bottom) / 2;
    if (cy < y0 || cy > y1) continue;
    out.push(...lineRects(L, x0, x1));
  }
  return out;
}

/**
 * Text-selection style highlight: returns perfectly straight rectangles
 * (l,t,r,b) that cover ONLY the text between the two points.
 * Returns [] when there is no text under the drag.
 */
export function selectionRects(
  lines: TextLine[],
  ax: number,
  ay: number,
  bx: number,
  by: number,
  mode: "auto" | "box" = "auto",
): number[][] {
  if (!lines.length) return [];
  if (mode === "box") return boxSelect(lines, ax, ay, bx, by);
  let ia = pickLine(lines, ay, true);
  let ib = pickLine(lines, by, true);
  if (ia < 0 && ib < 0) return boxSelect(lines, ax, ay, bx, by);
  if (ia < 0) ia = pickLine(lines, ay, false);
  if (ib < 0) ib = pickLine(lines, by, false);

  if (ia === ib)
    return lineRects(lines[ia], snapX(lines[ia], ax), snapX(lines[ia], bx));

  // Reading order = top → bottom. Direction (RTL/LTR) decides which side of
  // the first/last line is "the rest of the line" in reading order.
  if (ia > ib) {
    [ia, ib] = [ib, ia];
    [ax, bx] = [bx, ax];
  }
  const out: number[][] = [];
  const first = lines[ia],
    last = lines[ib];
  // Prefer the dominant direction across the selected span so mixed pages
  // (Persian body + Latin captions) still select sentence-wise correctly.
  let rtlVotes = 0;
  let ltrVotes = 0;
  for (let i = ia; i <= ib; i++) {
    if (lines[i].rtl) rtlVotes++;
    else ltrVotes++;
  }
  const spanRtl = rtlVotes >= ltrVotes;
  const firstRtl = first.rtl || spanRtl;
  const lastRtl = last.rtl || spanRtl;
  const xa = snapX(first, ax),
    xb = snapX(last, bx);
  // RTL: rest of first line is toward the LEFT; LTR: toward the RIGHT.
  out.push(
    ...lineRects(first, firstRtl ? -Infinity : xa, firstRtl ? xa : Infinity),
  );
  for (let i = ia + 1; i < ib; i++)
    out.push(...lineRects(lines[i], -Infinity, Infinity));
  // RTL: last line from LEFT edge up to xb; LTR: from xb to RIGHT edge.
  out.push(
    ...lineRects(last, lastRtl ? xb : -Infinity, lastRtl ? Infinity : xb),
  );
  return out;
}


/** Return logical character offsets covered by a set of selection rectangles. */
export function selectedCharacterIndexes(
  lines: TextLine[],
  rects: number[][],
): number[] {
  if (!rects.length) return [];
  const picked = new Set<number>();
  let lineOffset = 0;
  for (const line of lines) {
    const lineRects = rects.filter(
      (r) => r[3] > line.top && r[1] < line.bottom && r[2] > r[0],
    );
    const chars = Array.from(line.text ?? line.runs.map((r) => r.text ?? "").join(""));
    if (lineRects.length) {
      let runOffset = 0;
      for (const run of line.runs) {
        const runChars = Array.from(run.text ?? "");
        if (run.xs.length >= runChars.length + 1) {
          for (let i = 0; i < runChars.length; i++) {
            const visualIndex = run.rtl ? runChars.length - 1 - i : i;
            const a = run.xs[visualIndex];
            const b = run.xs[visualIndex + 1];
            const left = Math.min(a, b);
            const right = Math.max(a, b);
            if (lineRects.some((r) => right > r[0] + 0.01 && left < r[2] - 0.01))
              picked.add(lineOffset + runOffset + i);
          }
        }
        runOffset += runChars.length;
      }
    }
    lineOffset += chars.length + 1;
  }
  return [...picked].sort((a, b) => a - b);
}

/**
 * Extract logical characters covered by selectionRects().  The PDF text
 * geometry stores character boundaries left-to-right; RTL runs therefore map
 * those visual boundaries back to their logical (right-to-left) character
 * order before building clipboard text.
 */
export function selectedTextFromRects(
  lines: TextLine[],
  rects: number[][],
): string {
  if (!rects.length) return "";
  const output: string[] = [];
  for (const line of lines) {
    const lineRects = rects.filter(
      (r) => r[3] > line.top && r[1] < line.bottom && r[2] > r[0],
    );
    if (!lineRects.length) continue;
    const runs = line.rtl ? [...line.runs].reverse() : line.runs;
    const parts: string[] = [];
    let previousRun: (typeof runs)[number] | null = null;
    for (const run of runs) {
      const chars = Array.from(run.text ?? "");
      if (!chars.length || run.xs.length < chars.length + 1) continue;
      let picked = "";
      for (let i = 0; i < chars.length; i++) {
        const visualIndex = run.rtl ? chars.length - 1 - i : i;
        const a = run.xs[visualIndex];
        const b = run.xs[visualIndex + 1];
        const left = Math.min(a, b);
        const right = Math.max(a, b);
        if (lineRects.some((r) => right > r[0] + 0.01 && left < r[2] - 0.01))
          picked += chars[i];
      }
      if (picked) {
        const sameSourceRun =
          previousRun &&
          run.selectionGroup !== undefined &&
          previousRun.selectionGroup === run.selectionGroup;
        if (previousRun && !sameSourceRun) {
          const gap = line.rtl
            ? previousRun.left - run.right
            : run.left - previousRun.right;
          if (gap > line.h * 0.16 && !parts[parts.length - 1].endsWith(" "))
            parts.push(" ");
        }
        parts.push(picked);
        previousRun = run;
      }
    }
    const value = parts.join("");
    if (value) output.push(value);
  }
  return output.join("\n");
}

/**
 * Marker-style highlight for areas WITHOUT text (images, scanned pages,
 * the margin canvas). A nearly straight drag becomes a clean band of
 * marker thickness, any other drag becomes the dragged rectangle.
 */
export function freeRects(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  size: number,
): number[][] {
  let x0 = Math.min(ax, bx),
    x1 = Math.max(ax, bx),
    y0 = Math.min(ay, by),
    y1 = Math.max(ay, by);
  const w = x1 - x0,
    h = y1 - y0;
  if (Math.hypot(w, h) < 4) return [];
  const band = Math.max(14, size * 1.5);
  if (h < band * 0.5 && w >= h) {
    const cy = (y0 + y1) / 2;
    y0 = cy - band / 2;
    y1 = cy + band / 2;
  } else if (w < band * 0.5 && h > w) {
    const cx = (x0 + x1) / 2;
    x0 = cx - band / 2;
    x1 = cx + band / 2;
  }
  return [[x0, y0, x1, y1]];
}

/** Text-snapped highlight when there is text, free marker otherwise. */
export function highlightRects(
  lines: TextLine[],
  ax: number,
  ay: number,
  bx: number,
  by: number,
  size: number,
): number[][] {
  const t = selectionRects(lines, ax, ay, bx, by);
  return t.length ? t : freeRects(ax, ay, bx, by, size);
}