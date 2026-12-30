"use client";

import React, { useState } from "react";
import { FileDown, FilePlus, FolderOpen } from "lucide-react";

export interface EmptyWorkspaceProps {
  onOpenPdf: () => void;
  onNewPage: () => void;
  onDropPdf: (file: File) => void;
  /** Slightly different shell when nested inside the reader pane vs home. */
  variant?: "home" | "reader";
}

/**
 * Shared empty-state hero for Home and empty Reader.
 * Two-column layout: logo + orbital chrome on the left; copy + CTAs on the right.
 * Always LTR / start-aligned so the reading direction stays clear in both themes.
 */
export function EmptyWorkspace({
  onOpenPdf,
  onNewPage,
  onDropPdf,
  variant = "home",
}: EmptyWorkspaceProps) {
  const [isDragging, setIsDragging] = useState(false);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!isDragging) setIsDragging(true);
  };
  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDragging(false);
  };
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onDropPdf(file);
  };

  return (
    <div
      className={`mg-brand-locked mg-empty relative flex h-full w-full items-center justify-center overflow-hidden px-6 sm:px-10 transition-colors duration-300 ${
        variant === "reader" ? "bg-nm-deep" : "bg-transparent"
      } ${isDragging ? "bg-nm-accent/5" : ""}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      dir="ltr"
    >
      <div className="pointer-events-none absolute inset-0 mg-aurora" />
      <div className="pointer-events-none absolute inset-0 mg-dots opacity-30" />

      <div
        className={`relative z-10 flex w-full max-w-3xl flex-col items-center gap-10 sm:flex-row sm:items-center sm:justify-center sm:gap-14 transition-transform duration-500 ${
          isDragging ? "scale-[1.02]" : ""
        }`}
      >
        {/* ——— Left: logo mark with orbital rings ——— */}
        <div className="mg-empty-logo-wrap relative flex h-[220px] w-[220px] shrink-0 items-center justify-center">
          <span className="mg-empty-ring mg-empty-ring-outer" aria-hidden />
          <span className="mg-empty-ring mg-empty-ring-mid" aria-hidden />
          <span className="mg-empty-ring mg-empty-ring-inner" aria-hidden />
          <span className="mg-empty-spark mg-empty-spark-1" aria-hidden />
          <span className="mg-empty-spark mg-empty-spark-2" aria-hidden />
          <span className="mg-empty-spark mg-empty-spark-3" aria-hidden />

          <div
            className={`mg-empty-logo-tile relative z-10 flex h-[132px] w-[132px] items-center justify-center rounded-[32px] border bg-nm-panel p-2 shadow-nm-glow transition-all duration-500 ${
              isDragging
                ? "border-nm-accent scale-105"
                : "border-nm-edge-strong"
            }`}
          >
            {isDragging ? (
              <FileDown size={52} className="text-nm-accent animate-bounce" />
            ) : (
              <img
                src="/logo.png"
                alt="MARGYN"
                className="mg-empty-logo-img h-[108px] w-[108px] object-contain"
                draggable={false}
              />
            )}
          </div>
        </div>

        {/* ——— Right: wordmark, copy, CTAs (LTR, start-aligned — no optical indent) ——— */}
        <div className="flex min-w-0 flex-1 flex-col items-start text-left pointer-events-none sm:max-w-md">
          <h1 className="mg-wordmark-shimmer mb-2 text-[28px] font-bold tracking-[0.42em]">
            MARGYN
          </h1>
          <p className="mb-5 text-[10px] font-semibold uppercase tracking-[0.48em] text-nm-accent">
            Read · Ask · Learn
          </p>
          <h2
            className={`mb-2 text-2xl font-bold tracking-tight text-nm-text transition-all duration-500 sm:text-3xl ${
              isDragging ? "scale-[1.02] text-nm-accent origin-left" : ""
            }`}
          >
            {isDragging ? "Drop your PDF here" : "A second mind for the page."}
          </h2>
          <p className="mb-7 max-w-sm text-sm leading-relaxed text-nm-muted">
            {isDragging
              ? "Release to start your focus session."
              : "Open a PDF. Learn with AI. Stay on the page."}
          </p>

          <div
            className={`pointer-events-auto flex flex-wrap items-center justify-start gap-3 transition-opacity duration-300 ${
              isDragging ? "pointer-events-none opacity-40" : ""
            }`}
          >
            <button
              type="button"
              onClick={onNewPage}
              className="group inline-flex h-12 min-w-[148px] items-center justify-center gap-2 rounded-2xl border border-nm-accent/35 bg-nm-accent px-5 text-[13px] font-semibold text-white shadow-nm-glow transition-all duration-200 hover:brightness-110 active:scale-[0.98]"
            >
              <FilePlus size={16} className="opacity-95 transition-transform group-hover:-translate-y-0.5" />
              New Page
            </button>
            <button
              type="button"
              onClick={onOpenPdf}
              className="group inline-flex h-12 min-w-[148px] items-center justify-center gap-2 rounded-2xl border border-nm-edge bg-nm-panel px-5 text-[13px] font-semibold text-nm-text shadow-nm-raised transition-all duration-200 hover:border-nm-accent/40 hover:bg-nm-raise active:scale-[0.98]"
            >
              <FolderOpen size={16} className="text-nm-muted transition-colors group-hover:text-nm-accent" />
              Open PDF
            </button>
          </div>

          <p className="mt-5 text-[11px] tracking-wide text-nm-faint">
            {isDragging ? "PDF files only" : "Tip · Ctrl+O opens a file · drag works too"}
          </p>
        </div>
      </div>
    </div>
  );
}
