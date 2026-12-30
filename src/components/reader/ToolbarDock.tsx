"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import Toolbar from "./Toolbar";
import { usePaneFocused } from "./PaneContext";
import {
  useToolbarActions,
  useToolbarLayout,
  type ToolbarActions,
  type ToolbarPlacement,
} from "@/providers/ToolbarLayoutProvider";

/** Gap between a free toolbar and the edges of the page (CSS px). */
const EDGE = 8;

type DockSlot = Exclude<ToolbarPlacement, "header">;

/**
 * Renders the drawing toolbar inside a viewer when the chosen placement matches `slot`.
 *  - "bottom" : floating, bottom centre of the page.
 *  - "free"   : floating, draggable.
 * Only the focused split pane shows it, so there is never more than one toolbar.
 */
export function ToolbarDock({ slot }: { slot: DockSlot }) {
  const { placement } = useToolbarLayout();
  const focused = usePaneFocused();
  const actions = useToolbarActions();

  if (placement !== slot || !focused || !actions) return null;

  if (slot === "bottom")
    return (
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-[80] max-w-[calc(100%-1.5rem)] px-1">
        <Toolbar {...actions} menuDir="up" floating />
      </div>
    );

  return <FreeDock actions={actions} />;
}

function FreeDock({ actions }: { actions: ToolbarActions }) {
  const { freePos, setFreePos } = useToolbarLayout();
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ pw: 0, ph: 0, w: 0, h: 0 });
  const drag = useRef<{
    x0: number;
    y0: number;
    left: number;
    top: number;
    rx: number;
    ry: number;
    fx: number;
    fy: number;
  } | null>(null);

  // measure the page (parent) and the toolbar itself
  useLayoutEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    const measure = () => {
      const next = {
        pw: parent.clientWidth,
        ph: parent.clientHeight,
        w: el.offsetWidth,
        h: el.offsetHeight,
      };
      setBox((p) =>
        p.pw === next.pw && p.ph === next.ph && p.w === next.w && p.h === next.h
          ? p
          : next,
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(parent);
    return () => ro.disconnect();
  }, []);

  const rx = Math.max(0, box.pw - box.w - 2 * EDGE);
  const ry = Math.max(0, box.ph - box.h - 2 * EDGE);
  const left = EDGE + freePos.fx * rx;
  const top = EDGE + freePos.fy * ry;

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    drag.current = {
      x0: e.clientX,
      y0: e.clientY,
      left: el.offsetLeft,
      top: el.offsetTop,
      rx,
      ry,
      fx: freePos.fx,
      fy: freePos.fy,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    document.body.style.cursor = "grabbing";
    document.body.style.userSelect = "none";
  };

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const el = ref.current;
    if (!d || !el) return;
    const nl = Math.min(EDGE + d.rx, Math.max(EDGE, d.left + e.clientX - d.x0));
    const nt = Math.min(EDGE + d.ry, Math.max(EDGE, d.top + e.clientY - d.y0));
    el.style.left = `${nl}px`;
    el.style.top = `${nt}px`;
    d.fx = d.rx ? (nl - EDGE) / d.rx : 0.5;
    d.fy = d.ry ? (nt - EDGE) / d.ry : 0;
  };

  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    setFreePos({ fx: d.fx, fy: d.fy });
  };

  return (
    <div
      ref={ref}
      className="absolute z-[80]"
      style={{
        left,
        top,
        visibility: box.pw ? "visible" : "hidden",
      }}
    >
      <Toolbar
        {...actions}
        floating
        menuDir={freePos.fy > 0.5 ? "up" : "down"}
        menuAlignEnd={freePos.fx > 0.5}
        dragHandleProps={{
          onPointerDown: onDown,
          onPointerMove: onMove,
          onPointerUp: onUp,
          onPointerCancel: onUp,
        }}
      />
    </div>
  );
}
