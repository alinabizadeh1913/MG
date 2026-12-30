"use client";

import React, { useEffect, useRef, useState } from "react";

interface SplashScreenProps {
  isAppReady: boolean;
}

const LOADING_PHRASES = [
  "Initializing core systems...",
  "Loading workspace environment...",
  "Syncing local database...",
  "Preparing annotation engine...",
  "Restoring preferences...",
  "Almost ready...",
];

/* ------------------------------------------------------------------
   Timing (all in ms)
------------------------------------------------------------------- */
// Keep the existing minimum loading time, then add a fixed two-second
// finishing window after BOTH the minimum and app readiness are reached.
// This makes the splash exactly two seconds longer even on slower starts.
const MIN_DURATION_MS = 4500;
const EXTRA_READY_DELAY_MS = 2000;
const READY_HOLD_MS = 600;
const CONTENT_FADE_MS = 500;
const BG_FADE_MS = 900;

type Phase = "loading" | "ready" | "exit-content" | "exit-bg" | "hidden";

export default function SplashScreen({ isAppReady }: SplashScreenProps) {
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState<Phase>("loading");

  // Keep the interval stable while always reading the latest readiness value.
  const readyRef = useRef(isAppReady);
  readyRef.current = isAppReady;
  const finishWindowStartedAtRef = useRef<number | null>(null);

  useEffect(() => {
    const start = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const elapsed = now - start;
      const t = Math.min(elapsed / MIN_DURATION_MS, 1);
      const eased = -(Math.cos(Math.PI * t) - 1) / 2;

      let next = Math.floor(eased * 100);
      if (t < 1 || !readyRef.current) next = Math.min(next, 99);

      // Start the extra two-second hold only after the original completion
      // conditions have both been met. A late app start therefore still
      // receives the same additional time instead of losing it to the floor.
      if (t >= 1 && readyRef.current) {
        if (finishWindowStartedAtRef.current === null) {
          finishWindowStartedAtRef.current = now;
        }

        const finishWindowElapsed = now - finishWindowStartedAtRef.current;
        if (finishWindowElapsed >= EXTRA_READY_DELAY_MS) {
          setProgress(100);
          window.clearInterval(id);
          return;
        }

        // Hold at 99% while the final workspace checks settle.
        next = 99;
      } else {
        finishWindowStartedAtRef.current = null;
      }

      setProgress((prev) => Math.max(prev, next));
    }, 40);

    return () => window.clearInterval(id);
  }, []);

  // Exit sequence: ready hold -> content fades -> background fades -> unmount.
  useEffect(() => {
    if (progress < 100) return;

    setPhase("ready");
    const t1 = window.setTimeout(() => setPhase("exit-content"), READY_HOLD_MS);
    const t2 = window.setTimeout(
      () => setPhase("exit-bg"),
      READY_HOLD_MS + CONTENT_FADE_MS,
    );
    const t3 = window.setTimeout(
      () => setPhase("hidden"),
      READY_HOLD_MS + CONTENT_FADE_MS + BG_FADE_MS + 80,
    );

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [progress >= 100]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep every native BrowserView forced-hidden while the splash covers the window.
  // BrowserViews paint above HTML; without this, External AI can flash on top of loading.
  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.externalAiSetAppSurfaceReady) return;
    if (phase === "hidden") {
      void api.externalAiSetAppSurfaceReady(true).catch(() => {});
      return;
    }
    void api.externalAiSetAppSurfaceReady(false).catch(() => {});
    return () => {
      void api.externalAiSetAppSurfaceReady(true).catch(() => {});
    };
  }, [phase]);

  if (phase === "hidden") return null;

  const phraseIndex = Math.min(
    Math.floor(progress / (100 / LOADING_PHRASES.length)),
    LOADING_PHRASES.length - 1,
  );
  const isLeaving = phase === "exit-content" || phase === "exit-bg";
  const isBgFading = phase === "exit-bg";
  const isFinalizing = progress >= 99 && isAppReady;

  return (
    <div
      className="mg-brand-locked mg-splash fixed inset-0 z-[99999] flex flex-col items-center justify-center overflow-hidden"
      style={{
        backgroundColor: "rgb(var(--nm-deep))",
        opacity: isBgFading ? 0 : 1,
        transition: `opacity ${BG_FADE_MS}ms cubic-bezier(0.4, 0, 0.2, 1)`,
        pointerEvents: isBgFading ? "none" : "auto",
        willChange: "opacity",
      }}
      role="status"
      aria-live="polite"
      aria-label="MARGYN is loading"
    >
      {/* Static ambient layers: intentionally avoid animated blur for smoothness. */}
      <div className="mg-splash-backdrop pointer-events-none absolute inset-0" aria-hidden />
      <div className="mg-dots pointer-events-none absolute inset-0 opacity-[0.24]" aria-hidden />
      <div className="mg-splash-vignette pointer-events-none absolute inset-0" aria-hidden />

      <div
        className="mg-splash-content relative z-10 flex w-full flex-col items-center"
        style={{
          opacity: isLeaving ? 0 : 1,
          transform: isLeaving ? "translateY(-6px) scale(0.985)" : "translateY(0) scale(1)",
          transition: `opacity ${CONTENT_FADE_MS}ms ease-out, transform ${CONTENT_FADE_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`,
          willChange: "opacity, transform",
        }}
      >
        {/* Brand symbol */}
        <div className="mg-splash-emblem relative mb-4 flex h-[108px] w-[108px] items-center justify-center">
          <span className="mg-splash-orbit mg-splash-orbit-outer" aria-hidden />
          <span className="mg-splash-orbit mg-splash-orbit-inner" aria-hidden />
          <span className="mg-splash-orbit-dot" aria-hidden />
          <div className="mg-splash-logo-tile relative z-10 flex h-[78px] w-[78px] items-center justify-center rounded-[25px] border bg-nm-panel">
            <img
              src="/logo.png"
              alt="MARGYN Logo"
              className="h-[58px] w-[58px] object-contain"
              draggable={false}
            />
          </div>
        </div>

        {/* Wordmark uses the same seamless LTR shine as the home screen. */}
        <div className="flex flex-col items-center">
          <h1 className="mg-wordmark-shimmer text-[30px] font-bold leading-none tracking-[0.42em] pl-[0.42em]">
            MARGYN
          </h1>
          <p className="mt-2.5 text-[9px] font-semibold uppercase tracking-[0.48em] pl-[0.48em] text-nm-accent">
            Read · Ask · Learn
          </p>
          <p className="mt-2 text-[10px] tracking-[0.08em] text-nm-faint">
            A second mind for the page
          </p>
        </div>

        {/* Compact, high-contrast progress module */}
        <div className="mg-splash-progress mt-7 w-[min(300px,calc(100vw-48px))] rounded-2xl border px-4 py-3.5">
          <div className="mb-2.5 flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <span className={`mg-splash-status-dot ${progress >= 100 ? "is-ready" : ""}`} aria-hidden />
              <span className={`truncate text-[10px] font-medium tracking-wide ${progress >= 100 ? "text-emerald-500" : "text-nm-muted"}`}>
                {progress >= 100
                  ? "SYSTEM READY"
                  : isFinalizing
                    ? "Finalizing workspace..."
                    : LOADING_PHRASES[phraseIndex]}
              </span>
            </div>
            <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-nm-text">
              {progress.toString().padStart(2, "0")}
              <span className="ml-0.5 text-[9px] font-medium text-nm-dim">%</span>
            </span>
          </div>

          <div
            className="mg-splash-progress-track relative h-[4px] w-full overflow-hidden rounded-full"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
          >
            <div
              className="mg-splash-progress-fill absolute inset-y-0 left-0 rounded-full"
              style={{ width: `${progress}%` }}
            />
            {progress < 100 && <span className="mg-splash-progress-sheen" aria-hidden />}
          </div>

          <div className="mt-2.5 flex items-center justify-between text-[8px] font-medium uppercase tracking-[0.19em] text-nm-faint">
            <span>Workspace initialization</span>
            <span>Local · Secure</span>
          </div>
        </div>

        {/* Small, restrained stage markers add feedback without visual clutter. */}
        <div className="mg-splash-stages mt-4 flex items-center gap-1.5" aria-hidden>
          {Array.from({ length: 6 }, (_, index) => {
            const active = progress >= (index + 1) * (100 / 6);
            return <span key={index} className={active ? "is-active" : ""} />;
          })}
        </div>
      </div>

      <div
        className="absolute bottom-6 text-center text-[8px] font-medium tracking-[0.22em] text-nm-accent"
        style={{
          opacity: isLeaving ? 0 : 1,
          transition: `opacity ${CONTENT_FADE_MS}ms ease-out`,
        }}
      >
        MARGYN <span className="mx-1.5 opacity-50">·</span> READ · ASK · LEARN
      </div>
    </div>
  );
}
