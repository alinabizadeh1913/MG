"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Send, Square, Sparkles } from "lucide-react";
import * as store from "@/db/ai";
import { askFollowUp, loadResultPageImages } from "@/ai/services";
import { QUICK_ACTIONS } from "@/ai/promptBuilder";
import type { AiErrorInfo } from "@/ai/types";
import { useAi } from "./aiContext";
import { MargynMark, Reveal } from "./reveal";
import { ErrorBanner } from "./ErrorBanner";
import { useRunner, useThrottledText } from "./hooks";
import { beginGenJob, finishGenJob } from "@/ai/generationJobs";
import { Btn, Chip, cx } from "./ui";

const rtlRx = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const directionOf = (value: string): "rtl" | "ltr" => (rtlRx.test(value) ? "rtl" : "ltr");

interface Props {
  result: store.AiResultRow;
  baseAssistantText: string;
  quick: { key: keyof typeof QUICK_ACTIONS; label: string }[];
  placeholder: string;
  /** When set (quiz/lesson direction toggle), override auto script detection for the AI answer stream. */
  forceDir?: "rtl" | "ltr" | null;
  onBusy?: (b: boolean) => void;
  /** Fired after a follow-up answer is stored — parent stacks it as an independent card. */
  onTurnComplete?: (turn: { question: string; answer: string }) => void;
}

export function FollowUpChat({ result, baseAssistantText, quick, placeholder, forceDir = null, onBusy, onTurnComplete }: Props) {
  const ai = useAi();
  const [conv, setConv] = useState<store.ConversationRow | null>(null);
  const [msgs, setMsgs] = useState<store.MessageRow[]>([]);
  const [input, setInput] = useState("");
  const [stream, push, resetStream] = useThrottledText();
  const [fresh, setFresh] = useState<{ id: unknown; from: number } | null>(null);
  const shownRef = useRef(0);
  const trackShown = useCallback((n: number) => { shownRef.current = n; }, []);
  const [meter, setMeter] = useState<{ used: number; max: number; compacted: boolean; warning?: string } | null>(null);
  const [pendingQ, setPendingQ] = useState<string | null>(null);
  const { run, cancel, busy, status, error, setError } = useRunner();
  const endRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);

  useEffect(() => { onBusy?.(busy); }, [busy, onBusy]);
  useEffect(() => {
    let live = true;
    setConv(null); setMsgs([]); setMeter(null);
    (async () => {
      const c = await store.getOrCreateConversation(result.id, result.filePath);
      const m = await store.getRecentMessages(c.id, 60);
      if (live) { setConv(c); setMsgs(m); }
    })().catch(() => {});
    return () => { live = false; };
  }, [result.id, result.filePath]);
  // Scroll to the latest chat turn only while a follow-up is in flight.
  // Do NOT scroll on initial message restore — that would yank the AI panel
  // to the bottom when the user lands on a page that already has a lesson/quiz.
  useEffect(() => {
    if (!busy && !stream) return;
    endRef.current?.scrollIntoView({ block: "end" });
  }, [msgs.length, stream, busy]);

  const send = useCallback(async (q: string, quickAction?: keyof typeof QUICK_ACTIONS) => {
    const question = (quickAction ? QUICK_ACTIONS[quickAction] : q).trim();
    if (!conv || !question) return;
    setInput(""); if (editorRef.current) editorRef.current.innerText = ""; setPendingQ(quickAction ? quick.find((x) => x.key === quickAction)?.label ?? question : question); resetStream(); setFresh(null); shownRef.current = 0;
    const jobId = beginGenJob({
      kind: "followup",
      label: `Follow-up · ${(question || "").slice(0, 48)}`,
      resultId: result.id,
      conversationId: conv.id,
      filePath: result.filePath,
    });
    const out = await run(async (signal, setStatus) => {
      const rc = ai.makeRunCtx(signal, { onText: push, onStatus: setStatus });
      const sourceImages = await loadResultPageImages(result, rc);
      return askFollowUp({ conversation: conv, result, baseAssistantText, question, quickAction, sourceImages, ctx: rc });
    });
    setPendingQ(null); resetStream();
    if (out) {
      finishGenJob(jobId, { status: "done", resultId: result.id, conversationId: conv.id });
      setMeter({ used: out.estimatedTokens, max: out.contextTokens, compacted: out.compacted, warning: out.warning });
      const recent = await store.getRecentMessages(conv.id, 60);
      setFresh({ id: recent[recent.length - 1]?.id, from: shownRef.current });
      setMsgs(recent);
      setConv(await store.getOrCreateConversation(result.id, result.filePath));
      onTurnComplete?.({ question, answer: out.answer });
    } else {
      finishGenJob(jobId, { status: "cancelled" });
    }
  }, [conv, result, baseAssistantText, ai, push, resetStream, run, quick, onTurnComplete]);

  const pct = meter && meter.max ? Math.min(100, Math.round((meter.used / meter.max) * 100)) : 0;
  return (
    <div className="mt-4 border-t border-[var(--mg-border)] pt-3">
      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-[var(--mg-muted)]"><Sparkles size={12} />Ask follow-up questions</div>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {quick.map((a) => <Btn key={a.key} size="sm" variant="soft" disabled={busy || !conv} onClick={() => void send("", a.key)}>{a.label}</Btn>)}
      </div>
      {/* Historical turns are rendered by the parent as independent collapsible cards. */}
      <div className="space-y-3">
        {busy && pendingQ && <div dir={forceDir ?? directionOf(pendingQ)} className="ms-6 rounded-xl bg-[rgb(var(--nm-accent)/0.12)] px-3 py-2 text-[13px] text-[var(--mg-text)]">{pendingQ}</div>}
        {busy && <div className="rounded-xl bg-[var(--mg-surface-2)] px-3 py-2">{stream ? <div dir={forceDir ?? directionOf(stream)}><Reveal text={stream} live forceDir={forceDir} onProgress={trackShown} /></div> : <MargynMark state="preparing" size={26} label={status} />}</div>}
        <div ref={endRef} />
      </div>
      {error && <div className="mt-2"><ErrorBanner error={error as AiErrorInfo} handlers={{ retry: () => void send(pendingQ ?? ""), openProviders: () => ai.goTab("providers"), diagnose: () => ai.goTab("providers"), switchProvider: () => ai.goTab("providers"), changeModel: () => ai.goTab("providers"), useText: () => void ai.updateSettings({ sendPageImages: false }) }} onDismiss={() => setError(null)} /></div>}
      {meter && (
        <div className="mt-2 text-[11px] text-[rgb(var(--nm-dim))]" title="Estimated from text length; the provider's real count may differ.">
          Context ≈ {pct}% of the model&apos;s window{meter.compacted ? " · earlier messages were summarised to keep going" : ""}
          <div className="mt-1 h-1 overflow-hidden rounded bg-[var(--mg-surface-2)]"><div className={cx("h-full", pct > 80 ? "bg-amber-400" : "bg-[var(--mg-accent)]")} style={{ width: `${pct}%` }} /></div>
          {meter.warning && <div className="mt-1 text-amber-400">{meter.warning}</div>}
        </div>
      )}
      <div
        className={cx(
          "mt-2 overflow-hidden rounded-2xl border border-[rgb(var(--nm-accent)/0.28)] bg-[var(--mg-bg)] shadow-[inset_0_1px_0_rgba(255,255,255,.04)]",
          !conv && "opacity-60",
        )}
      >
        <div
          ref={editorRef}
          role="textbox"
          aria-multiline="true"
          aria-label={placeholder}
          aria-disabled={!conv}
          contentEditable={!!conv}
          suppressContentEditableWarning
          data-placeholder={placeholder}
          dir={directionOf(input)}
          className={cx(
            "relative h-[160px] overflow-y-auto px-3 py-3 text-[13px] leading-relaxed text-[var(--mg-text)] outline-none [unicode-bidi:plaintext]",
            "before:pointer-events-none before:absolute before:inset-x-3 before:top-3 before:text-[rgb(var(--nm-faint))] before:content-[attr(data-placeholder)]",
            directionOf(input) === "rtl" ? "before:right-3 before:left-auto text-right" : "before:left-3 before:right-auto text-left",
            (input.trim() ? "before:hidden" : ""),
            !conv && "pointer-events-none",
          )}
          onInput={(e) => setInput(e.currentTarget.innerText)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (busy) return;
              const text = editorRef.current?.innerText ?? input;
              void send(text);
            }
          }}
        ></div>
        <div className="flex items-center justify-end gap-2 border-t border-[rgb(var(--nm-accent)/0.14)] bg-[var(--mg-surface)]/80 px-2.5 py-2">
          <span className="me-auto text-[10.5px] text-[var(--mg-muted)]">Ctrl+Enter to send · Enter for new line</span>
          {busy ? (
            <Btn variant="soft" className="pointer-events-auto shrink-0" onClick={cancel} aria-label="Stop">
              <Square size={14} />
            </Btn>
          ) : (
            <Btn
              variant="primary"
              className="pointer-events-auto shrink-0"
              onClick={() => void send(input)}
              disabled={!input.trim() || !conv}
              aria-label="Send"
            >
              <Send size={14} />
            </Btn>
          )}
        </div>
      </div>
    </div>
  );
}
