"use client";
import React, { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { subscribeGenJobs, type GenJob } from "@/ai/generationJobs";

/** Non-blocking indicator that AI work continues after navigation. */
export function GenJobsBanner() {
  const [jobs, setJobs] = useState<GenJob[]>([]);
  useEffect(() => subscribeGenJobs(setJobs), []);
  const running = jobs.filter((j) => j.status === "running");
  const recentDone = jobs.filter((j) => j.status === "done").slice(0, 1);
  if (!running.length && !recentDone.length) return null;
  return (
    <div className="pointer-events-none fixed bottom-4 start-1/2 z-[200] flex -translate-x-1/2 flex-col items-center gap-1.5">
      {running.map((j) => (
        <div
          key={j.id}
          className="pointer-events-auto flex max-w-[min(92vw,420px)] items-center gap-2 rounded-full border border-[var(--mg-border)] bg-[var(--mg-surface)]/95 px-3.5 py-1.5 text-[12px] text-[var(--mg-text)] shadow-[0_10px_28px_rgba(0,0,0,.28)] backdrop-blur-md"
          title="Generation continues in the background — you can navigate freely"
        >
          <Loader2 size={14} className="shrink-0 animate-spin text-[var(--mg-accent)]" />
          <span className="min-w-0 truncate font-medium">{j.label}</span>
          <span className="shrink-0 text-[10.5px] text-[var(--mg-muted)]">running in background</span>
        </div>
      ))}
      {recentDone.map((j) => (
        <div
          key={j.id}
          className="pointer-events-auto flex max-w-[min(92vw,420px)] items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-3.5 py-1.5 text-[12px] text-emerald-200 shadow-[0_10px_28px_rgba(0,0,0,.2)]"
        >
          <span className="min-w-0 truncate font-medium">{j.label}</span>
          <span className="shrink-0 text-[10.5px] opacity-80">saved</span>
        </div>
      ))}
    </div>
  );
}
