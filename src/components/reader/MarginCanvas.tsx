"use client";

import React, { useLayoutEffect, useMemo, useRef } from "react";
import { useSession } from "@/providers/SessionProvider";
import { useTool } from "@/providers/ToolProvider";
import { useInkCanvas } from "./useInkCanvas";
import { getToolCursor } from "./inkGeometry";
import { useSoftPenCursor, SoftPenCursor } from "./useSoftPenCursor";

const identity = (x: number, y: number): [number, number] => [x, y];

/**
 * "Clear margin" icon: a canvas frame (corner brackets) with a bold X in the
 * middle – reads instantly as "wipe this whole area", no broom metaphor.
 */
function ClearMarginIcon({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 8V6a2 2 0 0 1 2-2h2" />
      <path d="M16 4h2a2 2 0 0 1 2 2v2" />
      <path d="M20 16v2a2 2 0 0 1-2 2h-2" />
      <path d="M8 20H6a2 2 0 0 1-2-2v-2" />
      <path d="m9.5 9.5 5 5" />
      <path d="m14.5 9.5-5 5" />
    </svg>
  );
}

export default function MarginCanvas({ filePath }: { filePath?: string }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const { currentPage } = useSession();
  const { tool, color } = useTool();

  const { staticRef, dynamicRef, resize, handlers, hoverCursor } = useInkCanvas(
    {
      kind: "margin",
      filePath: filePath || "",
      page: currentPage,
      toStored: identity,
      toScreen: identity,
    },
  );

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    resize(el.clientWidth, el.clientHeight);
    const ro = new ResizeObserver(([entry]) => {
      resize(entry.contentRect.width, entry.contentRect.height);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [resize]);

  // Declarative cursor: pen + shapes → coloured pen, eraser → eraser cursor.
  const toolCursor = useMemo(() => getToolCursor(tool, color), [tool, color]);
  // Select tool: "default", plus move/resize feedback coming from the hook's state.
  const cursor = tool === "select" ? hoverCursor : toolCursor;

  const softRef = useSoftPenCursor(dynamicRef, cursor);

  // Clear button: wipes ONLY this page's margin ink. The slide's own drawings are
  // not touched (dedicated event, ignored by every PDF layer).
  const handleClearMargin = () => {
    if (!filePath) return;
    window.dispatchEvent(
      new CustomEvent("margyn-clear-margin", { detail: { filePath } }),
    );
  };

  return (
    <div
      ref={wrapRef}
      className="flex-1 w-full h-full relative overflow-hidden select-none"
    >
      <canvas
        ref={staticRef}
        className="absolute inset-0 pointer-events-none"
      />
      <canvas
        ref={dynamicRef}
        {...handlers}
        style={{ touchAction: "none", cursor }}
        className="absolute inset-0 touch-none"
      />
      <SoftPenCursor spriteRef={softRef} />
      <button
        type="button"
        title="Clear margin (this page only)"
        aria-label="Clear margin for this page"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={handleClearMargin}
        className="absolute top-2 left-2 z-10 flex items-center justify-center w-9 h-9 rounded-lg bg-nm-panel/80 border border-nm-edge-strong text-nm-dim backdrop-blur-sm hover:text-nm-hot hover:bg-nm-raise active:scale-95 transition-colors cursor-pointer"
      >
        <ClearMarginIcon />
      </button>
    </div>
  );
}
