"use client";

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  ReactNode,
  useCallback,
} from "react";
import { getSetting, setSetting } from "@/db";
import { useShortcuts } from "./ShortcutProvider";
import { getKeyCode } from "@/lib/keys";
import { THEME_EVENT, accentToHex, getLiveAccentHex } from "@/lib/theme";

export type ToolType =
  | "select"
  | "clip"
  | "pen"
  | "eraser"
  | "highlighter"
  | "rectangle"
  | "circle"
  | "line"
  | "arrow"
  | "text"
  | "pan"; // ✅ NEW: Infinite Canvas فقط

export const DEFAULT_COLORS = [
  "#ffffff",
  "#000000",
  "#38bdf8",
  "#f43f5e",
  "#10b981",
  "#f59e0b",
  "#a855f7",
];

export interface ToolState {
  tool: ToolType;
  color: string;
  size: number;
  customColor: string;
  /** Text tool: font size in px (8..36, step 2 in the toolbar) */
  textSize: number;
  textBold: boolean;
  textItalic: boolean;
  textUnderline: boolean;
}

const DEFAULT_STATE: ToolState = {
  tool: "pen",
  color: accentToHex(), // follows active theme accent (pen / shapes / highlighter)
  size: 12,
  customColor: "#ff00ff",
  textSize: 18,
  textBold: false,
  textItalic: false,
  textUnderline: false,
};

const TOOL_KEYS: Record<string, ToolType> = {
  KeyV: "select",
  KeyS: "clip", // Snip / region capture
  KeyP: "pen",
  KeyH: "highlighter",
  KeyE: "eraser",
  KeyR: "rectangle",
  KeyO: "circle",
  KeyL: "line",
  KeyA: "arrow",
  KeyT: "text",
};

export type TextStyleUpdate = Partial<
  Pick<
    ToolState,
    | "textSize"
    | "textBold"
    | "textItalic"
    | "textUnderline"
    | "color"
    | "tool"
  >
>;

interface ToolContextType extends ToolState {
  setTool: (t: ToolType) => void;
  setColor: (c: string) => void;
  updateCustomColor: (c: string) => Promise<void>;
  setSize: (s: number | ((prev: number) => number)) => void;
  /** one atomic update (several setters in a row would overwrite each other) */
  setTextStyle: (u: TextStyleUpdate) => void;
}

const ToolContext = createContext<ToolContextType | undefined>(undefined);

export function ToolProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ToolState>(DEFAULT_STATE);
  const stateRef = useRef(state);

  const activeTabIdRef = useRef<string | null>(null);

  const { isShortcutsEnabled } = useShortcuts();
  const isShortcutsEnabledRef = useRef(isShortcutsEnabled);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    isShortcutsEnabledRef.current = isShortcutsEnabled;
  }, [isShortcutsEnabled]);

  useEffect(() => {
    const loadSettings = async () => {
      try {
        const savedColor = await getSetting("customColor");
        if (savedColor) {
          setState((prev) => ({ ...prev, customColor: savedColor }));
        }
      } catch (err) {}
    };
    loadSettings();
  }, []);

  // Pen / shape / highlighter default colour tracks the theme accent.
  // When the user picks a new accent in Settings, the active tool colour updates to match.
  useEffect(() => {
    const applyAccentColor = () => {
      const hex = getLiveAccentHex();
      setState((prev) => (prev.color === hex ? prev : { ...prev, color: hex }));
      // Keep DEFAULT_STATE in sync so new tabs start with the current accent.
      DEFAULT_STATE.color = hex;
    };
    applyAccentColor();
    window.addEventListener(THEME_EVENT, applyAccentColor);
    return () => window.removeEventListener(THEME_EVENT, applyAccentColor);
  }, []);

  useEffect(() => {
    const handleTabSwitch = (
      e: CustomEvent<{ tabId: string | null; toolState?: ToolState }>,
    ) => {
      const { tabId, toolState } = e.detail;
      activeTabIdRef.current = tabId;

      if (toolState) {
        setState((prev) => ({
          ...prev,
          ...toolState,
        }));
      } else {
        setState((prev) => ({
          ...DEFAULT_STATE,
          color: getLiveAccentHex(),
          customColor: prev.customColor,
        }));
      }
    };

    window.addEventListener(
      "margyn-tab-switched",
      handleTabSwitch as EventListener,
    );
    return () => {
      window.removeEventListener(
        "margyn-tab-switched",
        handleTabSwitch as EventListener,
      );
    };
  }, []);

  const updateState = useCallback((updates: Partial<ToolState>) => {
    const next = { ...stateRef.current, ...updates };
    setState(next);

    if (activeTabIdRef.current) {
      window.dispatchEvent(
        new CustomEvent("margyn-tool-state-changed", {
          detail: { tabId: activeTabIdRef.current, toolState: next },
        }),
      );
    }
  }, []);

  const setTool = useCallback(
    (t: ToolType) => updateState({ tool: t }),
    [updateState],
  );
  const setColor = useCallback(
    (c: string) => updateState({ color: c }),
    [updateState],
  );

  const setSize = useCallback(
    (s: number | ((prev: number) => number)) => {
      const newSize = typeof s === "function" ? s(stateRef.current.size) : s;
      updateState({ size: newSize });
    },
    [updateState],
  );

  const setTextStyle = useCallback(
    (u: TextStyleUpdate) => updateState(u),
    [updateState],
  );

  const updateCustomColor = useCallback(
    async (c: string) => {
      updateState({ customColor: c, color: c });
      await setSetting("customColor", c);
    },
    [updateState],
  );

  useEffect(() => {
    const handleColorKeys = (e: KeyboardEvent) => {
      if (!isShortcutsEnabledRef.current) return;

      const target = e.target as HTMLElement;
      if (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable
      )
        return;

      const code = getKeyCode(e);
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const t = TOOL_KEYS[code];
        if (t) {
          setTool(t);
          return;
        }
      }

      if (code.startsWith("Digit")) {
        const num = parseInt(code.replace("Digit", ""), 10);
        if (num >= 1 && num <= DEFAULT_COLORS.length) {
          setColor(DEFAULT_COLORS[num - 1]);
        }
      }
    };
    window.addEventListener("keydown", handleColorKeys);
    return () => window.removeEventListener("keydown", handleColorKeys);
  }, [setTool, setColor]);

  return (
    <ToolContext.Provider
      value={{
        ...state,
        setTool,
        setColor,
        updateCustomColor,
        setSize,
        setTextStyle,
      }}
    >
      {children}
    </ToolContext.Provider>
  );
}

export function useTool() {
  const context = useContext(ToolContext);
  if (!context) throw new Error("useTool must be used within ToolProvider");
  return context;
}
