import type { ToolType } from "@/providers/ToolProvider";

export type Anchor = "top" | "right" | "bottom" | "left";

export interface Binding {
  id: string;
  anchor: Anchor;
}

export type StrokeTool = ToolType | "highlight-rect" | "redaction-rect" | "image";

/**
 * Every drawn object. `points` are in "stored space"
 * (normalised 0..1 for PDF pages, raw px for the margin canvas).
 *  - pen:            N points
 *  - rectangle/circle/line/arrow: 2 points (opposite corners / endpoints)
 *  - highlight-rect / redaction-rect: pairs of points [left,top],[right,bottom], ...
 *  - text:           [x,y] top-left + [x+fontSize,y] (font size encoded)
 *  - image:          2 points (opposite corners) + `image` data URL
 */
export interface Stroke {
  id?: string;
  points: number[][];
  color: string;
  size: number;
  tool?: StrokeTool;
  isEraser?: boolean; // legacy data only
  start?: Binding | null; // arrow start glued to a shape
  end?: Binding | null; // arrow end glued to a shape
  /** tool "text": content ("\n" = new line) and style flags. See inkTextBlock.ts */
  text?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** tool "image": PNG data URL of the captured region */
  image?: string;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A horizontal run of text with the x position of every character boundary. */
export interface TextRun {
  left: number;
  right: number;
  xs: number[];
  /** Logical text for this positioned run (used by V-tool text selection). */
  text?: string;
  /** Run direction; xs are stored in visual left-to-right order. */
  rtl?: boolean;
  /** Internal marker used when a masked run is split into visible fragments. */
  selectionGroup?: number;
}

/** One visual line of text, in PDF-page CSS pixels. */
export interface TextLine {
  top: number;
  bottom: number;
  h: number;
  rtl: boolean;
  runs: TextRun[];
  /** Full logical line text, when the source is a text-bearing PDF. */
  text?: string;
}

export type HandleId = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
