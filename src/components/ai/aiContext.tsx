"use client";
import React, { createContext, useContext } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PdfDocLease } from "@/ai/pdfRegistry";
import type { AiKind, AiSettings, AiSettingsPatch, ProviderMeta, SourcePage } from "@/ai/types";
import type { PromptTemplate } from "@/ai/templates";
import type { RunCtx } from "@/ai/services";
import type { PersistCategory, Scope } from "@/ai/persistence";

export type Tab = "lesson" | "quiz" | "library" | "providers" | "external" | "settings";

export interface SourceSelection {
  mode: "current" | "range" | "text";
  spec: string;
  text: string;
  /** Absolute page numbers or offsets relative to the active Reader page. */
  rangeMode?: "absolute" | "relative";
  relativeStartOffset?: number;
  relativeEndOffset?: number;
}

export interface AiCtxValue {
  settings: AiSettings;
  updateSettings: (p: AiSettingsPatch) => Promise<boolean>;
  providers: ProviderMeta[];
  secureStorage: boolean;
  refreshProviders: () => Promise<void>;
  templates: Record<AiKind, PromptTemplate[]>;
  reloadTemplates: () => Promise<void>;
  openTemplates: (kind: AiKind) => void;
  filePath: string | null;
  fileName: string;
  totalPages: number;
  currentPage: number;
  isPdf: boolean;
  getDoc: () => PDFDocumentProxy | undefined;
  acquireDoc: () => Promise<PdfDocLease>;
  source: SourceSelection;
  setSource: (p: Partial<SourceSelection>) => void;
  /** resolve selected page numbers (or null + error) */
  resolvePages: () => { pages: number[]; error?: string };
  makeRunCtx: (signal: AbortSignal, extra?: Partial<RunCtx>) => RunCtx;
  goTab: (t: Tab) => void;
  openResult: (id: string, kind: AiKind) => void;
  notify: (msg: string, tone?: "ok" | "bad") => void;
  /** ids of results opened from the library (kind-specific workspaces watch this) */
  pendingOpen: { id: string; kind: AiKind } | null;
  clearPendingOpen: () => void;
  /** current page was changed by the user while the panel is open */
  lastDiag: string | null;
  /** database scope for NEW items of a category, per the user's persistence settings */
  scopeFor: (c: PersistCategory) => Scope;
  /** may items of this category ever be saved permanently? */
  canSave: (c: PersistCategory) => boolean;
}

const Ctx = createContext<AiCtxValue | null>(null);
export const AiProvider = Ctx.Provider;
export function useAi(): AiCtxValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAi outside AiProvider");
  return v;
}
export type { SourcePage };
