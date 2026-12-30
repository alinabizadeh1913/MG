"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import WindowControls from "./WindowControls";
import { CircleHelp } from "lucide-react";
import HelpCenter from "./HelpCenter";
import appPackage from "../../package.json";

export default function AppShell({ children }: { children: React.ReactNode }) {
  const [isElectron, setIsElectron] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const helpButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (typeof window !== "undefined" && window.electronAPI) {
      setIsElectron(true);
    }
  }, []);

  // In browser-only development, F11 uses DOM fullscreen. Electron handles it
  // natively so it also works while a WebContentsView owns keyboard focus.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "F11" && event.code !== "F11") return;
      if (event.repeat || window.electronAPI) return;
      event.preventDefault();
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      else void document.documentElement.requestFullscreen?.().catch(() => {});
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Native External AI WebContentsViews are painted above the DOM. Notify that
  // workspace when Help opens so its native view is hidden behind this modal.
  useLayoutEffect(() => {
    window.dispatchEvent(new CustomEvent("margyn-help-open", { detail: { open: helpOpen } }));
  }, [helpOpen]);

  const closeHelp = () => {
    setHelpOpen(false);
    window.setTimeout(() => helpButtonRef.current?.focus(), 0);
  };

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden">
      {isElectron && (
        <div
          className="h-[var(--titlebar-height)] w-full flex items-center justify-between bg-nm-deep border-b border-nm-edge select-none shrink-0 z-[200]"
          style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
        >
          <div className="mg-brand-locked mg-titlebar-brand flex items-center gap-2 pl-4 h-full" title={`MARGYN v${appPackage.version}`}>
            <span className="text-[10px] font-semibold tracking-[0.35em] text-nm-faint uppercase">
              MARGYN
            </span>
            <span className="h-3 w-px bg-[rgb(var(--nm-accent)/0.4)]" aria-hidden />
            <span className="mg-titlebar-version rounded-md border px-1.5 py-px font-mono text-[9.5px] font-semibold tabular-nums tracking-wide">
              v{appPackage.version}
            </span>
            <button
              ref={helpButtonRef}
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label="Open MARGYN Help and Tutorials"
              aria-haspopup="dialog"
              aria-expanded={helpOpen}
              title="Help & tutorials"
              className="mg-titlebar-help ml-0.5 inline-flex h-6 w-6 items-center justify-center rounded-full border border-nm-edge text-nm-dim transition-colors hover:border-nm-accent/50 hover:bg-nm-accent/10 hover:text-nm-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nm-accent"
              style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
            >
              <CircleHelp size={14} strokeWidth={2.2} />
            </button>
          </div>

          <WindowControls />
        </div>
      )}

      <div id="margyn-app-content" className="flex-1 relative overflow-hidden">{children}</div>
      <HelpCenter open={helpOpen} onClose={closeHelp} />
    </div>
  );
}
