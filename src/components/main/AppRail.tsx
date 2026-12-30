"use client";

import React from "react";
import { Crown, Landmark, ScrollText, Settings } from "lucide-react";

type View = "home" | "reader" | "library" | "history" | "chat" | "settings";

interface AppRailProps {
  view: View;
  setView: (v: View) => void;
}

/** Compact "AI" mark used as the chat rail icon. */
function AiRailIcon({ size = 22, active = false }: { size?: number; active?: boolean }) {
  return (
    <span
      aria-hidden
      className="inline-flex items-center justify-center font-bold leading-none tracking-tight"
      style={{
        fontSize: Math.round(size * 0.78),
        letterSpacing: "-0.04em",
        fontWeight: active ? 800 : 700,
        width: size,
        height: size,
      }}
    >
      AI
    </span>
  );
}

const MAIN_ITEMS: { id: View; label: string; icon: "ai" | React.ElementType }[] = [
  { id: "reader", label: "Reader", icon: Crown },
  { id: "library", label: "Library", icon: Landmark },
  { id: "history", label: "History", icon: ScrollText },
  { id: "chat", label: "AI Chat", icon: "ai" },
];

/**
 * Vertical navigation rail (replaces the old top-left segmented switch).
 * Pure CSS tooltips + a single active indicator: no JS animation, no blur.
 */
export const AppRail: React.FC<AppRailProps> = ({ view, setView }) => {
  return (
    <nav
      aria-label="Primary"
      className="relative z-[1100] shrink-0 h-full flex flex-col items-center justify-between py-3 bg-nm-deep border-r border-nm-edge"
      style={{ width: "var(--rail-width)" }}
    >
      <div className="flex flex-col items-center gap-2">
        <button
          type="button"
          onClick={() => setView("home")}
          data-active={view === "home"}
          data-label="Home"
          aria-label="Home"
          aria-current={view === "home" ? "page" : undefined}
          className="mg-brand-locked mg-rail-logo w-11 h-11 mb-2 rounded-2xl bg-nm-panel border border-nm-edge flex items-center justify-center cursor-pointer p-1.5"
        >
          <img
            src="/logo.png"
            alt=""
            className="w-8 h-8 object-contain pointer-events-none"
            draggable={false}
          />
        </button>

        {MAIN_ITEMS.map(({ id, label, icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setView(id)}
            data-active={view === id}
            data-label={label}
            aria-label={label}
            aria-current={view === id ? "page" : undefined}
            className="mg-rail-btn"
          >
            {icon === "ai" ? (
              <AiRailIcon size={22} active={view === id} />
            ) : (
              React.createElement(icon, { size: 19, strokeWidth: view === id ? 2.2 : 1.8 })
            )}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={() => setView("settings")}
        data-active={view === "settings"}
        data-label="Settings"
        aria-label="Settings"
        aria-current={view === "settings" ? "page" : undefined}
        className="mg-rail-btn"
      >
        <Settings size={19} strokeWidth={view === "settings" ? 2.2 : 1.8} />
      </button>
    </nav>
  );
};
