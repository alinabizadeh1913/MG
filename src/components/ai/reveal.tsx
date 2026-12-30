"use client";
import { memo, useEffect, useRef, useState } from "react";
import { MarkdownView } from "./Markdown";
import { nextLength, visibleMarkdown } from "./revealCore";

const Md = memo(MarkdownView);

export function MargynMark({ state = "idle", size = 22, label }: { state?: "idle" | "preparing" | "receiving" | "done" | "error"; size?: number; label?: string }) {
  return (
    <span className="mg-status" role={label ? "status" : undefined}>
      <svg className="mg-mark" data-state={state} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
        <rect className="mg-orbit" x="6" y="6" width="20" height="20" rx="6" />
        <rect className="mg-orbit mg-orbit-b" x="9" y="9" width="14" height="14" rx="3" />
        <path className="mg-core" d="M16 11l5 5-5 5-5-5z" />
      </svg>
      {label && <span>{label}</span>}
    </span>
  );
}

/** live: the model is still sending. from: animate an already received answer from this length. */
export function Reveal({ text, live = false, from, className, onProgress, forceDir }: { text: string; live?: boolean; from?: number; className?: string; onProgress?: (n: number) => void; forceDir?: "rtl" | "ltr" | null }) {
  const animate = useRef(live || from !== undefined);
  const [len, setLen] = useState(() => (animate.current ? from ?? 0 : text.length));
  const prefix = useRef("");
  if (live) animate.current = true;
  // A different document (not a continuation) is never replayed.
  if (!text.startsWith(prefix.current)) {
    prefix.current = "";
    animate.current = live;
    setLen(live ? 0 : text.length);
  } else prefix.current = text.slice(0, Math.min(40, len));
  const behind = animate.current && len < text.length;

  useEffect(() => {
    if (!behind) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.hidden) { setLen(text.length); return; }
    let last = performance.now();
    let id = requestAnimationFrame(function tick(now) {
      if (now - last < 45) { id = requestAnimationFrame(tick); return; }
      const frames = Math.min(8, Math.round((now - last) / 45));
      last = now;
      setLen((n) => nextLength(text, n, frames));
    });
    return () => cancelAnimationFrame(id);
  }, [behind, text, len]);
  useEffect(() => { onProgress?.(len); }, [len, onProgress]);

  return (
    <div className="mg-reveal">
      <Md text={behind ? visibleMarkdown(text, len) : text} className={className} forceDir={forceDir} />
      {(live || behind) && (
        <div className="mg-reveal-bar" dir="ltr">
          <MargynMark state="receiving" size={18} label={live ? "Generating…" : "Displaying answer"} />
          {!live && <button type="button" onClick={() => setLen(text.length)}>Show all</button>}
        </div>
      )}
      {animate.current && !live && !behind && <span className="mg-finish"><MargynMark state="done" size={18} /></span>}
    </div>
  );
}
