"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ModalPortal from "../ModalPortal";
import { Check, ChevronDown, X } from "lucide-react";

const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");
export { cx };

export function Btn({
  variant = "ghost", size = "md", className, children, ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" | "soft"; size?: "sm" | "md" }) {
  const v = {
    primary: "bg-nm-accent text-white hover:brightness-110 disabled:opacity-40",
    soft: "bg-[var(--mg-surface-2)] text-[var(--mg-text)] hover:bg-[rgb(var(--nm-line))] disabled:opacity-40",
    ghost: "text-[var(--mg-muted)] hover:text-[var(--mg-text)] hover:bg-[var(--mg-surface-2)] disabled:opacity-40",
    danger: "text-[var(--mg-accent-hot)] hover:bg-[var(--mg-surface-2)] disabled:opacity-40",
  }[variant];
  const s = size === "sm" ? "px-2 py-1 text-[12px] gap-1" : "px-3 py-1.5 text-[13px] gap-1.5";
  return (
    <button
      type="button"
      {...rest}
      className={cx("inline-flex items-center justify-center rounded-lg font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[var(--mg-accent)] disabled:cursor-not-allowed", v, s, className)}
    >
      {children}
    </button>
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cx("block", className)}>
      <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-[var(--mg-muted)]">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-[rgb(var(--nm-dim))]">{hint}</span>}
    </label>
  );
}

export const inputCls =
  "w-full rounded-lg border border-[var(--mg-border)] bg-[var(--mg-bg)] px-2.5 py-1.5 text-[13px] text-[var(--mg-text)] placeholder:text-[rgb(var(--nm-faint))] outline-none focus:border-[var(--mg-accent)]";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  return <input ref={ref} dir="auto" {...p} className={cx(inputCls, className)} />;
});
export const TextArea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(function TextArea({ className, ...p }, ref) {
  return <textarea ref={ref} dir="auto" {...p} className={cx(inputCls, "resize-y", className)} />;
});
type SelectOption = { value: string; label: React.ReactNode; disabled?: boolean; group?: string };
type SelectProps = Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "value" | "defaultValue" | "onChange"> & {
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (event: React.ChangeEvent<HTMLSelectElement>) => void;
};

function collectOptions(children: React.ReactNode): SelectOption[] {
  const out: SelectOption[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    const el = child as React.ReactElement<any>;
    if (el.type === React.Fragment) { out.push(...collectOptions(el.props.children)); return; }
    if (el.type === "optgroup") {
      const group = String(el.props.label || "");
      React.Children.forEach(el.props.children, (nested) => {
        if (!React.isValidElement(nested) || nested.type !== "option") return;
        const opt = nested as React.ReactElement<any>;
        out.push({ value: String(opt.props.value ?? opt.props.children ?? ""), label: opt.props.children, disabled: !!opt.props.disabled, group });
      });
      return;
    }
    if (el.type === "option") out.push({ value: String(el.props.value ?? el.props.children ?? ""), label: el.props.children, disabled: !!el.props.disabled });
  });
  return out;
}

/** Premium, portal-rendered select used throughout the AI workspace. The menu
 * escapes scroll containers, so it never gets clipped by the resizable panel. */
export function Select({ className, children, value, defaultValue, onChange, disabled, id, name, "aria-label": ariaLabel, title }: SelectProps) {
  const options = useMemo(() => collectOptions(children), [children]);
  const current = String(value ?? defaultValue ?? "");
  const selected = options.find((o) => o.value === current);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const close = () => setOpen(false);
  const showMenu = () => {
    if (disabled || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const below = Math.max(0, window.innerHeight - rect.bottom - 16);
    const above = Math.max(0, rect.top - 16);
    const placeAbove = below < 190 && above > below;
    const available = placeAbove ? above : below;
    const maxHeight = Math.max(96, Math.min(320, available - 4));
    const rawTop = placeAbove ? rect.top - maxHeight - 6 : rect.bottom + 6;
    const top = Math.max(8, Math.min(rawTop, window.innerHeight - maxHeight - 8));
    setPos({ top, left: Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8)), width: rect.width, maxHeight });
    const idx = Math.max(0, options.findIndex((o) => o.value === current && !o.disabled));
    setActiveIndex(idx);
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!triggerRef.current?.contains(target) && !menuRef.current?.contains(target)) close();
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); close(); triggerRef.current?.focus(); } };
    const onViewport = () => {
      if (!triggerRef.current) return;
      const r = triggerRef.current.getBoundingClientRect();
      // Keep the menu attached to its trigger while its scroll container moves.
      // Close it when the trigger leaves the visible viewport instead of leaving
      // a detached menu floating over unrelated content.
      if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) {
        close();
        return;
      }
      const below = Math.max(0, window.innerHeight - r.bottom - 16);
      const above = Math.max(0, r.top - 16);
      const placeAbove = below < 190 && above > below;
      const available = placeAbove ? above : below;
      const maxHeight = Math.max(96, Math.min(320, available - 4));
      const rawTop = placeAbove ? r.top - maxHeight - 6 : r.bottom + 6;
      const top = Math.max(8, Math.min(rawTop, window.innerHeight - maxHeight - 8));
      setPos({ top, left: Math.max(8, Math.min(r.left, window.innerWidth - r.width - 8)), width: r.width, maxHeight });
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onViewport);
    window.addEventListener("scroll", onViewport, true);
    return () => { document.removeEventListener("pointerdown", onPointer, true); document.removeEventListener("keydown", onKey, true); window.removeEventListener("resize", onViewport); window.removeEventListener("scroll", onViewport, true); };
  }, [open]);

  useEffect(() => { if (open) optionRefs.current[activeIndex]?.focus(); }, [open, activeIndex]);

  const choose = (option: SelectOption) => {
    if (option.disabled) return;
    onChange?.({ target: { value: option.value, name } } as React.ChangeEvent<HTMLSelectElement>);
    close();
    triggerRef.current?.focus();
  };
  const move = (from: number, delta: number) => {
    if (!options.length) return;
    let i = from;
    for (let n = 0; n < options.length; n++) {
      i = (i + delta + options.length) % options.length;
      if (!options[i].disabled) { setActiveIndex(i); return; }
    }
  };

  return (
    <>
      <button ref={triggerRef} id={id} type="button" disabled={disabled} title={title} aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={open}
        onClick={() => open ? close() : showMenu()}
        onKeyDown={(e) => {
          if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); if (!open) showMenu(); else move(activeIndex, e.key === "ArrowUp" ? -1 : 1); }
          if (e.key === "Escape") close();
        }}
        className={cx("group flex min-h-[38px] w-full min-w-0 items-center justify-between gap-2 rounded-xl border border-[var(--mg-border)] bg-[linear-gradient(180deg,var(--mg-surface),var(--mg-bg))] px-3 py-2 text-start text-[13px] text-[var(--mg-text)] shadow-[inset_0_1px_0_rgba(255,255,255,.035)] outline-none transition-all hover:border-[rgb(var(--nm-accent)/.55)] focus-visible:border-[var(--mg-accent)] focus-visible:ring-2 focus-visible:ring-[rgb(var(--nm-accent)/.18)] disabled:cursor-not-allowed disabled:opacity-50", className)}>
        <span className={cx("min-w-0 flex-1 truncate", !selected && "text-[var(--mg-muted)]")}>{selected?.label ?? "Choose an option…"}</span>
        <ChevronDown size={14} className={cx("shrink-0 text-[var(--mg-muted)] transition-transform", open && "rotate-180 text-[var(--mg-accent)]")} />
      </button>
      {open && pos && typeof document !== "undefined" ? createPortal(
        <div ref={menuRef} role="listbox" aria-label={ariaLabel || "Options"} aria-activedescendant={undefined}
          className="fixed z-[1000] overflow-y-auto rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-2 shadow-[0_18px_55px_rgba(0,0,0,.55)] ring-1 ring-white/5 backdrop-blur-xl"
          style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}>
          {options.map((o, i) => {
            const prev = options[i - 1];
            const showGroup = !!o.group && o.group !== prev?.group;
            return <React.Fragment key={`${o.group || ""}:${o.value}:${i}`}>
              {showGroup && <div className="px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[.12em] text-[var(--mg-muted)]">{o.group}</div>}
              <button ref={(el) => { optionRefs.current[i] = el; }} type="button" role="option" aria-selected={o.value === current} disabled={o.disabled}
                onMouseEnter={() => setActiveIndex(i)} onClick={() => choose(o)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") { e.preventDefault(); move(i, 1); }
                  else if (e.key === "ArrowUp") { e.preventDefault(); move(i, -1); }
                  else if (e.key === "Home") { e.preventDefault(); const first = options.findIndex((x) => !x.disabled); if (first >= 0) setActiveIndex(first); }
                  else if (e.key === "End") { e.preventDefault(); const last = options.map((x, n) => !x.disabled ? n : -1).filter((n) => n >= 0).at(-1); if (last !== undefined) setActiveIndex(last); }
                  else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(o); }
                  else if (e.key === "Escape") { e.preventDefault(); close(); triggerRef.current?.focus(); }
                }}
                className={cx("my-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2.5 text-left text-[12.5px] transition-colors outline-none", o.value === current ? "bg-[rgb(var(--nm-accent)/.16)] text-[var(--mg-text)]" : "text-[var(--mg-muted)] hover:bg-[var(--mg-surface-2)] hover:text-[var(--mg-text)]", i === activeIndex && "ring-1 ring-[rgb(var(--nm-accent)/.35)]", o.disabled && "cursor-not-allowed opacity-35")}>
                <span className="min-w-0 flex-1 break-words">{o.label}</span>
                {o.value === current && <Check size={13} className="shrink-0 text-[var(--mg-accent)]" />}
              </button>
            </React.Fragment>;
          })}
        </div>, document.body
      ) : null}
    </>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  const flip = () => onChange(!checked);
  return (
    <div className="flex items-start gap-2.5 py-1">
      <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={flip}
        className={cx("relative mt-0.5 h-[18px] w-8 shrink-0 rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[var(--mg-accent)]", checked ? "bg-[var(--mg-accent)]" : "bg-[rgb(var(--nm-line))]")}>
        <span className={cx("absolute top-0.5 h-[14px] w-[14px] rounded-full bg-white transition-all", checked ? "left-[16px]" : "left-0.5")} />
      </button>
      <button type="button" onClick={flip} className="min-w-0 flex-1 text-start text-[13px] text-[var(--mg-text)] outline-none focus-visible:underline">
        {label}
        {hint && <span className="mt-0.5 block text-[11px] text-[rgb(var(--nm-dim))]">{hint}</span>}
      </button>
    </div>
  );
}

export function Chip({ children, tone = "neutral", title }: { children: React.ReactNode; tone?: "neutral" | "ok" | "warn" | "bad" | "accent"; title?: string }) {
  const t = {
    neutral: "bg-[var(--mg-surface-2)] text-[var(--mg-muted)]",
    ok: "bg-emerald-500/15 text-emerald-400",
    warn: "bg-amber-500/15 text-amber-400",
    bad: "bg-red-500/15 text-red-400",
    accent: "bg-[rgb(var(--nm-accent)/0.15)] text-[var(--mg-accent-hot)]",
  }[tone];
  return <span title={title} className={cx("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium", t)}>{children}</span>;
}

export function Spinner({ size = 14 }: { size?: number }) {
  return <span aria-hidden className="inline-block animate-spin rounded-full border-2 border-current border-t-transparent" style={{ width: size, height: size }} />;
}

/** Preferred mount point for AI Assistant dialogs (below the tab strip). */
export const AI_MODAL_ROOT_SELECTOR = "[data-ai-modal-root]";

function resolveAiModalHost(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  return (
    (document.querySelector(AI_MODAL_ROOT_SELECTOR) as HTMLElement | null) ||
    (document.querySelector("aside.mg-ai.mg-panel") as HTMLElement | null)
  );
}

/**
 * Shared AI Assistant modal shell: centered over the AI panel body (not the tab
 * strip), with a full-panel-body dimmed backdrop. All AI-scoped dialogs should
 * render through this layer so layout and stacking stay consistent.
 */
export function AiModalLayer({
  onClose,
  children,
  className,
  closeOnBackdrop = true,
}: {
  onClose?: () => void;
  children: React.ReactNode;
  className?: string;
  closeOnBackdrop?: boolean;
}) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onCloseRef.current?.(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  const host = resolveAiModalHost();
  const node = (
    <div
      data-ai-modal-layer=""
      className={cx(
        "absolute inset-0 z-[2147483000] flex items-center justify-center bg-black/55 p-3 backdrop-blur-[2px] sm:p-4",
        className,
      )}
      onMouseDown={(e) => {
        if (closeOnBackdrop && onClose && e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </div>
  );
  if (typeof document === "undefined") return null;
  if (host) return createPortal(node, host);
  // Fallback only when the AI panel is not mounted (should not happen for AI dialogs).
  return <ModalPortal>{node}</ModalPortal>;
}

export function Modal({ title, onClose, children, wide, footer, contained = true, compact = false }: {
  title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; footer?: React.ReactNode; compact?: boolean;
  /**
   * When true (default for AI workspace dialogs), center inside the AI study-
   * assistant body below the tab strip. Set false only for rare full-app cases.
   */
  contained?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Keep the latest close handler without restarting the focus-management effect.
  // Inline onClose callbacks change identity on every keystroke; depending on
  // them here caused cleanup to restore focus to the previously active element.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onCloseRef.current(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); prev?.focus?.(); };
  }, []);
  const panel = (
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
      className={cx(
        "flex w-full flex-col overflow-hidden border border-[var(--mg-border)] bg-[var(--mg-surface)] text-[var(--mg-text)] shadow-[0_28px_90px_rgba(0,0,0,.42)] outline-none",
        compact ? "rounded-xl" : "rounded-2xl",
        compact
          ? (contained ? "max-h-[min(76%,300px)] max-w-[min(100%,20rem)]" : "max-h-[76vh] max-w-[20rem]")
          : (contained
            ? (wide ? "max-h-[min(88%,640px)] max-w-[min(100%,36rem)]" : "max-h-[min(88%,560px)] max-w-[min(100%,26rem)]")
            : (wide ? "max-h-[88vh] max-w-4xl" : "max-h-[88vh] max-w-md")),
      )}
    >
      <div className={cx("flex items-center justify-between border-b border-[var(--mg-border)]", compact ? "px-3 py-2.5" : "px-4 py-3")}>
        <h2 className={cx("font-semibold text-[var(--mg-text)]", compact ? "text-[13px]" : "text-[14px]")}>{title}</h2>
        {!compact && <Btn size="sm" onClick={onClose} aria-label="Close"><X size={15} /></Btn>}
      </div>
      <div className={cx("min-h-0 flex-1 overflow-y-auto", compact ? "px-3 py-3" : "p-4")}>{children}</div>
      {footer && <div className={cx("flex items-center justify-end gap-2 border-t border-[var(--mg-border)]", compact ? "px-3 py-2.5" : "px-4 py-3")}>{footer}</div>}
    </div>
  );
  if (typeof document === "undefined") return null;
  if (contained) {
    return <AiModalLayer onClose={onClose}>{panel}</AiModalLayer>;
  }
  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[2147483000] flex items-center justify-center bg-black/60 p-4"
        onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      >
        {panel}
      </div>
    </ModalPortal>
  );
}

/** Alias: always panel-contained. Prefer this for AI Assistant dialogs. */
export function AiModal(props: Omit<React.ComponentProps<typeof Modal>, "contained">) {
  return <Modal {...props} contained />;
}

export function Empty({ icon, title, children }: { icon?: React.ReactNode; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      {icon && <div className="text-[rgb(var(--nm-faint))]">{icon}</div>}
      <div className="text-[13px] font-medium text-[var(--mg-text)]">{title}</div>
      {children && <div className="max-w-[300px] text-[12px] leading-relaxed text-[var(--mg-muted)]">{children}</div>}
    </div>
  );
}
