"use client";
import React, { useMemo } from "react";
import { FileText, Image as ImageIcon, Settings2 } from "lucide-react";
import { candidateChain } from "@/ai/client";
import { pageRangeLabel } from "@/ai/promptBuilder";
import { useAi } from "./aiContext";
import { Chip, Field, Input, TextArea, cx } from "./ui";

export function SourcePicker() {
  const ai = useAi();
  const { source, setSource } = ai;
  const resolved = useMemo(() => ai.resolvePages(), [ai, source, ai.currentPage, ai.totalPages]);
  const canImages = useMemo(() => candidateChain(ai.settings, ai.providers, { needImages: true }).length > 0, [ai.settings, ai.providers]);
  const modes: { id: "current" | "range" | "text"; label: string; disabled?: boolean }[] = [
    { id: "current", label: `This page${ai.isPdf ? ` (${ai.currentPage})` : ""}`, disabled: !ai.isPdf },
    { id: "range", label: "Pages…", disabled: !ai.isPdf },
    { id: "text", label: "Pasted text" },
  ];
  return (
    <div className="rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--mg-muted)]">Source</span>
        {source.mode !== "text" && ai.isPdf && resolved.pages.length > 0 && <Chip tone="accent" title={ai.fileName}><FileText size={11} />p. {pageRangeLabel(resolved.pages)} · {resolved.pages.length} {resolved.pages.length === 1 ? "page" : "pages"}</Chip>}
      </div>
      <div role="tablist" aria-label="Source" className="mb-2 flex gap-1 rounded-lg bg-[var(--mg-bg)] p-0.5">
        {modes.map((m) => (
          <button key={m.id} role="tab" aria-selected={source.mode === m.id} disabled={m.disabled} onClick={() => setSource({ mode: m.id })}
            className={cx("flex-1 rounded-md border px-2 py-1.5 text-[12px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--mg-accent)] disabled:opacity-35", source.mode === m.id ? "border-[var(--mg-accent)] bg-[rgb(var(--nm-accent)/0.16)] text-[var(--mg-accent)]" : "border-transparent text-[var(--mg-muted)] hover:border-[var(--mg-border)] hover:bg-[var(--mg-surface-2)] hover:text-[var(--mg-text)]")}>
            {m.label}
          </button>
        ))}
      </div>
      {source.mode === "range" && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-[var(--mg-bg)] p-1" role="tablist" aria-label="Page range mode">
            <button type="button" role="tab" aria-selected={(source.rangeMode || "absolute") === "absolute"} onClick={() => setSource({ rangeMode: "absolute" })}
              className={cx("rounded-md px-2.5 py-2 text-[11px] font-semibold transition-colors", (source.rangeMode || "absolute") === "absolute" ? "bg-[var(--mg-surface)] text-[var(--mg-accent)] shadow-sm" : "text-[var(--mg-muted)] hover:text-[var(--mg-text)]")}>Page numbers</button>
            <button type="button" role="tab" aria-selected={source.rangeMode === "relative"} onClick={() => setSource({ rangeMode: "relative", relativeStartOffset: source.relativeStartOffset ?? 0, relativeEndOffset: source.relativeEndOffset ?? 0 })}
              className={cx("rounded-md px-2.5 py-2 text-[11px] font-semibold transition-colors", source.rangeMode === "relative" ? "bg-[var(--mg-surface)] text-[var(--mg-accent)] shadow-sm" : "text-[var(--mg-muted)] hover:text-[var(--mg-text)]")}>Relative to this page</button>
          </div>
          {(source.rangeMode || "absolute") === "absolute" ? (
            <Field label="PDF pages" hint={ai.totalPages > 0 ? `Page numbers 1–${ai.totalPages}. Examples: 4, 3-6, 1,4,7-9, or all.` : "The page count is being restored; the selection will be validated against the PDF when you start."}>
              <Input value={source.spec} onChange={(e) => setSource({ spec: e.target.value })} placeholder="e.g. 4-8, 12" inputMode="numeric" />
            </Field>
          ) : (
            <div className="rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)] p-3">
              <div className="mb-1.5 text-[11px] font-semibold text-[var(--mg-text)]">Select pages around the current page</div>
              <div className="mb-3 text-[10.5px] leading-relaxed text-[var(--mg-muted)]">You are on page <strong className="text-[var(--mg-text)]">{ai.currentPage}</strong>. Use 0 for this page, negative offsets for earlier pages, and positive offsets for later pages. You never need to enter the PDF page number.</div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Start offset" hint="Example: −2">
                  <Input type="number" step="1" min="-400" max="400" value={source.relativeStartOffset ?? 0} onChange={(e) => setSource({ relativeStartOffset: e.target.value === "" ? 0 : Math.max(-400, Math.min(400, Math.trunc(Number(e.target.value) || 0))) })} />
                </Field>
                <Field label="End offset" hint="Example: +3">
                  <Input type="number" step="1" min="-400" max="400" value={source.relativeEndOffset ?? 0} onChange={(e) => setSource({ relativeEndOffset: e.target.value === "" ? 0 : Math.max(-400, Math.min(400, Math.trunc(Number(e.target.value) || 0))) })} />
                </Field>
              </div>
              {resolved.pages.length > 0 && !resolved.error && <div className="mt-2 flex items-center justify-between rounded-lg border border-[var(--mg-accent)]/20 bg-[rgb(var(--nm-accent)/.08)] px-2.5 py-2"><span className="text-[10px] font-medium text-[var(--mg-muted)]">Resolved PDF pages</span><strong className="text-[11px] tabular-nums text-[var(--mg-accent)]">{pageRangeLabel(resolved.pages)}</strong></div>}
            </div>
          )}
        </div>
      )}
      {source.mode === "text" && (
        <Field label="Text to study" hint="Use this for any text, including when no PDF is open.">
          <TextArea rows={5} value={source.text} onChange={(e) => setSource({ text: e.target.value })} placeholder="Paste text here…" />
        </Field>
      )}
      {resolved.error && source.mode !== "text" && <div className="mt-1.5 text-[12px] text-red-400">{resolved.error}</div>}
      {source.mode !== "text" && ai.isPdf && (
        <div className="mt-2 flex items-start gap-2 rounded-lg border border-[var(--mg-border)] bg-[var(--mg-bg)] px-2.5 py-2">
          <ImageIcon size={13} className="mt-0.5 shrink-0 text-[var(--mg-accent)]" />
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-medium text-[var(--mg-text)]">
              PDF page images: <span className={ai.settings.sendPageImages ? "text-[var(--mg-accent)]" : "text-[var(--mg-muted)]"}>{ai.settings.sendPageImages ? "ON · global" : "OFF · global"}</span>
            </div>
            <div className="mt-0.5 text-[10.5px] leading-relaxed text-[var(--mg-muted)]">
              {ai.settings.sendPageImages
                ? canImages ? "Selected page images will accompany text in lessons, quizzes and PDF-reference chats (up to 6 pages)." : "No connected vision-capable model is available right now; selectable page text will still be sent, but scanned/image-only pages cannot be read."
                : "Only extracted text is sent. Turn on page images in AI Settings to include diagrams, tables and formulas."}
            </div>
          </div>
          <button type="button" onClick={() => ai.goTab("settings")} className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[10px] font-semibold text-[var(--mg-accent)] hover:bg-[var(--mg-surface-2)]">
            <Settings2 size={11} />Settings
          </button>
        </div>
      )}
    </div>
  );
}
