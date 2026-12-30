"use client";

import React from "react";
import {
  Play,
  Square,
  FileText,
  Activity,
  Lock,
  CheckCircle2,
  Download,
  Upload,
  Save,
  Clock,
  FilePlus,
  RotateCcw,
} from "lucide-react";
import Typography from "@/typography";
import Toolbar from "../reader/Toolbar";
import TimerDisplay from "../reader/TimerDisplay";
import { OpenTab } from "../TabsBar";
import { useToolbarLayout } from "@/providers/ToolbarLayoutProvider";

interface AppHeaderProps {
  view: "home" | "reader" | "library" | "history" | "chat" | "settings";
  setView: (v: "home" | "reader" | "library" | "history" | "chat" | "settings") => void;
  handleClearCurrentPage: () => void;
  handleClearAllPages: () => void;
  hasText: boolean;
  onOpenNewDocument: () => void; // ✅ تغییر یافت
  handleOpenPdf: () => void;
  handleImportProject: () => void;
  setShowExportModal: (v: boolean) => void;
  activeProjectPath: string | null;
  isDirty: boolean;
  handleSaveProject: () => void;
  activeTab: OpenTab | undefined;
  activeSessionFilePath: string | null;
  activeFilePath: string;
  timerEndsAt: number | null;
  isActive: boolean;
  isSessionSyncing: boolean;
  isCurrentPdfCompleted: boolean;
  showResumeButton: boolean;
  handleTryEndSession: () => void;
  handleStartTimer: () => void;
  pdfData: Uint8Array | null;
  handleResetProgress: () => void;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  view,
  setView,
  handleClearCurrentPage,
  handleClearAllPages,
  hasText,
  onOpenNewDocument,
  handleOpenPdf,
  handleImportProject,
  setShowExportModal,
  activeProjectPath,
  isDirty,
  handleSaveProject,
  activeTab,
  activeSessionFilePath,
  activeFilePath,
  timerEndsAt,
  isActive,
  isSessionSyncing,
  isCurrentPdfCompleted,
  showResumeButton,
  handleTryEndSession,
  handleStartTimer,
  pdfData,
  handleResetProgress,
}) => {
  const isInfinite = !!activeTab?.isInfinite;
  const { placement: toolbarPlacement } = useToolbarLayout();
  // Empty Home / empty Reader place New Page + Open PDF in the center hero.
  // Header only keeps those actions once a document (tab) is open.
  const showPrimaryActionLabels = false;

  return (
    <header className="relative flex flex-wrap items-center min-h-14 px-4 py-1 bg-nm-deep border-b border-nm-edge shrink-0 z-[1000] gap-y-2 min-[1100px]:h-14 min-[1100px]:flex-nowrap min-[1100px]:py-0">
      {/* Left: document and file actions */}
      <div className="relative z-[1001] flex items-center gap-1.5 min-w-0 shrink-0">
        {view !== "reader" && view !== "home" && (
          <div className="flex items-center gap-2 shrink-0 mr-2">
            <span className="w-1.5 h-1.5 rounded-full bg-nm-accent" />
            <Typography variant="button" className="text-nm-text capitalize">
              {view}
            </Typography>
          </div>
        )}

        {(view === "reader" && activeTab) && (
          <>
            <button
              type="button"
              onClick={onOpenNewDocument}
              aria-label="New Page"
              data-tip="Add New Page"
              className={`mg-tip mg-tip-right ${showPrimaryActionLabels ? "mg-tip-label-visible" : "mg-tip-icon-only"} flex items-center gap-1.5 rounded-lg transition-colors duration-200 text-xs font-medium border border-transparent shrink-0 ${showPrimaryActionLabels ? "px-2.5 py-1.5 text-nm-accent hover:text-nm-text hover:bg-nm-accent/15" : "p-2 text-nm-accent hover:text-nm-text hover:bg-nm-accent/15"}`}
            >
              <FilePlus size={15} />
              {showPrimaryActionLabels && <span>New Page</span>}
            </button>
            <button
              type="button"
              onClick={handleOpenPdf}
              aria-label="Open PDF"
              data-tip="Open PDF"
              className={`mg-tip mg-tip-right ${showPrimaryActionLabels ? "mg-tip-label-visible" : "mg-tip-icon-only"} flex items-center gap-1.5 rounded-lg transition-colors duration-200 text-xs font-medium border border-transparent shrink-0 ${showPrimaryActionLabels ? "px-2.5 py-1.5 text-nm-muted hover:text-nm-text hover:bg-nm-raise" : "p-2 text-nm-muted hover:text-nm-text hover:bg-nm-raise"}`}
            >
              <FileText size={15} />
              {showPrimaryActionLabels && <span>Open PDF</span>}
            </button>
          </>
        )}

        {view === "reader" && pdfData && !isInfinite && (
          <>
            <button
              type="button"
              onClick={handleImportProject}
              aria-label="Import Project"
              data-tip="Import Project"
              className="mg-theme-border mg-tip mg-tip-right mg-tip-icon-only flex items-center justify-center p-2 rounded-lg text-nm-muted hover:text-nm-text hover:bg-nm-raise transition-colors duration-200 text-xs font-medium border border-nm-edge shrink-0"
            >
              <Download size={15} />
            </button>
            <button
              type="button"
              onClick={() => setShowExportModal(true)}
              aria-label="Export"
              data-tip="Export"
              className="mg-theme-border mg-tip mg-tip-right mg-tip-icon-only flex items-center justify-center p-2 rounded-lg text-nm-muted hover:text-nm-text hover:bg-nm-raise transition-colors duration-200 text-xs font-medium border border-nm-edge shrink-0"
            >
              <Upload size={15} />
            </button>
            {activeProjectPath && (
              <button
                type="button"
                onClick={handleSaveProject}
                aria-label="Save Project"
                data-tip="Save Project"
                className={`mg-tip mg-tip-down flex items-center justify-center p-2 rounded-lg transition-all duration-300 text-xs font-medium border shrink-0 ${isDirty ? "text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/15 shadow-nm-glow-ok" : "text-nm-dim border-transparent cursor-default"}`}
                disabled={!isDirty}
              >
                <Save size={15} />
              </button>
            )}
          </>
        )}
      </div>

      {/* Center: drawing toolbar. Absolute centering keeps it at the true header midpoint. */}
      {view === "reader" && pdfData && toolbarPlacement === "header" && (
        <div className="absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 flex items-center animate-in fade-in duration-200 max-w-[calc(100%-2rem)] min-[1100px]:max-w-[calc(100%-2rem)] max-[1099px]:!static max-[1099px]:!translate-x-0 max-[1099px]:!translate-y-0 max-[1099px]:order-3 max-[1099px]:w-full max-[1099px]:max-w-full max-[1099px]:justify-center max-[1099px]:overflow-x-auto max-[1099px]:pb-1">
          <Toolbar
            onClearCurrentPage={handleClearCurrentPage}
            onClearAllPages={handleClearAllPages}
            hasText={hasText}
          />
        </div>
      )}

      {/* Right: session state, timer and session actions */}
      <div className="relative z-20 ml-auto flex items-center gap-1.5 shrink-0">
        {view === "reader" && pdfData && (
          <>
            {activeTab?.isBlank || isInfinite ? (
              <div className="flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-nm-raise text-nm-dim border border-nm-edge cursor-not-allowed shrink-0">
                <Lock size={14} />
                <span className="hidden min-[1700px]:inline">
                  <Typography variant="button">No Session</Typography>
                </span>
              </div>
            ) : (
              <>
                {activeSessionFilePath ? (
                  activeSessionFilePath === activeFilePath ? (
                    timerEndsAt ? (
                      <TimerDisplay />
                    ) : (
                      isActive && !isSessionSyncing && (
                        <button
                          onClick={handleStartTimer}
                          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-nm-accent hover:bg-nm-accent/10 transition-all text-xs font-medium shrink-0"
                          title="Set focus timer"
                        >
                          <Clock size={15} />
                          <span className="hidden min-[1700px]:inline">Timer</span>
                        </button>
                      )
                    )
                  ) : (
                    <button
                      disabled
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-nm-dim border border-nm-edge cursor-not-allowed opacity-60 text-xs font-medium shrink-0"
                      title="Focus session is active in another file"
                    >
                      <Clock size={15} />
                      <span className="hidden min-[1700px]:inline">Timer</span>
                    </button>
                  )
                ) : null}

                {isSessionSyncing ? (
                  <div className="flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-nm-raise text-nm-dim border border-nm-edge cursor-wait shrink-0">
                    <div className="w-3.5 h-3.5 border-2 border-nm-dim border-t-transparent rounded-full animate-spin" />
                    <span className="hidden min-[1700px]:inline">
                      <Typography variant="button">Checking...</Typography>
                    </span>
                  </div>
                ) : isCurrentPdfCompleted ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-nm-raise text-nm-dim border border-nm-edge cursor-not-allowed">
                      <CheckCircle2 size={14} />
                      <span className="hidden min-[1700px]:inline">
                        <Typography variant="button">Completed</Typography>
                      </span>
                    </div>
                    <button
                      onClick={handleResetProgress}
                      className="flex items-center justify-center p-1.5 rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/30 hover:bg-rose-500/20 hover:text-rose-300 transition-all duration-300 shrink-0"
                      title="Reset Document Progress"
                    >
                      <RotateCcw size={14} />
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={handleTryEndSession}
                    className={`group relative flex items-center gap-1.5 px-4 py-1.5 rounded-full transition-colors duration-200 overflow-hidden shrink-0 ${isActive ? "bg-rose-500/10 text-rose-400 border border-rose-500/30 hover:bg-rose-500/15" : showResumeButton ? "bg-amber-500/10 text-amber-500 border border-amber-500/30 hover:bg-amber-500/15" : "bg-nm-accent text-white border border-white/10 shadow-nm-glow hover:brightness-110"}`}
                  >
                    {isActive ? (
                      <>
                        <Square size={13} fill="currentColor" className="relative z-10" />
                        <span className="hidden min-[1700px]:inline relative z-10">
                          <Typography variant="button">End Session</Typography>
                        </span>
                      </>
                    ) : showResumeButton ? (
                      <>
                        <Activity size={13} className="relative z-10" />
                        <span className="hidden min-[1700px]:inline relative z-10">
                          <Typography variant="button">Resume Session</Typography>
                        </span>
                      </>
                    ) : (
                      <>
                        <Play size={13} fill="currentColor" className="relative z-10" />
                        <span className="hidden min-[1700px]:inline relative z-10">
                          <Typography variant="button">Start Session</Typography>
                        </span>
                      </>
                    )}
                  </button>
                )}
              </>
            )}
          </>
        )}
      </div>
    </header>
  );
};
