"use client";
import React from "react";
import { AlertTriangle, RefreshCw, Replace, Plug, Activity, FileText, Scissors } from "lucide-react";
import type { AiErrorInfo } from "@/ai/types";
import { describeError, type RecoveryAction } from "@/ai/errorsUi";
import { Btn } from "./ui";

export interface ErrorHandlers {
  retry?: () => void;
  openProviders?: () => void;
  diagnose?: () => void;
  switchProvider?: () => void;
  changeModel?: () => void;
  reducePages?: () => void;
  shorten?: () => void;
  useText?: () => void;
}

const LABEL: Record<RecoveryAction, { text: string; icon: React.ReactNode; key: keyof ErrorHandlers | null }> = {
  retry: { text: "Retry", icon: <RefreshCw size={12} />, key: "retry" },
  "open-providers": { text: "Open providers", icon: <Plug size={12} />, key: "openProviders" },
  diagnose: { text: "Check connection", icon: <Activity size={12} />, key: "diagnose" },
  "switch-provider": { text: "Use another provider", icon: <Replace size={12} />, key: "switchProvider" },
  "change-model": { text: "Change model", icon: <Replace size={12} />, key: "changeModel" },
  "reduce-pages": { text: "Select fewer pages", icon: <Scissors size={12} />, key: "reducePages" },
  shorten: { text: "Shorten request", icon: <Scissors size={12} />, key: "shorten" },
  "use-text": { text: "Use text only", icon: <FileText size={12} />, key: "useText" },
  wait: { text: "", icon: null, key: null },
};

export function ErrorBanner({ error, handlers, onDismiss }: { error: AiErrorInfo; handlers: ErrorHandlers; onDismiss?: () => void }) {
  const v = describeError(error);
  if (error.code === "cancelled") return null;
  const actions = v.actions.filter((a) => a !== "wait" && LABEL[a].key && handlers[LABEL[a].key!]);
  return (
    <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3">
      <div className="flex items-start gap-2">
        <AlertTriangle size={15} className="mt-0.5 shrink-0 text-red-400" />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-[var(--mg-text)]">{v.title}</div>
          <div className="mt-0.5 text-[12px] leading-relaxed text-[var(--mg-muted)]">{v.message}</div>
          {error.retryAfterMs ? <div className="mt-1 text-[11px] text-amber-400/90">Free access should reopen in about {error.retryAfterMs < 60000 ? `${Math.ceil(error.retryAfterMs / 1000)}s` : error.retryAfterMs < 3600000 ? `${Math.ceil(error.retryAfterMs / 60000)} min` : `${Math.ceil(error.retryAfterMs / 3600000)} h`} — or switch to another free model now.</div> : null}
          {(actions.length > 0 || onDismiss) && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {actions.map((a) => <Btn key={a} size="sm" variant="soft" onClick={() => handlers[LABEL[a].key!]!()}>{LABEL[a].icon}{LABEL[a].text}</Btn>)}
              {onDismiss && <Btn size="sm" onClick={onDismiss}>Dismiss</Btn>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
