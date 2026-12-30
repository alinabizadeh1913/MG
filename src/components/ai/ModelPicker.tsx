"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Loader2, Search } from "lucide-react";
import { BrandIcon } from "./BrandIcon";
import type { ModelHealthStatus } from "@/ai/client";

type MenuPos = { top: number; left: number; width: number; maxH: number };

function placeMenu(anchor: DOMRect): MenuPos {
  const gap = 6;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(Math.max(anchor.width, 280), Math.min(400, vw - 16));
  let left = anchor.right - width;
  if (left < 8) left = 8;
  if (left + width > vw - 8) left = Math.max(8, vw - 8 - width);

  const spaceBelow = vh - anchor.bottom - gap - 8;
  const spaceAbove = anchor.top - gap - 8;
  const openUp = spaceBelow < 220 && spaceAbove > spaceBelow;
  const maxH = Math.min(420, Math.max(160, openUp ? spaceAbove : spaceBelow));
  const top = openUp ? Math.max(8, anchor.top - gap - maxH) : anchor.bottom + gap;

  return { top, left, width, maxH };
}

const RANK: Record<ModelHealthStatus | "unset", number> = {
  ok: 0,
  listed: 1,
  unknown: 2,
  unset: 3,
  blocked: 4,
  unavailable: 5,
};

function statusOf(
  id: string,
  health?: Record<string, { status: ModelHealthStatus }>,
): ModelHealthStatus | "unset" {
  const h = health?.[id]?.status;
  return h || "unset";
}

function StatusBadge({ status }: { status: ModelHealthStatus | "unset" }) {
  if (status === "ok") {
    return (
      <span className="shrink-0 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
        Works
      </span>
    );
  }
  if (status === "listed") {
    return (
      <span className="shrink-0 rounded-full bg-sky-500/12 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-sky-700 dark:text-sky-300">
        Listed
      </span>
    );
  }
  if (status === "unavailable") {
    return (
      <span className="shrink-0 rounded-full bg-rose-500/12 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-rose-600 dark:text-rose-400">
        No access
      </span>
    );
  }
  if (status === "blocked") {
    return (
      <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
        Blocked
      </span>
    );
  }
  if (status === "unknown") {
    return (
      <span className="shrink-0 rounded-full bg-[var(--mg-surface-2)] px-1.5 py-0.5 text-[9px] font-medium text-[var(--mg-muted)]">
        Unverified
      </span>
    );
  }
  return null;
}

export default function ModelPicker({
  providerId,
  value,
  options,
  onChange,
  placeholder = "Select a model",
  disabled = false,
  className = "",
  health,
  probing = false,
  onOpenProbe,
}: {
  providerId: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** Reachability map from probeModels / live traffic */
  health?: Record<string, { status: ModelHealthStatus; detail?: string | null }>;
  probing?: boolean;
  /** Called when the menu opens so the parent can probe */
  onOpenProbe?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pos, setPos] = useState<MenuPos | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  const sorted = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = q ? options.filter((item) => item.toLowerCase().includes(q)) : options.slice();
    return base.sort((a, b) => {
      const ra = RANK[statusOf(a, health)];
      const rb = RANK[statusOf(b, health)];
      if (ra !== rb) return ra - rb;
      return a.localeCompare(b);
    });
  }, [options, query, health]);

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
    onOpenProbe?.();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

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
    !disabled &&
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
              placeholder="Search models…"
              className="w-full rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)] py-2 pl-8 pr-3 text-[11px] text-[var(--mg-text)] outline-none focus:border-[var(--mg-accent)]"
            />
          </div>
          {probing && (
            <div className="mt-1.5 flex items-center gap-1.5 px-1 text-[10px] text-[var(--mg-muted)]">
              <Loader2 size={11} className="animate-spin" />
              Checking provider catalogue · no generation tokens…
            </div>
          )}
        </div>
        <div
          role="listbox"
          aria-label="Available models"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5"
          onWheel={(e) => e.stopPropagation()}
        >
          {sorted.length ? (
            sorted.map((item) => {
              const st = statusOf(item, health);
              return (
                <button
                  type="button"
                  role="option"
                  aria-selected={item === value}
                  key={item}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onChange(item);
                    setOpen(false);
                    setQuery("");
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                    item === value
                      ? "bg-[var(--mg-accent)]/10 text-[var(--mg-text)]"
                      : st === "unavailable" || st === "blocked"
                        ? "text-[var(--mg-muted)] opacity-75 hover:bg-[var(--mg-surface-2)]"
                        : "text-[var(--mg-muted)] hover:bg-[var(--mg-surface-2)] hover:text-[var(--mg-text)]"
                  }`}
                >
                  <BrandIcon providerId={providerId} model={item} size={19} />
                  <span className="min-w-0 flex-1 break-all text-[11px]">{item}</span>
                  <StatusBadge status={st} />
                  {item === value && <Check size={14} className="shrink-0 text-[var(--mg-accent)]" />}
                </button>
              );
            })
          ) : (
            <p className="px-3 py-6 text-center text-[11px] text-[var(--mg-muted)]">No models match your search.</p>
          )}
        </div>
        <div className="shrink-0 border-t border-[var(--mg-border)] px-3 py-2 text-[9px] text-[var(--mg-muted)]">
          {probing ? "Refreshing model list…" : `${sorted.length} model${sorted.length === 1 ? "" : "s"}`}
          {" · "}Works = a real successful reply · Listed = provider catalogue only
        </div>
      </div>,
      document.body,
    );

  return (
    <div ref={rootRef} className={`relative z-30 min-w-0 ${className}`}>
      <button
        ref={btnRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          setOpen((v) => !v);
          setQuery("");
        }}
        className="flex min-h-9 w-full min-w-0 items-center gap-2 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)] px-2.5 py-2 text-left text-[11px] text-[var(--mg-text)] outline-none transition hover:border-[var(--mg-accent)]/45 focus-visible:ring-2 focus-visible:ring-[var(--mg-accent)]/35 disabled:cursor-not-allowed disabled:opacity-45"
      >
        <BrandIcon providerId={providerId} model={value} size={19} />
        <span className="min-w-0 flex-1 truncate">{value || placeholder}</span>
        {value && health?.[value] && <StatusBadge status={health[value].status} />}
        <ChevronDown
          size={13}
          className={`shrink-0 text-[var(--mg-muted)] transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {menu}
    </div>
  );
}
