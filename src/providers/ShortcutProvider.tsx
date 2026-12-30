"use client";

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
  ReactNode,
} from "react";
import { getSetting, setSetting } from "@/db";
import {
  comboFromEvent,
  canonicalCombo,
  isTextEntryTarget,
} from "@/lib/keys";

// Bookkeeping that lets the DOM path and the Electron raw-key fallback path
// cooperate without ever firing the same key press twice.
const lastDomKey = { combo: "", t: 0 };
const lastFallbackKey = { combo: "", t: 0 };

export type ShortcutAction =
  | "pen"
  | "eraser"
  | "pan"
  | "increaseSize"
  | "decreaseSize"
  | "startSession"
  | "endSession"
  | "openPdf"
  | "closePdf"
  | "switchTab"
  | "nextTab" // ✅ NEW
  | "prevTab" // ✅ NEW
  | "clearPage"
  | "clearAll"
  | "clearMargin"
  | "toggleMargin"
  | "saveProject"
  | "importProject"
  | "exportProject"
  | "exportLesson"
  | "exportQuiz"
  | "importLesson"
  | "importQuiz"
  | "exportPlayerAudio"
  | "importPlayerAudio"
  | "newBlank"
  | "note";

export const DEFAULT_SHORTCUTS: Record<ShortcutAction, string> = {
  pen: "p",
  eraser: "e",
  pan: "g",
  increaseSize: "equal",
  decreaseSize: "minus",
  startSession: "ctrl+enter",
  endSession: "ctrl+shift+enter",
  openPdf: "ctrl+o",
  closePdf: "ctrl+w",
  switchTab: "ctrl+tab",
  nextTab: "ctrl+pagedown", // ✅ NEW
  prevTab: "ctrl+pageup", // ✅ NEW
  clearPage: "delete",
  clearAll: "ctrl+shift+delete",
  clearMargin: "ctrl+delete",
  toggleMargin: "ctrl+m", // M = Margin (Ctrl+B is Bold in the text tool)
  saveProject: "ctrl+s",
  importProject: "ctrl+i",
  exportProject: "ctrl+e",
  exportLesson: "ctrl+l",
  exportQuiz: "ctrl+q",
  importLesson: "ctrl+shift+l",
  importQuiz: "ctrl+shift+q",
  exportPlayerAudio: "ctrl+u",
  importPlayerAudio: "ctrl+shift+u",
  newBlank: "ctrl+n",
  note: "ctrl+t",
};

const AI_BRIDGE_ACTIONS = ["exportLesson", "exportQuiz", "importLesson", "importQuiz", "exportPlayerAudio", "importPlayerAudio"] as const;
type AiBridgeShortcutAction = typeof AI_BRIDGE_ACTIONS[number];
function syncAiBridgeShortcuts(shortcuts: Record<string, string>) {
  const payload = Object.fromEntries(AI_BRIDGE_ACTIONS.map((action) => [action, canonicalCombo(shortcuts[action] || DEFAULT_SHORTCUTS[action])])) as Record<AiBridgeShortcutAction, string>;
  void window.electronAPI?.setAiBridgeShortcuts?.(payload).catch((error) => {
    console.error("Could not sync AI Bridge shortcuts with the embedded browser:", error);
  });
}

interface ShortcutContextType {
  shortcuts: Record<ShortcutAction, string>;
  updateShortcut: (
    action: ShortcutAction,
    keys: string,
  ) => Promise<{ success: boolean; error?: string }>;
  resetShortcuts: () => Promise<void>;
  isShortcutsEnabled: boolean;
  setShortcutsEnabled: (enabled: boolean) => void;
}

const ShortcutContext = createContext<ShortcutContextType | undefined>(
  undefined,
);

export function ShortcutProvider({ children }: { children: ReactNode }) {
  const [shortcuts, setShortcuts] =
    useState<Record<ShortcutAction, string>>(DEFAULT_SHORTCUTS);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isShortcutsEnabled, setIsShortcutsEnabled] = useState(true);
  const isShortcutsEnabledRef = useRef(isShortcutsEnabled);
  const isHelpOpenRef = useRef(false);
  const isShortcutRecordingRef = useRef(false);

  useEffect(() => {
    isShortcutsEnabledRef.current = isShortcutsEnabled;
  }, [isShortcutsEnabled]);

  useEffect(() => {
    const handleHelpState = (event: Event) => {
      const detail = (event as CustomEvent<{ open?: boolean }>).detail;
      isHelpOpenRef.current = detail?.open === true;
    };
    window.addEventListener("margyn-help-open", handleHelpState);
    return () => window.removeEventListener("margyn-help-open", handleHelpState);
  }, []);

  useEffect(() => {
    const handleRecordingState = (event: Event) => {
      const detail = (event as CustomEvent<{ active?: boolean }>).detail;
      isShortcutRecordingRef.current = detail?.active === true;
    };
    window.addEventListener("margyn-shortcut-recording", handleRecordingState);
    return () => window.removeEventListener("margyn-shortcut-recording", handleRecordingState);
  }, []);

  useEffect(() => {
    const loadShortcuts = async () => {
      try {
        const saved = await getSetting("shortcuts");
        if (saved) {
          try {
            const parsed = JSON.parse(saved);
            const normalized: Record<string, string> = {};
            for (const [k, v] of Object.entries(parsed)) {
              if (typeof v === "string") normalized[k] = canonicalCombo(v);
            }
            // migrate the old default (shift+delete) to ctrl+shift+delete
            if (normalized.clearAll === "shift+delete")
              normalized.clearAll = DEFAULT_SHORTCUTS.clearAll;
            // Ctrl+B is Bold now -> the old default of the margin toggle moves to Ctrl+M
            if (
              normalized.toggleMargin === "ctrl+b" &&
              !Object.entries(normalized).some(
                ([k, v]) => k !== "toggleMargin" && v === "ctrl+m",
              )
            )
              normalized.toggleMargin = DEFAULT_SHORTCUTS.toggleMargin;
            const validShortcuts = { ...DEFAULT_SHORTCUTS, ...normalized };
            setShortcuts(validShortcuts as Record<ShortcutAction, string>);
            await setSetting("shortcuts", JSON.stringify(validShortcuts));
            syncAiBridgeShortcuts(validShortcuts);
          } catch {
            console.error("Corrupted shortcuts data, resetting to default.");
            await setSetting("shortcuts", JSON.stringify(DEFAULT_SHORTCUTS));
            setShortcuts(DEFAULT_SHORTCUTS);
            syncAiBridgeShortcuts(DEFAULT_SHORTCUTS);
          }
        } else {
          await setSetting("shortcuts", JSON.stringify(DEFAULT_SHORTCUTS));
          syncAiBridgeShortcuts(DEFAULT_SHORTCUTS);
        }
      } catch (err) {
        console.error("Failed to load shortcuts", err);
      } finally {
        setIsLoaded(true);
      }
    };
    loadShortcuts();
  }, []);

  const updateShortcut = useCallback(
    async (action: ShortcutAction, keys: string) => {
      const canon = canonicalCombo(keys);
      const isDuplicate = Object.entries(shortcuts).some(
        ([k, v]) =>
          k !== action && typeof v === "string" && canonicalCombo(v) === canon,
      );

      if (isDuplicate) {
        return {
          success: false,
          error: `Shortcut ${keys.toUpperCase()} is already in use.`,
        };
      }

      const updated = { ...shortcuts, [action]: canon };
      setShortcuts(updated);
      await setSetting("shortcuts", JSON.stringify(updated));
      if ((AI_BRIDGE_ACTIONS as readonly string[]).includes(action)) syncAiBridgeShortcuts(updated);
      return { success: true };
    },
    [shortcuts],
  );

  const resetShortcuts = useCallback(async () => {
    setShortcuts(DEFAULT_SHORTCUTS);
    await setSetting("shortcuts", JSON.stringify(DEFAULT_SHORTCUTS));
    syncAiBridgeShortcuts(DEFAULT_SHORTCUTS);
  }, []);

  useEffect(() => {
    if (!isLoaded) return;

    const cleanup = window.electronAPI?.onShortcutTriggered((shortcut) => {
      if (!isShortcutsEnabledRef.current || isHelpOpenRef.current || isShortcutRecordingRef.current) return;
      const combo = canonicalCombo(shortcut);
      const now = performance.now();
      // Electron can deliver a native before-input-event just before Chromium
      // forwards the corresponding DOM keydown. Mark it to avoid a double run.
      if (lastDomKey.combo === combo && now - lastDomKey.t < 200) return;
      lastFallbackKey.combo = combo;
      lastFallbackKey.t = now;
      window.dispatchEvent(
        new CustomEvent("margyn-shortcut", { detail: combo }),
      );
    });

    return () => {
      if (cleanup) cleanup();
    };
  }, [isLoaded]);

  // Fallback path: the Electron main process forwards EVERY key press it sees
  // (before-input-event). If the DOM never delivered the same key (pen driver
  // quirks while the pen is touching the screen, odd focus state, ...), the
  // shortcut is dispatched from here instead.
  useEffect(() => {
    if (!isLoaded) return;
    const off = window.electronAPI?.onRawKey?.((k) => {
      if (k.repeat) return;
      const combo = comboFromEvent(k);
      if (!combo) return;
      const arrivedAt = performance.now();
      window.setTimeout(() => {
        if (!isShortcutsEnabledRef.current || isHelpOpenRef.current || isShortcutRecordingRef.current) return;
        if (
          lastDomKey.combo === combo &&
          Math.abs(lastDomKey.t - arrivedAt) < 200
        )
          return; // the DOM already saw (and handled) this key press
        if (isTextEntryTarget(document.activeElement)) return;
        lastFallbackKey.combo = combo;
        lastFallbackKey.t = performance.now();
        window.dispatchEvent(
          new CustomEvent("margyn-shortcut", { detail: combo }),
        );
      }, 80);
    });
    return () => {
      if (off) off();
    };
  }, [isLoaded]);

  useEffect(() => {
    if (!isLoaded) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const pressedString = comboFromEvent(e);
      if (!pressedString) return;

      // Record BEFORE any early return so the fallback path never duplicates us.
      lastDomKey.combo = pressedString;
      lastDomKey.t = performance.now();

      if (!isShortcutsEnabledRef.current || isHelpOpenRef.current || isShortcutRecordingRef.current) return;
      if (e.defaultPrevented) return;

      const isPlayerAudioShortcut =
        canonicalCombo(shortcuts.exportPlayerAudio) === pressedString ||
        canonicalCombo(shortcuts.importPlayerAudio) === pressedString;
      if (isTextEntryTarget(e.target) && pressedString !== "ctrl+w" && !isPlayerAudioShortcut) return;

      // Prevent browser/editor defaults for every currently configured app
      // shortcut, including the AI Bridge actions. This stays in sync when the
      // user changes a binding in Settings instead of maintaining a second,
      // hard-coded list of accelerators.
      if ((Object.keys(shortcuts) as ShortcutAction[]).some((action) => canonicalCombo(shortcuts[action]) === pressedString)) {
        e.preventDefault();
      }

      // The fallback already fired this exact press (DOM event arrived late).
      // Holding Ctrl+L etc. must not queue repeated exports or imports.
      if (e.repeat && AI_BRIDGE_ACTIONS.some((action) => canonicalCombo(shortcuts[action]) === pressedString)) return;

      // The fallback already fired this exact press.
      if (
        lastFallbackKey.combo === pressedString &&
        performance.now() - lastFallbackKey.t < 300
      ) {
        return;
      }

      window.dispatchEvent(
        new CustomEvent("margyn-shortcut", { detail: pressedString }),
      );
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isLoaded, shortcuts]);

  const value = useMemo<ShortcutContextType>(
    () => ({
      shortcuts,
      updateShortcut,
      resetShortcuts,
      isShortcutsEnabled,
      setShortcutsEnabled: setIsShortcutsEnabled,
    }),
    [shortcuts, updateShortcut, resetShortcuts, isShortcutsEnabled],
  );

  return (
    <ShortcutContext.Provider value={value}>
      {children}
    </ShortcutContext.Provider>
  );
}

export function useShortcuts() {
  const context = useContext(ShortcutContext);
  if (!context)
    throw new Error("useShortcuts must be used within ShortcutProvider");
  return context;
}

export function useShortcut(action: ShortcutAction, callback: () => void) {
  const { shortcuts } = useShortcuts();
  const expectedKey = canonicalCombo(shortcuts[action]);
  const cbRef = useRef(callback);

  useEffect(() => {
    cbRef.current = callback;
  }, [callback]);

  useEffect(() => {
    const handleShortcut = (e: CustomEvent<string>) => {
      if (canonicalCombo(e.detail) === expectedKey) cbRef.current();
    };
    window.addEventListener("margyn-shortcut", handleShortcut as EventListener);
    return () =>
      window.removeEventListener(
        "margyn-shortcut",
        handleShortcut as EventListener,
      );
  }, [expectedKey]);
}
