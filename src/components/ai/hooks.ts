"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AiErrorInfo } from "@/ai/types";
import { AiClientError } from "@/ai/client";

/** State that accepts very frequent writes (streaming) but re-renders at most every `ms`. */
export function useThrottledText(ms = 90): [string, (t: string) => void, () => void] {
  const [text, setText] = useState("");
  const latest = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const push = useCallback((t: string) => {
    latest.current = t;
    if (!timer.current) timer.current = setTimeout(() => { timer.current = null; setText(latest.current); }, ms);
  }, [ms]);
  const reset = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    latest.current = ""; setText("");
  }, []);
  const flush = useCallback(() => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } setText(latest.current); }, []);
  void flush;
  return [text, push, reset];
}

export const toInfo = (e: unknown): AiErrorInfo =>
  e instanceof AiClientError ? e.info : e instanceof DOMException && e.name === "AbortError" ? { code: "cancelled", message: "Cancelled." } : { code: "unknown", message: e instanceof Error ? e.message : "Unexpected error." };

/**
 * One cancellable async job at a time.
 * IMPORTANT: does NOT abort on unmount — navigating away, switching tabs/routes,
 * or closing the AI panel must not kill an in-flight lesson/quiz/follow-up.
 * Only the explicit Stop control may abort.
 */
export function useRunner() {
  const ctl = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<AiErrorInfo | null>(null);
  useEffect(() => {
    mounted.current = true;
    // Intentionally do NOT abort on unmount — background generation must finish & persist.
    return () => { mounted.current = false; };
  }, []);
  const safeSetBusy = useCallback((v: boolean) => { if (mounted.current) setBusy(v); }, []);
  const safeSetStatus = useCallback((s: string) => { if (mounted.current) setStatus(s); }, []);
  const safeSetError = useCallback((e: AiErrorInfo | null) => { if (mounted.current) setError(e); }, []);
  const run = useCallback(async <T,>(job: (signal: AbortSignal, setStatus: (s: string) => void) => Promise<T>): Promise<T | undefined> => {
    if (ctl.current) return undefined;
    const c = new AbortController();
    ctl.current = c;
    safeSetBusy(true); safeSetError(null); safeSetStatus("Starting…");
    try {
      return await job(c.signal, (s) => safeSetStatus(s));
    } catch (e) {
      const info = toInfo(e);
      if (info.code !== "cancelled") safeSetError(info);
      return undefined;
    } finally {
      ctl.current = null;
      safeSetBusy(false);
      safeSetStatus("");
    }
  }, [safeSetBusy, safeSetStatus, safeSetError]);
  const cancel = useCallback(() => ctl.current?.abort(), []);
  return { run, cancel, busy, status, error, setError: safeSetError };
}

export function download(name: string, text: string, mime = "text/markdown") {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url; a.download = name.replace(/[\\/:*?"<>|]+/g, "_");
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
