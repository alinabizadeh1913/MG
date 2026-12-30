"use client";

import React, { useState, useEffect, useRef } from "react";
import appPackage from "../../package.json";
import {
  Shield,
  Trash2,
  Info,
  Keyboard,
  RotateCcw,
  AlertTriangle,
  Lock,
  FolderOpen,
  RefreshCw,
  Github,
  Linkedin,
  Mail,
  Instagram,
  ExternalLink,
  X,
  User,
  Code2,
  Cpu,
  Sparkles,
  Palette,
  Check,
  Sun,
  Moon,
  Snowflake,
  Save,
  Plug,
} from "lucide-react";
import Typography from "@/typography";
import ModalPortal from "./ModalPortal";
import BackupPanel from "./BackupPanel";
import StudyVisibilitySettings from "./StudyVisibilitySettings";
import { getSetting, setSetting, prepareDatabaseForReset, resumeDatabaseAfterResetFailure } from "@/db";
import { prepareAiDbForReset, resumeAiDbAfterResetFailure } from "@/db/aiDb";
import { loadProviders, setProviderEnabled } from "@/ai/client";
import type { ProviderMeta } from "@/ai/types";
import { useShortcuts, ShortcutAction } from "@/providers/ShortcutProvider";
import ShortcutInput from "./ShortcutInput";
import {
  THEMES,
  accentRgbForMode,
  THEME_DB_KEY,
  THEME_MODE_DB_KEY,
  DEFAULT_THEME,
  DEFAULT_THEME_MODE,
  ThemeId,
  ThemeMode,
  applyTheme,
  getStoredTheme,
  getStoredThemeMode,
  hasStoredTheme,
  hasStoredThemeMode,
  isThemeId,
  isThemeMode,
} from "@/lib/theme";

const REQUIRED_RESET_PHRASE = "DELETE ALL MY DATA";

export default function SettingsView() {
  const { shortcuts, updateShortcut, resetShortcuts } = useShortcuts();
  const [autoSave, setAutoSave] = useState(true);
  const [exportDir, setExportDir] = useState<string | null>(null);
  const [themeId, setThemeId] = useState<ThemeId>(DEFAULT_THEME);
  const [themeMode, setThemeMode] = useState<ThemeMode>(DEFAULT_THEME_MODE);

  const [errorAction, setErrorAction] = useState<ShortcutAction | null>(null);

  const [showResetModal, setShowResetModal] = useState(false);
  const [resetText, setResetText] = useState("");
  const [resetError, setResetError] = useState(false);
  const [resetFailure, setResetFailure] = useState<string | null>(null);
  const [isResetting, setIsResetting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const [showDevModal, setShowDevModal] = useState(false);
  const [providerList, setProviderList] = useState<ProviderMeta[]>([]);
  const [providerBusyId, setProviderBusyId] = useState<string | null>(null);

  const [devPhotoOk, setDevPhotoOk] = useState(true);

  useEffect(() => {
    let live = true;
    loadProviders()
      .then((r) => { if (live) setProviderList(r.providers || []); })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  const refreshProviderList = async () => {
    try {
      const r = await loadProviders();
      setProviderList(r.providers || []);
    } catch { /* ignore */ }
  };

  const toggleProviderEnabled = async (id: string, enabled: boolean) => {
    setProviderBusyId(id);
    try {
      await setProviderEnabled(id, enabled);
      await refreshProviderList();
    } catch {
      /* keep previous state */
    } finally {
      setProviderBusyId(null);
    }
  };

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showResetModal) setShowResetModal(false);
        if (showDevModal) setShowDevModal(false);
      }
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [showResetModal, showDevModal]);

  useEffect(() => {
    const loadSettings = async () => {

      const savedAutoSave = await getSetting("autoSave");
      if (savedAutoSave !== null) {
        setAutoSave(savedAutoSave === "true");
      } else {
        setAutoSave(true);
        await setSetting("autoSave", "true");
      }

      const savedDir = await getSetting("defaultExportDir");
      if (savedDir) setExportDir(savedDir);

      // Theme preferences are applied before first paint from localStorage.
      // The core database is a durable fallback for a cleared browser store.
      const [savedTheme, savedMode] = await Promise.all([
        getSetting(THEME_DB_KEY),
        getSetting(THEME_MODE_DB_KEY),
      ]);
      const nextTheme = !hasStoredTheme() && isThemeId(savedTheme) ? savedTheme : getStoredTheme();
      const nextMode = !hasStoredThemeMode() && isThemeMode(savedMode) ? savedMode : getStoredThemeMode();
      setThemeId(nextTheme);
      setThemeMode(nextMode);
      applyTheme(nextMode, nextTheme);
    };
    loadSettings();
  }, []);

  useEffect(() => {
    if (showResetModal) {
      const timer = setTimeout(() => {
        inputRef.current?.focus();
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [showResetModal]);

  const toggleAutoSave = async () => {
    const newValue = !autoSave;
    setAutoSave(newValue);
    await setSetting("autoSave", newValue.toString());
  };

  const handleSelectTheme = async (id: ThemeId) => {
    if (id === themeId) return;
    setThemeId(id);
    applyTheme(themeMode, id);
    await setSetting(THEME_DB_KEY, id);
  };

  const handleSelectThemeMode = async (mode: ThemeMode) => {
    if (mode === themeMode) return;
    setThemeMode(mode);
    applyTheme(mode, themeId);
    await setSetting(THEME_MODE_DB_KEY, mode);
  };

  const handleSelectExportDir = async () => {
    if (window.electronAPI) {
      const dir = await window.electronAPI.selectDirectory();
      if (dir) {
        setExportDir(dir);
        await setSetting("defaultExportDir", dir);
      }
    }
  };

  const handleReloadApp = () => {
    window.location.reload();
  };

  const handleOpenResetModal = () => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setShowResetModal(true);
    setResetText("");
    setResetError(false);
    setResetFailure(null);
  };

  const handleConfirmReset = async () => {
    if (resetText === REQUIRED_RESET_PHRASE) {
      if (!window.electronAPI?.resetManagedData) {
        setResetFailure("Full data reset is unavailable in this runtime. No data was intentionally deleted.");
        return;
      }
      setIsResetting(true);
      setResetFailure(null);
      let corePrepared = false;
      let aiPrepared = false;
      try {
        // Stop both SQLite engines before main-process file cleanup. This
        // prevents debounced saves from recreating files during the reset.
        await prepareDatabaseForReset();
        corePrepared = true;
        await prepareAiDbForReset();
        aiPrepared = true;

        const result = await window.electronAPI.resetManagedData();
        if (!result || result.ok !== true) {
          throw new Error(result?.error || "MARGYN could not complete the data reset.");
        }

        try { window.localStorage.clear(); } catch {}
        try { window.sessionStorage.clear(); } catch {}
        window.location.reload();
      } catch (error) {
        console.error("Failed to reset all MARGYN data:", error);
        if (aiPrepared) resumeAiDbAfterResetFailure();
        if (corePrepared) {
          try { await resumeDatabaseAfterResetFailure(); }
          catch (reopenError) { console.error("Could not reopen the preserved core database after reset failure:", reopenError); }
        }
        setResetFailure(error instanceof Error ? error.message : "MARGYN data reset failed. Existing data was preserved where possible.");
        setIsResetting(false);
      }
    } else {
      setResetError(true);
      setResetText("");
      inputRef.current?.focus();
    }
  };

  const shortcutLabels: Record<ShortcutAction, string> = {
    pen: "Select Pen Tool",
    eraser: "Select Eraser Tool",
    pan: "Select Pan Tool (Hand)",
    increaseSize: "Increase Tool Size",
    decreaseSize: "Decrease Tool Size",
    startSession: "Start Session",
    endSession: "End Session",
    openPdf: "Open PDF File",
    closePdf: "Close Current Tab",
    switchTab: "Switch Tab",
    nextTab: "Next Tab",
    prevTab: "Previous Tab",
    clearPage: "Clear Current Page Drawings",
    clearAll: "Clear All Pages Drawings",
    clearMargin: "Clear Margin (Current Page)",
    toggleMargin: "Toggle Margin Sidebar",
    saveProject: "Save Project",
    importProject: "Import Project",
    exportProject: "Export Project",
    exportLesson: "Export & Copy Lesson ZIP (AI Bridge)",
    exportQuiz: "Export & Copy Quiz ZIP (AI Bridge)",
    importLesson: "Import Lesson from Clipboard (AI Bridge)",
    importQuiz: "Import Quiz from Clipboard (AI Bridge)",
    exportPlayerAudio: "Export Player Audio Lesson ZIP",
    importPlayerAudio: "Import Player Audio from Clipboard",
    newBlank: "Create New Blank Document",
    note: "Open Page Notes",
  };

  return (
    <div className="flex flex-col h-full w-full p-10 overflow-y-auto relative">
      <div className="max-w-4xl w-full mx-auto pb-20">
        <header className="mb-10">
          <Typography
            variant="pageTitle"
            as="h1"
            className="text-nm-text mb-3"
          >
            Settings
          </Typography>
          <Typography variant="body" as="p" className="text-nm-muted">
            Manage your preferences and application data.
          </Typography>
        </header>

        <div className="space-y-6">
          <section className="mg-hover bg-nm-panel border border-nm-edge rounded-2xl p-6">
            <div className="flex items-center gap-3 mb-4">
              <Save size={20} className="text-nm-muted" />
              <Typography variant="cardTitle" as="h2" className="text-nm-text">
                Auto Save
              </Typography>
            </div>
            <div className="flex items-center justify-between py-3">
              <div className="min-w-0 pe-4">
                <Typography variant="label" as="span" className="text-nm-text block mb-1">
                  Save projects automatically
                </Typography>
                <Typography variant="caption" as="span" className="text-nm-dim block max-w-[420px]">
                  When on, every change to an open project is written to disk for you — no Save button or Ctrl+S needed.
                  When off, you must save manually. Lessons, quizzes and chats always save on their own either way.
                </Typography>
              </div>
              <button
                type="button"
                onClick={toggleAutoSave}
                aria-pressed={autoSave}
                className={`w-10 h-6 shrink-0 rounded-full relative transition-colors border ${
                  autoSave
                    ? "bg-emerald-500/20 border-emerald-500/30"
                    : "bg-nm-line border-nm-faint"
                }`}
              >
                <div
                  className={`absolute top-1 w-4 h-4 rounded-full transition-all ${
                    autoSave
                      ? "right-1 bg-emerald-500"
                      : "left-1 bg-nm-dim"
                  }`}
                />
              </button>
            </div>
          </section>

          <section className="mg-hover bg-nm-panel border border-nm-edge rounded-2xl p-6">
            <div className="flex items-center justify-between gap-3 mb-2">
              <div className="flex items-center gap-3">
                <Plug size={20} className="text-nm-muted" />
                <Typography variant="cardTitle" as="h2" className="text-nm-text">
                  AI Providers
                </Typography>
              </div>
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent("margyn-open-ai-providers"))}
                className="inline-flex items-center gap-1.5 rounded-xl border border-nm-accent/30 bg-nm-accent/10 px-3 py-1.5 text-xs font-semibold text-nm-accent hover:bg-nm-accent/20 transition-colors"
              >
                Open provider setup
                <ExternalLink size={13} />
              </button>
            </div>
            <Typography variant="caption" as="p" className="text-nm-dim mb-4 max-w-xl">
              Providers with an API key connected. Toggle to enable or disable them for MARGYN AI. Full setup (keys, models, tests) is in the AI study assistant Providers tab.
            </Typography>
            {providerList.filter((p) => p.status.configured).length === 0 ? (
              <div className="rounded-xl border border-dashed border-nm-edge bg-nm-deep/40 px-4 py-6 text-center">
                <p className="text-sm text-nm-muted">No providers connected yet.</p>
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent("margyn-open-ai-providers"))}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-nm-accent px-4 py-2 text-xs font-semibold text-white hover:brightness-110"
                >
                  <Plug size={14} />
                  Set up a provider
                </button>
              </div>
            ) : (
              <ul className="space-y-2">
                {providerList.filter((p) => p.status.configured).map((p) => {
                  const on = p.status.enabled === true;
                  const busy = providerBusyId === p.id;
                  return (
                    <li
                      key={p.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-nm-edge bg-nm-deep/50 px-3.5 py-3"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-nm-text">
                          {p.id === "custom" ? "Custom / OpenAI-compatible" : p.name}
                        </div>
                        <div className="mt-0.5 text-[11px] text-nm-dim">
                          {p.status.keyCount || 1} key{(p.status.keyCount || 1) === 1 ? "" : "s"} · {on ? "Active" : "Disabled"}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void toggleProviderEnabled(p.id, !on)}
                        aria-pressed={on}
                        className={`relative h-6 w-10 shrink-0 rounded-full border transition-colors ${
                          on ? "border-emerald-500/30 bg-emerald-500/20" : "border-nm-faint bg-nm-line"
                        } ${busy ? "opacity-50" : ""}`}
                      >
                        <span
                          className={`absolute top-1 h-4 w-4 rounded-full transition-all ${
                            on ? "right-1 bg-emerald-500" : "left-1 bg-nm-dim"
                          }`}
                        />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>


          <section className="mg-hover bg-nm-panel border border-nm-edge rounded-2xl p-6">
            <div className="flex items-center gap-3 mb-2">
              <Sun size={20} className="text-nm-muted" />
              <Typography variant="cardTitle" as="h2" className="text-nm-text">
                Appearance
              </Typography>
            </div>
            <Typography variant="caption" as="p" className="text-nm-dim mb-5">
              Choose the base interface first. Your accent colour is layered on top of either appearance.
            </Typography>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <button
                type="button"
                onClick={() => void handleSelectThemeMode("light")}
                aria-pressed={themeMode === "light"}
                className={`group text-left rounded-2xl border p-3 transition-all ${themeMode === "light" ? "border-nm-accent bg-nm-accent/10 shadow-nm-glow-sm" : "border-nm-edge bg-nm-deep hover:border-nm-accent/40"}`}
              >
                <div className="h-24 rounded-xl overflow-hidden border border-slate-200 bg-[#f6f8fb] p-2.5 flex gap-2 mb-3">
                  <div className="w-1/4 rounded-md bg-[#e9edf2] border border-[#dce2e9]" />
                  <div className="flex-1 flex flex-col gap-2">
                    <div className="h-3 w-2/5 rounded bg-[#dce2e9]" />
                    <div className="flex-1 rounded-md bg-[#fffefa] border border-[#e3e7ec] p-2 flex gap-2">
                      <span className="w-1/3 rounded bg-[#eff2f6]" />
                      <span className="flex-1 rounded bg-[#f7f8fa]" />
                    </div>
                    <div className="h-2 w-1/2 rounded" style={{ backgroundColor: `rgb(${accentRgbForMode(themeId, "light")})` }} />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-sm font-semibold text-nm-text"><Snowflake size={16} /> Snow Pearl</span>
                  {themeMode === "light" && <Check size={17} className="text-nm-accent" />}
                </div>
                <span className="block mt-1 text-xs text-nm-dim">Snow-white · soft pearl · never pure #FFF</span>
              </button>

              <button
                type="button"
                onClick={() => void handleSelectThemeMode("dark")}
                aria-pressed={themeMode === "dark"}
                className={`group text-left rounded-2xl border p-3 transition-all ${themeMode === "dark" ? "border-nm-accent bg-nm-accent/10 shadow-nm-glow-sm" : "border-nm-edge bg-nm-deep hover:border-nm-accent/40"}`}
              >
                <div className="h-24 rounded-xl overflow-hidden border border-white/10 bg-[#111018] p-2.5 flex gap-2 mb-3">
                  <div className="w-1/4 rounded-md bg-[#1b1923] border border-white/10" />
                  <div className="flex-1 flex flex-col gap-2">
                    <div className="h-3 w-2/5 rounded bg-[#393542]" />
                    <div className="flex-1 rounded-md bg-[#211f2a] border border-white/10 p-2 flex gap-2">
                      <span className="w-1/3 rounded bg-[#302d3a]" />
                      <span className="flex-1 rounded bg-[#292633]" />
                    </div>
                    <div className="h-2 w-1/2 rounded" style={{ backgroundColor: `rgb(${accentRgbForMode(themeId, "dark")})` }} />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-sm font-semibold text-nm-text"><Moon size={16} /> Dark</span>
                  {themeMode === "dark" && <Check size={17} className="text-nm-accent" />}
                </div>
                <span className="block mt-1 text-xs text-nm-dim">Obsidian surfaces · low-glare contrast</span>
              </button>
            </div>

            <div className="mt-7 pt-6 border-t border-nm-edge">
              <div className="flex items-center gap-3 mb-2">
                <Palette size={18} className="text-nm-muted" />
                <Typography variant="cardTitle" as="h3" className="text-nm-text">Accent Palette</Typography>
              </div>
              <Typography variant="caption" as="p" className="text-nm-dim mb-5">
                Accent colours tint buttons, selections, focus rings and highlights without changing the Dark or Snow Pearl base.
              </Typography>
              <div className="grid grid-cols-4 sm:grid-cols-8 gap-3">
                {THEMES.map((t) => {
                  const active = t.id === themeId;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => void handleSelectTheme(t.id)}
                      aria-pressed={active}
                      aria-label={`${t.label} accent`}
                      className={`group flex flex-col items-center gap-2 rounded-xl p-2 transition-all ${active ? "bg-nm-accent/10" : "hover:bg-nm-raise"}`}
                    >
                      <span
                        className={`h-10 w-10 rounded-full flex items-center justify-center transition-all ${active ? "ring-2 ring-nm-accent ring-offset-2 ring-offset-nm-panel scale-105" : "group-hover:scale-105"}`}
                        style={{ backgroundColor: `rgb(${accentRgbForMode(t.id, themeMode)})`, boxShadow: active ? `0 0 18px rgb(${accentRgbForMode(t.id, themeMode)} / .38)` : "0 2px 8px rgba(0,0,0,.12)" }}
                      >
                        {active && <Check size={17} strokeWidth={3} className={t.id === "yellow" || t.id === "lime" ? "text-[#241900]" : "text-white"} />}
                      </span>
                      <span className={`text-[11px] font-medium ${active ? "text-nm-text" : "text-nm-dim"}`}>{t.label}</span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-5 flex items-center gap-3 rounded-xl bg-nm-deep border border-nm-edge px-3.5 py-3">
                <span className="h-3 w-3 rounded-full shrink-0" style={{ backgroundColor: `rgb(${accentRgbForMode(themeId, themeMode)})` }} />
                <span className="text-xs text-nm-muted">Active setup:</span>
                <strong className="text-xs text-nm-text">{themeMode === "light" ? "Snow Pearl" : "Dark"} / {THEMES.find((t) => t.id === themeId)?.label ?? "Ruby"}</strong>
                <span className="ms-auto text-[10px] text-nm-dim">Saved automatically</span>
              </div>
            </div>
          </section>

          <section className="mg-hover bg-nm-panel border border-nm-edge rounded-2xl p-6">
            <div className="flex items-center gap-3 mb-4">
              <FolderOpen size={20} className="text-nm-muted" />
              <Typography
                variant="cardTitle"
                as="h2"
                className="text-nm-text"
              >
                Storage & Export
              </Typography>
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_140px] items-center gap-6 py-3">
              <div className="min-w-0 max-w-[620px]">
                <Typography
                  variant="label"
                  as="span"
                  className="text-nm-text block mb-1"
                >
                  Default Export Directory
                </Typography>
                <Typography
                  variant="caption"
                  as="span"
                  className="text-nm-dim block max-w-[400px] truncate"
                >
                  {exportDir || "Documents folder (Default)"}
                </Typography>
              </div>
              <button
                onClick={handleSelectExportDir}
                className="flex items-center gap-2 px-4 py-2 bg-nm-raise hover:bg-nm-line text-nm-text border border-nm-faint rounded-lg transition-colors text-sm font-medium"
              >
                Browse...
              </button>
            </div>
          </section>

          <section className="mg-hover bg-nm-panel border border-nm-edge rounded-2xl p-6">
            <div className="flex items-center gap-3 mb-4">
              <RefreshCw size={20} className="text-nm-muted" />
              <Typography
                variant="cardTitle"
                as="h2"
                className="text-nm-text"
              >
                Application Control
              </Typography>
            </div>
            <div className="flex items-center justify-between py-3">
              <div>
                <Typography
                  variant="label"
                  as="span"
                  className="text-nm-text block mb-1"
                >
                  Reload Application
                </Typography>
                <Typography
                  variant="caption"
                  as="span"
                  className="text-nm-dim"
                >
                  Restart the interface and refresh all loaded data.
                </Typography>
              </div>
              <button
                onClick={handleReloadApp}
                className="flex items-center gap-2 px-4 py-2 bg-nm-accent/10 hover:bg-nm-accent/20 text-nm-accent border border-nm-accent/30 rounded-lg transition-colors text-sm font-medium"
              >
                <RefreshCw size={16} />
                Reload Now
              </button>
            </div>
          </section>

          <section className="mg-hover bg-nm-panel border border-nm-edge rounded-2xl p-6">
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-3">
                <Keyboard size={20} className="text-nm-muted" />
                <Typography
                  variant="cardTitle"
                  as="h2"
                  className="text-nm-text"
                >
                  Keyboard Shortcuts
                </Typography>
              </div>
              <button
                onClick={resetShortcuts}
                className="flex items-center gap-2 px-3 py-1.5 text-xs text-nm-muted hover:text-nm-text bg-nm-raise border border-nm-edge rounded-md transition-colors"
              >
                <RotateCcw size={14} />
                Reset to Defaults
              </button>
            </div>

            <div className="space-y-3">
              {(Object.keys(shortcuts) as ShortcutAction[]).map((action) => (
                <div
                  key={action}
                  className="flex items-center justify-between py-2 border-b border-nm-edge last:border-0"
                >
                  <Typography variant="body" className="text-nm-muted">
                    {shortcutLabels[action]}
                  </Typography>
                  <ShortcutInput
                    value={shortcuts[action]}
                    hasError={errorAction === action}
                    onChange={async (val) => {
                      setErrorAction(null);
                      const result = await updateShortcut(action, val);
                      if (!result.success) {
                        setErrorAction(action);
                        setTimeout(() => {
                          setErrorAction((prev) =>
                            prev === action ? null : prev,
                          );
                        }, 2000);
                      }
                    }}
                  />
                </div>
              ))}
            </div>
          </section>

          <section className="mg-hover mg-hover-danger bg-nm-panel border border-rose-500/20 rounded-2xl p-6">
            <div className="flex items-center gap-3 mb-4">
              <Shield size={20} className="text-rose-500" />
              <Typography variant="cardTitle" as="h2" className="text-rose-500">
                Danger Zone
              </Typography>
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_140px] items-center gap-6 py-3">
              <div className="min-w-0 max-w-[620px]">
                <Typography
                  variant="label"
                  as="span"
                  className="text-nm-text block mb-1"
                >
                  Reset All Data
                </Typography>
                <Typography
                  variant="caption"
                  as="span"
                  className="block max-w-[560px] text-nm-dim leading-relaxed"
                >
                  Permanently delete MARGYN's saved databases, AI data, API keys,
                  reading sessions, drawings, notes, cached PDFs, and app preferences.
                </Typography>
              </div>
              <button
                onClick={handleOpenResetModal}
                className="flex w-[140px] shrink-0 items-center justify-center gap-2 whitespace-nowrap px-3 py-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 border border-rose-500/20 rounded-lg transition-colors"
              >
                <Trash2 size={16} />
                <Typography variant="button">Reset Data</Typography>
              </button>
            </div>
          </section>

          <section className="mg-hover relative bg-nm-panel border border-nm-accent/30 rounded-2xl p-6 overflow-hidden group">
            <div className="absolute inset-0 bg-gradient-to-r from-nm-accent/5 via-transparent to-nm-ember/5 opacity-50 group-hover:opacity-100 transition-opacity duration-500 pointer-events-none" />

            <div className="relative z-10 flex items-center justify-between flex-wrap gap-4">
              <div className="flex items-center gap-4">
                <div className="w-14 h-14 rounded-full bg-gradient-to-tr from-nm-accent to-nm-ember p-[2px] shadow-nm-glow">
                  <div className="w-full h-full bg-nm-panel rounded-full flex items-center justify-center">
                    <User size={24} className="text-nm-text" />
                  </div>
                </div>
                <div>
                  <Typography
                    variant="cardTitle"
                    as="h2"
                    className="text-nm-text flex items-center gap-2"
                  >
                    Meet the Developer
                    <Sparkles size={14} className="text-amber-400" />
                  </Typography>
                  <Typography
                    variant="caption"
                    as="p"
                    className="text-nm-muted mt-1"
                  >
                    Ali Nabizadeh — Software Engineer & Creator of MARGYN
                  </Typography>
                </div>
              </div>

              <button
                onClick={() => { setDevPhotoOk(true); setShowDevModal(true); }}
                className="flex items-center gap-2 px-5 py-2.5 bg-nm-accent/10 hover:bg-nm-accent/20 text-nm-accent border border-nm-accent/30 rounded-xl transition-all duration-300 font-medium shadow-nm-glow hover:shadow-nm-glow hover:-translate-y-0.5"
              >
                <Code2 size={16} />
                View Developer Profile
              </button>
            </div>
          </section>

          <StudyVisibilitySettings />

          <BackupPanel scope="app" />

          <section className="mg-hover bg-nm-panel border border-nm-edge rounded-2xl p-6">
            <div className="flex items-center gap-3 mb-4">
              <Info size={20} className="text-nm-muted" />
              <Typography
                variant="cardTitle"
                as="h2"
                className="text-nm-text"
              >
                About MARGYN
              </Typography>
            </div>
            <div className="space-y-2">
              <Typography variant="body" as="p" className="text-nm-muted">
                Version {appPackage.version}
              </Typography>
              <Typography variant="caption" as="p" className="text-nm-dim">
                A second mind for the page. Open a PDF. Learn with AI. Stay on the page.
              </Typography>
            </div>
          </section>
        </div>
      </div>

      {showDevModal && (
        <ModalPortal>
        <div className="fixed inset-0 z-[2147483000] flex items-center justify-center bg-black/60 transition-all duration-300 p-4 sm:p-8">

          <div className="relative bg-nm-panel border border-nm-accent/30 rounded-3xl shadow-nm-glow w-full max-w-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-300 flex flex-col max-h-[90vh]">
            <div className="h-28 bg-nm-raise relative shrink-0">
              <button
                onClick={() => setShowDevModal(false)}
                className="absolute top-4 right-4 p-2 rounded-full bg-nm-raise hover:bg-rose-500/20 text-nm-muted hover:text-rose-400 transition-colors z-20"
              >
                <X size={20} />
              </button>

              <div className="absolute -bottom-12 left-8">
                <div className="w-24 h-24 rounded-2xl bg-gradient-to-tr from-nm-accent via-nm-ember to-nm-hot p-[3px] shadow-nm-glow rotate-3 hover:rotate-0 transition-transform duration-300">
                  <div className="w-full h-full bg-nm-deep rounded-xl flex items-center justify-center overflow-hidden">
                    {devPhotoOk ? (
                      <img
                        src="/image/developer.jpg"
                        alt="Ali Nabizadeh"
                        className="h-full w-full object-cover"
                        draggable={false}
                        onError={() => setDevPhotoOk(false)}
                      />
                    ) : (
                      <User size={40} className="text-nm-text" />
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-16 px-8 pb-8 overflow-y-auto custom-scrollbar flex-1">
              <div className="flex justify-between items-start flex-wrap gap-4 mb-6">
                <div>
                  <Typography
                    variant="pageTitle"
                    as="h2"
                    className="text-nm-text text-2xl font-bold tracking-tight mb-1"
                  >
                    Ali Nabizadeh
                  </Typography>
                  <Typography
                    variant="bodyMedium"
                    className="text-nm-accent flex items-center gap-2"
                  >
                    Software Engineer{" "}
                    <span className="w-1 h-1 bg-nm-dim rounded-full" />{" "}
                    Creator of MARGYN
                  </Typography>
                </div>

                <div className="flex items-center gap-2">
                  <a
                    href="https://github.com/alinabizadeh1913"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2.5 rounded-xl bg-nm-raise border border-nm-edge text-nm-muted hover:text-nm-text hover:border-nm-accent/50 hover:bg-nm-accent/10 transition-all duration-300"
                    title="GitHub"
                  >
                    <Github size={20} />
                  </a>
                  <a
                    href="https://www.linkedin.com/in/ali-nabizadeh-884866280/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2.5 rounded-xl bg-nm-raise border border-nm-edge text-nm-muted hover:text-[#0a66c2] hover:border-[#0a66c2]/50 hover:bg-[#0a66c2]/10 transition-all duration-300"
                    title="LinkedIn"
                  >
                    <Linkedin size={20} />
                  </a>
                  <a
                    href="mailto:alinabizadeh1913@gmail.com"
                    className="p-2.5 rounded-xl bg-nm-raise border border-nm-edge text-nm-muted hover:text-amber-400 hover:border-amber-400/50 hover:bg-amber-400/10 transition-all duration-300"
                    title="Email"
                  >
                    <Mail size={20} />
                  </a>
                  <a
                    href="http://instagram.com/ali.nabizadeh.79"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2.5 rounded-xl bg-nm-raise border border-nm-edge text-nm-muted hover:text-[#e1306c] hover:border-[#e1306c]/50 hover:bg-[#e1306c]/10 transition-all duration-300"
                    title="Instagram"
                  >
                    <Instagram size={20} />
                  </a>
                </div>
              </div>

              <div className="space-y-6">
                <div>
                  <Typography
                    variant="microLabel"
                    className="text-nm-dim mb-2 flex items-center gap-2"
                  >
                    <Info size={14} /> Behind the Code
                  </Typography>
                  <Typography
                    variant="body"
                    as="p"
                    className="text-nm-muted leading-relaxed"
                  >
                    Hi, I'm Ali Nabizadeh — a Software Engineer driven by the
                    intersection of clean architecture and intuitive user
                    experiences.
                    <br />
                    <br />
                    MARGYN was born from a personal desire for a
                    distraction-free, mindful reading space. I didn't just want
                    to build another PDF reader; I wanted to create a tool that
                    respects your focus and keeps your thoughts organized. I
                    architected this application from the ground up,
                    meticulously designing the local-first database, engineering
                    the custom ink rendering engine, and crafting a seamless UI
                    that blends out of the way of your reading. MARGYN isn't
                    just a product of modern tech; it's a statement on how we
                    should interact with digital text.
                  </Typography>
                </div>

                <div>
                  <Typography
                    variant="microLabel"
                    className="text-nm-dim mb-3 flex items-center gap-2"
                  >
                    <Cpu size={14} /> Core Technologies & Skills
                  </Typography>
                  <div className="flex flex-wrap gap-2">
                    {[
                      "Next.js",
                      "TypeScript",
                      "Tailwind CSS",
                      "UI/UX Aware",
                      "AI Integration",
                      "Prompt Engineering",
                      "IT Fundamentals",
                      "Electron",
                      "SQLite",
                      "Drizzle ORM",
                    ].map((skill) => (
                      <span
                        key={skill}
                        className="px-3 py-1.5 rounded-lg bg-nm-raise border border-nm-edge text-nm-muted text-xs font-medium hover:border-nm-accent/50 hover:text-nm-accent transition-colors cursor-default"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="pt-4 border-t border-nm-edge">
                  <a
                    href="https://www.linkedin.com/in/ali-nabizadeh-884866280/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full flex items-center justify-between p-4 rounded-xl bg-gradient-to-r from-nm-accent/10 to-transparent border border-nm-accent/20 hover:border-nm-accent/50 transition-all group"
                  >
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-nm-accent/20 rounded-lg shrink-0">
                        <Linkedin size={18} className="text-nm-accent" />
                      </div>
                      <div className="flex flex-col">
                        <Typography
                          variant="bodyMedium"
                          className="text-nm-text block"
                        >
                          Connect on LinkedIn
                        </Typography>
                        <Typography
                          variant="caption"
                          className="text-nm-dim block mt-1"
                        >
                          Let's build something great together.
                        </Typography>
                      </div>
                    </div>
                    <ExternalLink
                      size={18}
                      className="text-nm-accent group-hover:translate-x-1 group-hover:-translate-y-1 transition-transform shrink-0"
                    />
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}

      {showResetModal && (
        <ModalPortal>
        <div className="fixed inset-0 z-[2147483000] flex items-center justify-center bg-black/60 transition-all duration-300">
          <div className="bg-nm-panel border border-rose-500/30 p-8 rounded-3xl shadow-nm-float w-full max-w-lg flex flex-col items-center text-center animate-in fade-in zoom-in-95 duration-200">
            <div className="w-16 h-16 bg-rose-500/10 rounded-full flex items-center justify-center mb-6 shadow-inner">
              <AlertTriangle size={32} className="text-rose-500" />
            </div>
            <Typography
              variant="pageTitle"
              as="h2"
              className="text-nm-text mb-2 font-semibold tracking-tight"
            >
              Are you absolutely sure?
            </Typography>
            <Typography
              variant="body"
              as="p"
              className="text-nm-muted mb-8 max-w-sm leading-relaxed"
            >
              This removes MARGYN-managed data: sessions, notes, drawings,
              recent files, cached PDFs, AI chats, lessons, quizzes, saved AI
              memory/templates, provider settings, API keys, and local app
              preferences. Original PDFs are not deleted. Exported .margyn
              project files are preserved even if you saved them inside a
              MARGYN-managed folder. Lessons, quizzes, attempts, and project chats
              are embedded when AI &gt; Data &gt; Include AI data in project exports
              is enabled at export time (enabled by default). The project encryption
              key is retained so previously exported encrypted projects remain readable.
              This action{" "}
              <strong className="text-rose-400">cannot be undone</strong>.
              <br />
              <br />
              To confirm, type the following phrase in{" "}
              <strong>ALL CAPITAL LETTERS</strong>:
            </Typography>
            {resetFailure && (
              <div role="alert" className="w-full rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 mb-5 text-left text-sm text-rose-500">
                {resetFailure}
              </div>
            )}
            <div className="w-full bg-nm-deep border border-nm-edge rounded-2xl p-4 mb-6 flex items-center justify-center gap-3 select-none">
              <Lock size={16} className="text-nm-dim" />
              <span className="text-nm-text font-mono text-base font-bold tracking-widest">
                {REQUIRED_RESET_PHRASE}
              </span>
            </div>
            <input
              ref={inputRef}
              type="text"
              value={resetText}
              onChange={(e) => {
                setResetText(e.target.value);
                setResetError(false);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter" && !isResetting) handleConfirmReset();
              }}
              onPaste={(e) => e.preventDefault()}
              onCopy={(e) => e.preventDefault()}
              onCut={(e) => e.preventDefault()}
              onDrop={(e) => e.preventDefault()}
              onContextMenu={(e) => e.preventDefault()}
              autoComplete="off"
              spellCheck="false"
              disabled={isResetting}
              placeholder="TYPE HERE (UPPERCASE ONLY)"
              autoFocus
              className={`w-full px-5 py-4 rounded-xl bg-nm-raise border-2 outline-none transition-all text-center text-lg font-mono tracking-widest shadow-sm ${
                resetError
                  ? "border-rose-400 focus:border-rose-500 text-rose-600 placeholder-rose-300 animate-shake"
                  : "border-nm-edge focus:border-rose-500/50 text-nm-text"
              }`}
            />
            {resetError && (
              <Typography
                variant="caption"
                className="text-rose-500 mt-3 font-medium animate-pulse"
              >
                Incorrect. You must type it exactly as shown.
              </Typography>
            )}
            <div className="flex gap-4 w-full mt-8">
              <button
                onClick={() => setShowResetModal(false)}
                disabled={isResetting}
                className="flex-1 px-4 py-3.5 rounded-xl bg-nm-raise text-nm-muted hover:text-nm-text hover:bg-nm-line border border-nm-edge transition-all font-medium active:scale-[0.98] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmReset}
                disabled={isResetting}
                className="flex-1 px-4 py-3.5 rounded-xl bg-rose-500 text-white hover:bg-rose-600 transition-all font-medium shadow-nm-glow active:scale-[0.98] disabled:opacity-50 flex justify-center items-center"
              >
                {isResetting ? (
                  <div className="w-5 h-5 border-2 border-nm-edge border-t-white rounded-full animate-spin"></div>
                ) : (
                  "Delete Everything"
                )}
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
}
