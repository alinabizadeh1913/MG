"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Sparkles } from "lucide-react";
import TextToSpeechControl from "@/components/reader/TextToSpeechControl";
import { useShortcut } from "@/providers/ShortcutProvider";

/** The whole AI UI is code-split: nothing from it is loaded until the user first opens the panel. */
const AiPanel = dynamic(() => import("./AiPanel"), { ssr: false, loading: () => <div className="w-[560px] shrink-0 border-s border-[var(--mg-border)]" aria-busy /> });

const OPEN_KEY = "margyn_ai_open";
type AiStatusNotice = { id: number; message: string; tone: "ok" | "bad" };
/** Remembered AI Assistant tab across route changes and panel remounts. */
export const AI_TAB_KEY = "margyn_ai_tab";

function readCurrentAiTab(): string {
  try { return localStorage.getItem(AI_TAB_KEY) || "lesson"; } catch { return "lesson"; }
}

/** Compact AI mark used as the panel launcher (and reusable for sidebar rails). */
export function AiMark({ size = 18, className = "" }: { size?: number; className?: string }) {
  return (
    <Sparkles
      size={size}
      strokeWidth={2.1}
      className={`inline-block shrink-0 ${className}`}
      aria-hidden="true"
    />
  );
}

export function AiPanelHost(props: { filePath: string | null; projectPath?: string | null; fileName: string; totalPages: number; currentPage: number; isPdf: boolean; onNavigateToResultLocation: (filePath: string | null, page: number) => Promise<boolean>; onDemand?: boolean }) {
  // onDemand (Chat view): no floating launcher and no remembered open state,
  // so the panel only appears when explicitly asked for, as an overlay.
  const { onDemand = false, ...panelProps } = props;
  const [requestedTab, setRequestedTab] = useState<{ tab: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [pendingAiStatus, setPendingAiStatus] = useState<AiStatusNotice | null>(null);
  const aiStatusSequence = useRef(0);
  const pendingBridgeAction = useRef<string | null>(null);
  useEffect(() => { if (onDemand) return; try { if (localStorage.getItem(OPEN_KEY) === "1") { setMounted(true); setOpen(true); } } catch {} }, [onDemand]);
  const toggle = useCallback((v?: boolean) => {
    setOpen((o) => { const n = v ?? !o; if (!onDemand) { try { localStorage.setItem(OPEN_KEY, n ? "1" : "0"); } catch {} } if (n) setMounted(true); return n; });
  }, [onDemand]);

  // Player export/import status is delivered to the shared AI Assistant footer.
  // Keep the notice in Host state until the lazy panel has mounted; this works
  // even when the user has never opened AI Assistant in the current session.
  useEffect(() => {
    if (onDemand) return;
    const onAiStatus = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string; tone?: "ok" | "bad" }>).detail;
      if (!detail || typeof detail.message !== "string" || !detail.message.trim()) return;
      const tone = detail.tone === "bad" ? "bad" : "ok";
      setPendingAiStatus({ id: ++aiStatusSequence.current, message: detail.message, tone });
      toggle(true);
    };
    window.addEventListener("margyn-ai-notify", onAiStatus as EventListener);
    return () => window.removeEventListener("margyn-ai-notify", onAiStatus as EventListener);
  }, [onDemand, toggle]);

  const consumeAiStatus = useCallback((id: number) => {
    setPendingAiStatus((current) => current?.id === id ? null : current);
  }, []);
  const runBridgeAction = useCallback((action: string, tab: string) => {
    toggle(true);
    // Stay on External AI when the user is already there. Export/import still runs;
    // status toasts appear on the shared AI panel footer (visible on every tab).
    if (readCurrentAiTab() !== "external") {
      setRequestedTab({ tab });
    }
    // A mounted controller acknowledges with preventDefault(). Otherwise keep
    // the latest action until it announces that it is ready (no timing guess).
    const request = new CustomEvent("margyn-ai-bridge-action", { detail: action, cancelable: true });
    window.dispatchEvent(request);
    pendingBridgeAction.current = request.defaultPrevented ? null : action;
  }, [toggle]);

  // These actions use the same persisted, user-editable bindings shown in the
  // global Keyboard Shortcuts section. Buttons below dispatch the same action.
  useShortcut("exportLesson", () => runBridgeAction("export-lesson", "lesson"));
  useShortcut("exportQuiz", () => runBridgeAction("export-quiz", "quiz"));
  useShortcut("importLesson", () => runBridgeAction("import-lesson", "lesson"));
  useShortcut("importQuiz", () => runBridgeAction("import-quiz", "quiz"));

  useEffect(() => {
    const onBridgeReady = () => {
      const action = pendingBridgeAction.current;
      if (!action) return;
      pendingBridgeAction.current = null;
      window.dispatchEvent(new CustomEvent("margyn-ai-bridge-action", { detail: action }));
    };
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === "KeyA") { e.preventDefault(); toggle(); } };
    const onEvt = (e: Event) => {
      const d = (e as CustomEvent).detail as { open?: boolean; tab?: string } | undefined;
      if (d && typeof d.open === "boolean") toggle(d.open);
      else toggle(true);
      if (d?.tab) {
        if (readCurrentAiTab() === "external" && (d.tab === "lesson" || d.tab === "quiz")) return;
        setRequestedTab({ tab: d.tab });
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("margyn-toggle-ai", onEvt as EventListener);
    window.addEventListener("margyn-ai-bridge-ready", onBridgeReady);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("margyn-toggle-ai", onEvt as EventListener);
      window.removeEventListener("margyn-ai-bridge-ready", onBridgeReady);
    };
  }, [toggle, mounted]);
  return (
    <>
      {/* TTS is a reader-only floating control; hide it on Chat (onDemand overlay). */}
      {!onDemand && <TextToSpeechControl filePath={panelProps.filePath} projectPath={panelProps.projectPath} fileName={panelProps.fileName} currentPage={panelProps.currentPage} isPdf={panelProps.isPdf} />}
      {!open && !onDemand && (
        <button type="button" onClick={() => toggle(true)} aria-label="Open AI study assistant (Ctrl+Shift+A)" title="AI study assistant (Ctrl+Shift+A)"
          className="absolute bottom-4 end-4 z-[80] flex h-12 w-12 items-center justify-center rounded-full bg-nm-accent text-white shadow-[0_10px_28px_rgba(0,0,0,.28)] outline-none transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-white ring-2 ring-white/30">
          <AiMark size={22} />
        </button>
      )}
      {mounted && (onDemand
        ? <div className={open ? "absolute inset-y-0 end-0 z-[90] flex w-full justify-end pointer-events-none [&>aside]:pointer-events-auto [&>aside]:!max-w-full [&>aside]:!bg-[var(--mg-bg)]" : "hidden"}><AiPanel open={open} onClose={() => toggle(false)} requestedTab={requestedTab} pendingAiStatus={pendingAiStatus} onAiStatusConsumed={consumeAiStatus} {...panelProps} /></div>
        : <AiPanel open={open} onClose={() => toggle(false)} requestedTab={requestedTab} pendingAiStatus={pendingAiStatus} onAiStatusConsumed={consumeAiStatus} {...panelProps} />)}
    </>
  );
}
