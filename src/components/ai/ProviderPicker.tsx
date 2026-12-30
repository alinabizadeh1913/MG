"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";
import type { ProviderMeta } from "@/ai/types";
import { BrandIcon } from "./BrandIcon";

type MenuPos = { top: number; left: number; width: number; maxH: number; openUp: boolean };

function placeMenu(anchor: DOMRect): MenuPos {
  const gap = 6;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(Math.max(anchor.width, 260), Math.min(360, vw - 16));
  let left = anchor.left;
  if (left + width > vw - 8) left = Math.max(8, vw - 8 - width);
  if (left < 8) left = 8;

  const spaceBelow = vh - anchor.bottom - gap - 8;
  const spaceAbove = anchor.top - gap - 8;
  const openUp = spaceBelow < 220 && spaceAbove > spaceBelow;
  const maxH = Math.min(360, Math.max(160, openUp ? spaceAbove : spaceBelow));
  const top = openUp ? Math.max(8, anchor.top - gap - maxH) : anchor.bottom + gap;

  return { top, left, width, maxH, openUp };
}

export default function ProviderPicker({
  providers,
  value,
  onChange,
  compact = false,
  className = "",
}: {
  providers: ProviderMeta[];
  value: string;
  onChange: (id: string) => void;
  compact?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pos, setPos] = useState<MenuPos | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  const current = providers.find((p) => p.id === value);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? providers.filter((p) => `${p.name} ${p.id}`.toLowerCase().includes(q)) : providers;
  }, [providers, query]);

  const updatePos = () => {
    const el = btnRef.current;
    if (!el) return;
    setPos(placeMenu(el.getBoundingClientRect()));
  };

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    updatePos();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const t = event.target as Node;
      if (rootRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      setOpen(false);
      setQuery("");
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        setQuery("");
      }
    };
    const onReposition = () => updatePos();
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open]);

  const menu =
    open &&
    pos &&
    typeof document !== "undefined" &&
    createPortal(
      <div
        ref={menuRef}
        style={{
          position: "fixed",
          top: pos.top,
          left: pos.left,
          width: pos.width,
          maxHeight: pos.maxH,
          zIndex: 9999,
        }}
        className="flex flex-col overflow-hidden rounded-2xl border border-[var(--mg-border)] bg-[var(--mg-surface)] shadow-[0_18px_50px_rgba(0,0,0,.28)]"
      >
        <div className="shrink-0 border-b border-[var(--mg-border)] p-2">
          <div className="relative">
            <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--mg-muted)]" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search providers…"
              className="w-full rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)] py-2 pl-8 pr-3 text-[11px] text-[var(--mg-text)] outline-none focus:border-[var(--mg-accent)]"
            />
          </div>
        </div>
        <div
          role="listbox"
          aria-label="Connected providers"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5"
          onWheel={(e) => e.stopPropagation()}
        >
          {filtered.length ? (
            filtered.map((provider) => (
              <button
                key={provider.id}
                type="button"
                role="option"
                aria-selected={provider.id === value}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(provider.id);
                  setOpen(false);
                  setQuery("");
                }}
                className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                  provider.id === value
                    ? "bg-[var(--mg-accent)]/10 text-[var(--mg-text)]"
                    : "text-[var(--mg-muted)] hover:bg-[var(--mg-surface-2)] hover:text-[var(--mg-text)]"
                }`}
              >
                <BrandIcon providerId={provider.id} size={21} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11px] font-semibold">{provider.name}</span>
                  <span className="block truncate text-[9px] text-[var(--mg-muted)]">
                    {provider.suggestedModels[0] || provider.baseUrl || "Custom model endpoint"}
                  </span>
                </span>
                {provider.id === value && <Check size={14} className="shrink-0 text-[var(--mg-accent)]" />}
              </button>
            ))
          ) : (
            <p className="px-3 py-6 text-center text-[11px] text-[var(--mg-muted)]">No providers match your search.</p>
          )}
        </div>
        <div className="shrink-0 border-t border-[var(--mg-border)] px-3 py-2 text-[9px] text-[var(--mg-muted)]">
          Only connected and enabled providers appear here.
        </div>
      </div>,
      document.body,
    );

  return (
    <div ref={rootRef} className={`relative z-30 min-w-0 ${className}`}>
      <button
        ref={btnRef}
        type="button"
        disabled={!providers.length}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          setOpen((v) => !v);
          setQuery("");
        }}
        className={`flex min-h-9 w-full min-w-0 items-center gap-2 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)] px-2.5 py-2 text-left text-[11px] text-[var(--mg-text)] outline-none transition hover:border-[var(--mg-accent)]/45 focus-visible:ring-2 focus-visible:ring-[var(--mg-accent)]/35 disabled:opacity-45 ${compact ? "justify-center" : ""}`}
      >
        <BrandIcon providerId={current?.id || value} size={19} />
        {!compact && <span className="min-w-0 flex-1 truncate">{current?.name || "Select provider"}</span>}
        <ChevronDown
          size={13}
          className={`shrink-0 text-[var(--mg-muted)] transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {menu}
    </div>
  );
}
