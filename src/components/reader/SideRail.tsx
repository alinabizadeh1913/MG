"use client";

import React, { useLayoutEffect, useRef, useState } from "react";

/**
 * Right-hand column that hosts the side drawing toolbar + zoom/page panels.
 * - Fixed width so every panel lines up
 * - Height-aware: reports density to children via CSS data attribute
 * - Keeps the tool stack above page content
 * - Never clips hover shadows or tooltips
 */
export type SideDensity = "full" | "compact" | "minimal";

export function SideRail({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [density, setDensity] = useState<SideDensity>("full");

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    const measure = () => {
      // Prefer the viewer parent height; fall back to viewport.
      const parent = el.parentElement;
      const h = parent?.clientHeight || window.innerHeight;
      // Thresholds tuned for the vertical tool stack (tools + zoom + pages).
      if (h < 560) setDensity("minimal");
      else if (h < 720) setDensity("compact");
      else setDensity("full");
    };

    measure();
    const ro = new ResizeObserver(measure);
    if (el.parentElement) ro.observe(el.parentElement);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  return (
    <div
      ref={ref}
      data-side-density={density}
      className="absolute top-3 right-3 z-[500] w-14 sm:w-16 flex flex-col gap-2 items-stretch pointer-events-none overflow-visible [&>*]:pointer-events-auto"
      style={{ maxHeight: "calc(100% - 1.5rem)" }}
    >
      {children}
    </div>
  );
}
