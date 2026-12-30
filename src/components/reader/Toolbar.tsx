"use client";

import React, { useState, useRef, useEffect, useLayoutEffect } from "react";
import { createPortal } from "react-dom";

/** Fullscreen only paints descendants of the fullscreen element — body portals are invisible there. */
function getMenuPortalRoot(): HTMLElement {
  return (document.fullscreenElement as HTMLElement | null) || document.body;
}

import {
  PenTool,
  Eraser,
  Highlighter,
  Square,
  Circle,
  Minus,
  MoveUpRight,
  Trash2,
  ChevronDown,
  MousePointer2,
  Crop,
  Undo2,
  Redo2,
  Type,
  Bold,
  Italic,
  Underline,
  LayoutPanelTop,
  PanelTop,
  PanelBottom,
  Move,
  GripVertical,
  Check,
} from "lucide-react";
import { useTool, DEFAULT_COLORS, ToolType } from "@/providers/ToolProvider";
import ColorPicker from "./ColorPicker";
import {
  useToolbarLayout,
  type ToolbarPlacement,
} from "@/providers/ToolbarLayoutProvider";
import { TEXT_SIZES } from "./inkTextBlock";
import type { SideDensity } from "./SideRail";

interface ToolbarProps {
  onClearCurrentPage: () => void;
  onClearAllPages: () => void;
  hasText?: boolean;
  /** vertical = narrow column (used above the page tools) */
  orientation?: "horizontal" | "vertical";
  /** which way dropdown menus open */
  menuDir?: "down" | "up" | "left";
  /** open horizontally-aligned menus towards the left edge (toolbar is near the right edge) */
  menuAlignEnd?: boolean;
  /** floating bar inside a page → stronger shadow */
  floating?: boolean;
  /** when given, a drag grip is shown (free mode) */
  dragHandleProps?: React.HTMLAttributes<HTMLDivElement>;
}

const PLACEMENT_OPTIONS: {
  id: ToolbarPlacement;
  icon: React.ElementType;
  label: string;
  hint: string;
}[] = [
  { id: "header", icon: PanelTop, label: "Top bar", hint: "Default place" },
  {
    id: "bottom",
    icon: PanelBottom,
    label: "Bottom center",
    hint: "Floating inside the page",
  },
  { id: "free", icon: Move, label: "Free", hint: "Drag it anywhere" },
];

interface ToolItem {
  id: ToolType;
  icon: React.ElementType;
  label: string;
  disabled?: boolean;
  tooltip?: string;
}

const COLOR_TOOLS: ToolType[] = [
  "select",
  "pen",
  "highlighter",
  "rectangle",
  "circle",
  "line",
  "arrow",
  "text",
];

export default function Toolbar({
  onClearCurrentPage,
  onClearAllPages,
  hasText = true,
  orientation = "horizontal",
  menuDir = "down",
  menuAlignEnd = false,
  floating = false,
  dragHandleProps,
}: ToolbarProps) {
  const v = orientation === "vertical";
  const { placement, setPlacement } = useToolbarLayout();
  const {
    tool,
    setTool,
    color,
    setColor,
    customColor,
    updateCustomColor,
    size,
    setSize,
    textSize,
    textBold,
    textItalic,
    textUnderline,
    setTextStyle,
  } = useTool();
  const isText = tool === "text";

  const [isDeleteMenuOpen, setIsDeleteMenuOpen] = useState(false);
  const [isSizeMenuOpen, setIsSizeMenuOpen] = useState(false);
  const [isShapeMenuOpen, setIsShapeMenuOpen] = useState(false);
  const [isLayoutMenuOpen, setIsLayoutMenuOpen] = useState(false);
  const [isColorExpanded, setIsColorExpanded] = useState(false);
  const [density, setDensity] = useState<SideDensity>("full");

  const rootRef = useRef<HTMLDivElement>(null);
  const layoutTriggerRef = useRef<HTMLDivElement>(null);
  const layoutMenuRef = useRef<HTMLDivElement>(null);
  const deleteTriggerRef = useRef<HTMLDivElement>(null);
  const deleteMenuRef = useRef<HTMLDivElement>(null);
  const sizeTriggerRef = useRef<HTMLDivElement>(null);
  const sizeMenuRef = useRef<HTMLDivElement>(null);
  const shapeTriggerRef = useRef<HTMLDivElement>(null);
  const shapeMenuRef = useRef<HTMLDivElement>(null);
  const colorMenuRef = useRef<HTMLDivElement>(null);

  const sizes = Array.from({ length: 15 }, (_, i) => 8 + i * 2);

  // Pick up density from SideRail (or fall back to viewport height).
  useLayoutEffect(() => {
    if (!v) {
      setDensity("full");
      return;
    }
    const read = () => {
      const host = rootRef.current?.closest("[data-side-density]") as
        | HTMLElement
        | null;
      const d = host?.dataset.sideDensity as SideDensity | undefined;
      if (d === "full" || d === "compact" || d === "minimal") {
        setDensity(d);
        return;
      }
      const h = window.innerHeight;
      setDensity(h < 560 ? "minimal" : h < 720 ? "compact" : "full");
    };
    read();
    window.addEventListener("resize", read);
    const host = rootRef.current?.closest("[data-side-density]");
    const mo = host
      ? new MutationObserver(read)
      : null;
    if (host && mo)
      mo.observe(host, { attributes: true, attributeFilter: ["data-side-density"] });
    return () => {
      window.removeEventListener("resize", read);
      mo?.disconnect();
    };
  }, [v]);

  // Compact / minimal → colors start collapsed; expand on demand.
  const colorsCollapsed = v && density !== "full" && !isColorExpanded;

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      const inside = (el: HTMLElement | null) => !!(el && el.contains(target));
      if (!inside(deleteTriggerRef.current) && !inside(deleteMenuRef.current))
        setIsDeleteMenuOpen(false);
      if (!inside(sizeTriggerRef.current) && !inside(sizeMenuRef.current))
        setIsSizeMenuOpen(false);
      if (!inside(shapeTriggerRef.current) && !inside(shapeMenuRef.current))
        setIsShapeMenuOpen(false);
      if (!inside(layoutTriggerRef.current) && !inside(layoutMenuRef.current))
        setIsLayoutMenuOpen(false);
      if (colorMenuRef.current && !colorMenuRef.current.contains(target))
        setIsColorExpanded(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (!hasText && tool === "highlighter") setTool("pen");
  }, [hasText, tool, setTool]);

  // Tightness based on density
  const tight = v && density !== "full";
  const minimal = v && density === "minimal";

  const baseTools: ToolItem[] = [
    { id: "clip", icon: Crop, label: "Snip region (S)" },
    { id: "select", icon: MousePointer2, label: "Select / Move (V)" },
    { id: "pen", icon: PenTool, label: "Pen (P)" },
    {
      id: "highlighter",
      icon: Highlighter,
      label: "Highlighter (H)",
      disabled: !hasText,
      tooltip: "Highlighter requires text in PDF",
    },
    { id: "eraser", icon: Eraser, label: "Eraser (E)" },
    { id: "text", icon: Type, label: "Text (T)" },
  ];

  const shapeTools: ToolItem[] = [
    { id: "rectangle", icon: Square, label: "Rectangle" },
    { id: "circle", icon: Circle, label: "Ellipse" },
    { id: "line", icon: Minus, label: "Line" },
    { id: "arrow", icon: MoveUpRight, label: "Arrow" },
  ];

  const activeShape = shapeTools.find((t) => t.id === tool);
  const ActiveShapeIcon = activeShape ? activeShape.icon : Square;
  const showColors = COLOR_TOOLS.includes(tool);

  // ── orientation / placement helpers ──────────────────────────────────────
  const ico = minimal ? 15 : v ? 16 : 17;
  const pad = minimal ? "p-[4px]" : v ? "p-[5px]" : "p-[7px]";
  const gapV = minimal ? "gap-1" : tight ? "gap-1" : "gap-1.5";
  const secPy = minimal ? "py-1" : tight ? "py-1" : "py-1.5";
  const pickerPlacement: "left" | "bottom" | "top" =
    menuDir === "left" ? "left" : menuDir === "up" ? "top" : "bottom";
  /** Tooltip direction follows the toolbar's current dock. */
  const tipDir =
    menuDir === "left" ? "" : menuDir === "up" ? "mg-tip-up" : "mg-tip-down";
  const tipCls = `mg-tip ${tipDir}`.trim();

  /** classes that place a dropdown next to its trigger, whatever the direction (legacy absolute) */
  const menuPos = (h: "start" | "center" | "end") => {
    if (menuDir === "left")
      return `right-full mr-2 ${h === "end" ? "bottom-0" : "top-0"}`;
    const vert = menuDir === "up" ? "bottom-full mb-2" : "top-full mt-2";
    const eff = menuAlignEnd ? "end" : h;
    const horiz =
      eff === "center"
        ? "left-1/2 -translate-x-1/2"
        : eff === "end"
          ? "right-0"
          : "left-0";
    return `${vert} ${horiz}`;
  };

  /** Fixed position for portaled menus so they never get clipped by overflow:hidden ancestors */
  const getFixedMenuStyle = (
    triggerEl: HTMLElement | null,
    align: "start" | "center" | "end" = "start",
  ): React.CSSProperties => {
    if (!triggerEl) return { display: "none" };
    const rect = triggerEl.getBoundingClientRect();
    const gap = 8;
    let top = 0;
    let left = 0;

    if (menuDir === "left") {
      // open to the left of the trigger
      left = rect.left - gap; // will adjust with transform or after measure
      top = align === "end" ? rect.bottom : rect.top;
      return {
        position: "fixed",
        top,
        left,
        transform: "translateX(-100%)",
        zIndex: 99999,
      };
    }

    if (menuDir === "up") {
      top = rect.top - gap;
      left =
        align === "center"
          ? rect.left + rect.width / 2
          : align === "end"
            ? rect.right
            : rect.left;
      return {
        position: "fixed",
        top,
        left,
        transform:
          align === "center"
            ? "translate(-50%, -100%)"
            : align === "end"
              ? "translate(-100%, -100%)"
              : "translateY(-100%)",
        zIndex: 99999,
      };
    }

    // down (default)
    top = rect.bottom + gap;
    left =
      align === "center"
        ? rect.left + rect.width / 2
        : align === "end"
          ? rect.right
          : rect.left;
    return {
      position: "fixed",
      top,
      left,
      transform:
        align === "center"
          ? "translateX(-50%)"
          : align === "end"
            ? "translateX(-100%)"
            : undefined,
      zIndex: 99999,
    };
  };

  const activeCls =
    "bg-nm-accent/15 text-nm-hot shadow-[inset_0_0_0_1px_rgb(var(--nm-accent)/0.45)]";

  // Horizontal toolbar spacing.
  const sec = {
    tools: v
      ? `grid grid-cols-2 ${gapV} place-items-center w-full pb-1 border-b border-nm-edge`
      : "flex items-center gap-0.5 pr-1 border-r border-nm-edge shrink-0",
    undo: v
      ? `grid grid-cols-2 ${gapV} place-items-center w-full ${secPy} border-b border-nm-edge`
      : "flex items-center gap-0.5 px-1 border-r border-nm-edge shrink-0",
    colors: v
      ? colorsCollapsed
        ? `relative flex justify-center items-center w-full ${secPy} border-b border-nm-edge`
        : `grid grid-cols-2 gap-x-1.5 gap-y-1.5 place-items-center w-full ${secPy} border-b border-nm-edge`
      : "hidden md:flex items-center gap-1.5 px-1.5 border-r border-nm-edge shrink-0",
    text: v
      ? `relative grid grid-cols-2 ${gapV} place-items-center w-full ${secPy} border-b border-nm-edge`
      : "relative flex items-center gap-0.5 px-1 border-r border-nm-edge shrink-0",
    size: v
      ? `relative flex justify-center items-center w-full ${secPy} border-b border-nm-edge`
      : "relative px-1 border-r border-nm-edge shrink-0",
    layout: v
      ? "relative flex items-center justify-center"
      : "relative px-1 border-r border-nm-edge shrink-0",
    del: v
      ? "relative flex items-center justify-center"
      : "relative pl-1 shrink-0",
  };

  const layoutBtn = (
    <div className={sec.layout} ref={layoutTriggerRef}>
      <button
        onClick={() => {
          setIsLayoutMenuOpen((o) => !o);
          setIsDeleteMenuOpen(false);
          setIsSizeMenuOpen(false);
          setIsShapeMenuOpen(false);
        }}
        data-tip={"Toolbar position"}
        className={`${tipCls} flex items-center gap-1 ${v ? "p-[5px]" : "p-[5px]"} rounded-xl transition-colors duration-150 ${
          isLayoutMenuOpen
            ? "bg-nm-raise text-nm-text"
            : "text-nm-muted hover:text-nm-text hover:bg-nm-raise"
        }`}
      >
        <LayoutPanelTop size={16} />
        {!v && (
          <ChevronDown
            size={10}
            className={`transition-transform duration-300 ${
              isLayoutMenuOpen ? "rotate-180" : ""
            }`}
          />
        )}
      </button>

      {isLayoutMenuOpen &&
        createPortal(
          <div
            ref={layoutMenuRef}
            className="w-56 bg-nm-panel border border-nm-edge rounded-xl border-nm-edge-strong shadow-nm-float flex flex-col p-1.5 animate-in fade-in zoom-in-95 duration-150"
            style={getFixedMenuStyle(layoutTriggerRef.current, "end")}
          >
            <div className="px-2.5 pt-1 pb-1.5 text-[10px] font-bold uppercase tracking-[0.1em] text-nm-dim">
              Toolbar position
            </div>
            {PLACEMENT_OPTIONS.map((o) => (
              <button
                key={o.id}
                onClick={() => {
                  setPlacement(o.id);
                  setIsLayoutMenuOpen(false);
                }}
                className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                  placement === o.id
                    ? "bg-nm-accent/15 text-nm-accent"
                    : "text-nm-muted hover:text-nm-text hover:bg-nm-raise"
                }`}
              >
                <o.icon size={16} className="shrink-0" />
                <span className="flex flex-col min-w-0 flex-1">
                  <span className="text-sm font-medium leading-tight">
                    {o.label}
                  </span>
                  <span className="text-[10px] opacity-60 leading-tight">
                    {o.hint}
                  </span>
                </span>
                {placement === o.id && <Check size={14} className="shrink-0" />}
              </button>
            ))}
          </div>,
          getMenuPortalRoot(),
        )}
    </div>
  );

  // Side mode: show both clear actions as adjacent buttons (no nested menu).
  // Other placements keep the compact trash + dropdown.
  const deleteBtn = v ? (
    <div className="grid grid-cols-2 gap-1.5 place-items-center w-full">
      <button
        onClick={onClearCurrentPage}
        data-tip={"Clear current page\nDelete"}
        className={`${tipCls} flex items-center justify-center p-[5px] rounded-xl text-nm-muted hover:text-nm-text hover:bg-nm-raise transition-colors duration-150`}
      >
        <Square size={16} />
      </button>
      <button
        onClick={onClearAllPages}
        data-tip={"Clear all pages\nCtrl+Shift+Delete"}
        className={`${tipCls} flex items-center justify-center p-[5px] rounded-xl text-nm-muted hover:text-rose-400 hover:bg-rose-500/10 transition-colors duration-150`}
      >
        <Trash2 size={16} />
      </button>
    </div>
  ) : (
    <div className={sec.del} ref={deleteTriggerRef}>
      <button
        onClick={() => {
          setIsDeleteMenuOpen((o) => !o);
          setIsLayoutMenuOpen(false);
          setIsSizeMenuOpen(false);
          setIsShapeMenuOpen(false);
        }}
        data-tip={"Clear options"}
        className={`${tipCls} flex items-center gap-1 p-[5px] rounded-xl transition-colors duration-150 ${
          isDeleteMenuOpen
            ? "bg-rose-500/20 text-rose-400"
            : "text-nm-muted hover:text-rose-400 hover:bg-rose-500/10"
        }`}
      >
        <Trash2 size={16} />
        <ChevronDown
          size={10}
          className={`transition-transform duration-300 ${
            isDeleteMenuOpen ? "rotate-180" : ""
          }`}
        />
      </button>

      {isDeleteMenuOpen &&
        createPortal(
          <div
            ref={deleteMenuRef}
            className="w-52 bg-nm-panel border border-nm-edge rounded-xl border-nm-edge-strong shadow-nm-float overflow-hidden flex flex-col p-1.5 animate-in fade-in zoom-in-95 duration-150"
            style={getFixedMenuStyle(deleteTriggerRef.current, "end")}
          >
            <button
              onClick={() => {
                onClearCurrentPage();
                setIsDeleteMenuOpen(false);
              }}
              className="px-3 py-2.5 text-left text-sm font-medium text-nm-muted rounded-lg hover:text-nm-text hover:bg-nm-raise transition-colors flex items-center gap-2"
            >
              <Square size={16} className="opacity-70" />
              Clear Current Page
            </button>
            <button
              onClick={() => {
                onClearAllPages();
                setIsDeleteMenuOpen(false);
              }}
              className="px-3 py-2.5 text-left text-sm font-medium text-rose-400 rounded-lg hover:bg-rose-500/10 transition-colors flex items-center gap-2"
            >
              <Trash2 size={16} className="opacity-70" />
              Clear All Pages
            </button>
          </div>,
          getMenuPortalRoot(),
        )}
    </div>
  );

  return (
    <div
      ref={rootRef}
      data-ink-toolbar="1"
      data-density={density}
      className={`mg-theme-border relative z-[100] flex rounded-2xl bg-nm-panel border border-nm-edge ${
        v
          ? `flex-col items-center w-full ${minimal ? "gap-1 p-1" : "gap-1.5 p-1.5"}`
          : "items-center shrink-0 gap-1.5 p-1.5 max-w-full overflow-visible"
      } ${floating || v ? "shadow-nm-float" : ""} ${
        isDeleteMenuOpen || isSizeMenuOpen || isShapeMenuOpen || isLayoutMenuOpen || isColorExpanded
          ? "z-[500]"
          : ""
      }`}
    >
      {dragHandleProps && (
        <div
          {...dragHandleProps}
          data-tip={"Drag to move"}
          className={`${tipCls} flex items-center justify-center self-stretch px-0.5 mr-0.5 border-r border-nm-edge cursor-grab active:cursor-grabbing text-nm-dim hover:text-nm-text transition-colors shrink-0`}
          style={{ touchAction: "none", ...dragHandleProps.style }}
        >
          <GripVertical size={16} />
        </div>
      )}

      <div className={sec.tools}>
        {baseTools.map((t) => (
          <button
            key={t.id}
            onClick={() => setTool(t.id)}
            disabled={t.disabled}
            data-tip={t.disabled ? (t.tooltip ?? t.label) : t.label}
            className={`${tipCls} relative flex items-center justify-center ${pad} rounded-xl transition-colors duration-150 ${
              tool === t.id
                ? activeCls
                : t.disabled
                  ? "text-nm-faint cursor-not-allowed"
                  : "text-nm-muted hover:text-nm-text hover:bg-nm-raise"
            }`}
          >
            <t.icon size={ico} className="relative z-10" />
          </button>
        ))}

        <div className="relative" ref={shapeTriggerRef}>
          <button
            onClick={() => {
              setIsShapeMenuOpen((o) => !o);
              setIsLayoutMenuOpen(false);
              setIsDeleteMenuOpen(false);
              setIsSizeMenuOpen(false);
            }}
            data-tip={"Shapes"}
            className={`${tipCls} relative flex items-center justify-center ${pad} rounded-xl transition-colors duration-150 ${
              activeShape
                ? activeCls
                : "text-nm-muted hover:text-nm-text hover:bg-nm-raise"
            }`}
          >
            <ActiveShapeIcon size={ico} className="relative z-10" />
            {!v && (
              <ChevronDown
                size={10}
                className={`z-10 relative transition-transform duration-300 ${
                  isShapeMenuOpen ? "rotate-180" : ""
                }`}
              />
            )}
            {v && (
              <ChevronDown
                size={7}
                className={`z-10 absolute bottom-[2px] right-[2px] transition-transform duration-300 ${
                  isShapeMenuOpen ? "rotate-180" : ""
                }`}
              />
            )}
          </button>

          {isShapeMenuOpen &&
            createPortal(
              <div
                ref={shapeMenuRef}
                className="w-44 bg-nm-panel border border-nm-edge rounded-xl border-nm-edge-strong shadow-nm-float flex flex-col p-1.5 animate-in fade-in zoom-in-95 duration-150"
                style={getFixedMenuStyle(shapeTriggerRef.current, "start")}
              >
                {shapeTools.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => {
                      setTool(t.id);
                      setIsShapeMenuOpen(false);
                    }}
                    className={`flex items-center gap-2.5 px-3 py-2 text-sm rounded-lg transition-colors ${
                      tool === t.id
                        ? "bg-nm-accent/15 text-nm-accent"
                        : "text-nm-muted hover:text-nm-text hover:bg-nm-raise"
                    }`}
                  >
                    <t.icon size={16} />
                    <span className="font-medium">{t.label}</span>
                  </button>
                ))}
              </div>,
              getMenuPortalRoot(),
            )}
        </div>
      </div>

      <div className={sec.undo}>
        <button
          onClick={() => window.dispatchEvent(new Event("margyn-undo"))}
          data-tip={"Undo\nCtrl+Z"}
          className={`${tipCls} flex items-center justify-center ${pad} rounded-xl text-nm-muted hover:text-nm-text hover:bg-nm-raise transition-colors`}
        >
          <Undo2 size={ico} />
        </button>
        <button
          onClick={() => window.dispatchEvent(new Event("margyn-redo"))}
          data-tip={"Redo\nCtrl+Shift+Z"}
          className={`${tipCls} flex items-center justify-center ${pad} rounded-xl text-nm-muted hover:text-nm-text hover:bg-nm-raise transition-colors`}
        >
          <Redo2 size={ico} />
        </button>
      </div>

      {showColors && (
        <div className={sec.colors} ref={colorMenuRef}>
          {colorsCollapsed ? (
            // Compact: single active swatch → expands the palette on click
            <button
              type="button"
              data-tip={"Colors"}
              onClick={() => setIsColorExpanded(true)}
              className={`${tipCls} relative flex items-center justify-center p-1 rounded-xl hover:bg-nm-raise transition-colors`}
              aria-label="Expand colors"
            >
              <span
                className="w-5 h-5 rounded-full ring-2 ring-white/70 ring-offset-1 ring-offset-nm-deep shadow-sm"
                style={{
                  background:
                    color === customColor
                      ? "conic-gradient(from 0deg, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)"
                      : color,
                }}
              />
            </button>
          ) : (
            <>
              {DEFAULT_COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => {
                    setColor(c);
                    if (v && density !== "full") setIsColorExpanded(false);
                  }}
                  aria-label={`Color ${c}`}
                  className={`w-4 h-4 rounded-full transition-colors duration-150 ${
                    color === c
                      ? "scale-125 ring-2 ring-white/80 ring-offset-1 ring-offset-nm-deep"
                      : "hover:scale-110 opacity-70 hover:opacity-100 border border-nm-edge"
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}

              <div className="relative flex items-center justify-center ml-0.5">
                <ColorPicker
                  color={customColor}
                  onChange={(c) => {
                    updateCustomColor(c);
                    if (v && density !== "full") setIsColorExpanded(false);
                  }}
                  title="Custom Color"
                  placement={pickerPlacement}
                  trigger={
                    <div
                      aria-label="Custom color"
                      className={`w-4 h-4 rounded-full flex items-center justify-center transition-colors duration-150 border border-nm-edge ${
                        color === customColor
                          ? "scale-125 ring-2 ring-white/80 ring-offset-1 ring-offset-nm-deep"
                          : "hover:scale-110 opacity-70 hover:opacity-100"
                      }`}
                      style={{
                        background:
                          "conic-gradient(from 0deg, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)",
                      }}
                    >
                      <div className="w-1.5 h-1.5 bg-nm-deep rounded-full" />
                    </div>
                  }
                />
              </div>
            </>
          )}
        </div>
      )}

      {isText ? (
        <div className={sec.text} ref={sizeTriggerRef}>
          <button
            onClick={() => {
              setIsSizeMenuOpen((o) => !o);
              setIsLayoutMenuOpen(false);
              setIsDeleteMenuOpen(false);
              setIsShapeMenuOpen(false);
            }}
            data-tip={"Font size"}
            className={`${tipCls} flex items-center justify-center gap-1 px-2 py-[5px] rounded-xl text-nm-muted hover:text-nm-text hover:bg-nm-raise transition-colors text-xs font-semibold tabular-nums ${
              v ? "col-span-2" : ""
            }`}
          >
            <span className="min-w-[1.5rem] text-center">{textSize}</span>
            {!v && (
              <ChevronDown
                size={12}
                className={`transition-transform duration-300 ${
                  isSizeMenuOpen ? "rotate-180" : ""
                }`}
              />
            )}
          </button>
          {(
            [
              ["textBold", textBold, Bold, "Bold\nCtrl+B"],
              ["textItalic", textItalic, Italic, "Italic\nCtrl+I"],
              ["textUnderline", textUnderline, Underline, "Underline"],
            ] as const
          ).map(([key, on, Icon, label]) => (
            <button
              key={key}
              data-tip={label}
              onClick={() => setTextStyle({ [key]: !on })}
              className={`${tipCls} flex items-center justify-center p-[6px] rounded-lg transition-colors ${
                on
                  ? activeCls
                  : "text-nm-muted hover:text-nm-text hover:bg-nm-raise"
              }`}
            >
              <Icon size={15} />
            </button>
          ))}

          {isSizeMenuOpen &&
            createPortal(
              <div
                ref={sizeMenuRef}
                className="w-[168px] bg-nm-panel border border-nm-edge rounded-xl border-nm-edge-strong shadow-nm-float p-2 grid grid-cols-5 gap-1 animate-in fade-in zoom-in-95 duration-150"
                style={getFixedMenuStyle(sizeTriggerRef.current, "start")}
              >
                {TEXT_SIZES.map((n) => (
                  <button
                    key={n}
                    onClick={() => {
                      setTextStyle({ textSize: n });
                      setIsSizeMenuOpen(false);
                    }}
                    className={`h-8 rounded-lg text-xs font-semibold tabular-nums transition-colors ${
                      textSize === n
                        ? "bg-nm-accent/15 text-nm-accent"
                        : "text-nm-muted hover:text-nm-text hover:bg-nm-raise"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>,
              getMenuPortalRoot(),
            )}
        </div>
      ) : (
        <div className={sec.size} ref={sizeTriggerRef}>
          <button
            onClick={() => {
              setIsSizeMenuOpen((o) => !o);
              setIsLayoutMenuOpen(false);
              setIsDeleteMenuOpen(false);
              setIsShapeMenuOpen(false);
            }}
            data-tip={"Brush size\n= / -"}
            className={`${tipCls} flex items-center justify-center gap-1 p-[5px] rounded-xl text-nm-muted hover:text-nm-text hover:bg-nm-raise transition-colors`}
          >
            <div className="w-4 h-4 flex items-center justify-center">
              <div
                className="rounded-full bg-nm-text transition-all shadow-sm"
                style={{ width: Math.min(size, 14), height: Math.min(size, 14) }}
              />
            </div>
            {/* Compact size indicator */}
            {!v && (
              <ChevronDown
                size={12}
                className={`transition-transform duration-300 ${
                  isSizeMenuOpen ? "rotate-180" : ""
                }`}
              />
            )}
          </button>

          {isSizeMenuOpen &&
            createPortal(
              <div
                ref={sizeMenuRef}
                className="w-[160px] bg-nm-panel border border-nm-edge rounded-xl border-nm-edge-strong shadow-nm-float p-2 grid grid-cols-4 gap-1.5 animate-in fade-in zoom-in-95 duration-150"
                style={getFixedMenuStyle(sizeTriggerRef.current, "center")}
              >
                {sizes.map((s) => (
                  <button
                    key={s}
                    onClick={() => {
                      setSize(s);
                      setIsSizeMenuOpen(false);
                    }}
                    className={`aspect-square rounded-lg flex items-center justify-center transition-all ${
                      size === s ? "bg-nm-accent/15" : "hover:bg-nm-raise"
                    }`}
                  >
                    <div
                      className={`rounded-full transition-all ${
                        size === s ? "bg-nm-accent" : "bg-nm-muted"
                      }`}
                      style={{ width: s / 1.8, height: s / 1.8 }}
                    />
                  </button>
                ))}
              </div>,
              getMenuPortalRoot(),
            )}
        </div>
      )}

      {v ? (
        <div className="flex flex-col gap-1.5 w-full pt-1.5 items-center">
          <div className="flex items-center justify-center w-full">{layoutBtn}</div>
          {deleteBtn}
        </div>
      ) : (
        <>
          {layoutBtn}
          {deleteBtn}
        </>
      )}
    </div>
  );
}
