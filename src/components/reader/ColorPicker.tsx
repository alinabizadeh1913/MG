"use client";

import React, { useState, useRef, useEffect, useCallback, useLayoutEffect } from "react";
import { createPortal } from "react-dom";

/** Fullscreen only paints descendants of the fullscreen element — body portals are invisible there. */
function getMenuPortalRoot(): HTMLElement {
  return (document.fullscreenElement as HTMLElement | null) || document.body;
}

import { Palette, Check, Pipette, Sparkles } from "lucide-react";
import { getLiveAccentHex } from "@/lib/theme";

declare global {
  interface Window {
    EyeDropper?: new () => {
      open: () => Promise<{ sRGBHex: string }>;
    };
  }
}

const PRESET_COLORS = [
  "#ffffff",
  "#f4f4f5",
  "#d9d3df",
  "#847d8e",
  "#09080b",
  "#f43f5e",
  "#f59e0b",
  "#10b981",
  "#38bdf8",
  "#ff7a45",
];

function hexToHsv(hex: string) {
  let r = 0,
    g = 0,
    b = 0;
  if (hex.length === 4) {
    r = parseInt(hex[1] + hex[1], 16);
    g = parseInt(hex[2] + hex[2], 16);
    b = parseInt(hex[3] + hex[3], 16);
  } else if (hex.length === 7) {
    r = parseInt(hex[1] + hex[2], 16);
    g = parseInt(hex[3] + hex[4], 16);
    b = parseInt(hex[5] + hex[6], 16);
  }
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b);
  let h = 0,
    s = 0,
    v = max;
  const d = max - min;
  s = max === 0 ? 0 : d / max;
  if (max !== min) {
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    v: Math.round(v * 100),
  };
}

function hsvToHex(h: number, s: number, v: number) {
  s /= 100;
  v /= 100;
  const i = Math.floor(h / 60);
  const f = h / 60 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  let r = 0,
    g = 0,
    b = 0;
  switch (i % 6) {
    case 0:
      r = v;
      g = t;
      b = p;
      break;
    case 1:
      r = q;
      g = v;
      b = p;
      break;
    case 2:
      r = p;
      g = v;
      b = t;
      break;
    case 3:
      r = p;
      g = q;
      b = v;
      break;
    case 4:
      r = t;
      g = p;
      b = v;
      break;
    case 5:
      r = v;
      g = p;
      b = q;
      break;
  }
  const toHex = (x: number) => {
    const hex = Math.round(x * 255).toString(16);
    return hex.length === 1 ? "0" + hex : hex;
  };
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

interface ColorPickerProps {
  color: string;
  onChange: (color: string) => void;
  title?: string;
  trigger?: React.ReactNode; // ✅ پراپ جدید برای دکمه سفارشی
  placement?: "left" | "bottom" | "top"; // ✅ پراپ جدید برای جهت باز شدن
}

export default function ColorPicker({
  color,
  onChange,
  title = "Canvas Background Color",
  trigger,
  placement = "left",
}: ColorPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [hsv, setHsv] = useState(() => hexToHsv(color));
  const [hexInput, setHexInput] = useState(color.replace("#", ""));
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const svRef = useRef<HTMLDivElement>(null);
  const hueRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (color.toUpperCase() !== `#${hexInput}`.toUpperCase()) {
      setHsv(hexToHsv(color));
      setHexInput(color.replace("#", "").toUpperCase());
    }
  }, [color]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (
        popoverRef.current &&
        !popoverRef.current.contains(t) &&
        triggerRef.current &&
        !triggerRef.current.contains(t)
      ) {
        setIsOpen(false);
      }
    };
    if (isOpen) document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isOpen]);

  // Position the portaled popover next to the trigger; flip if near edges.
  useLayoutEffect(() => {
    if (!isOpen || !triggerRef.current) {
      setMenuPos(null);
      return;
    }
    const rect = triggerRef.current.getBoundingClientRect();
    const gap = 12;
    const menuW = 260;
    const menuH = 320; // approx
    let top = 0;
    let left = 0;

    if (placement === "left") {
      left = rect.left - menuW - gap;
      top = rect.top + rect.height / 2 - menuH * 0.3;
      if (left < 8) left = rect.right + gap;
    } else if (placement === "top") {
      left = rect.right - menuW;
      top = rect.top - menuH - gap;
      if (top < 8) top = rect.bottom + gap;
    } else {
      // bottom
      left = rect.right - menuW;
      top = rect.bottom + gap;
      if (top + menuH > window.innerHeight - 8) top = rect.top - menuH - gap;
    }

    // clamp
    left = Math.max(8, Math.min(left, window.innerWidth - menuW - 8));
    top = Math.max(8, Math.min(top, window.innerHeight - 80));
    setMenuPos({ top, left });
  }, [isOpen, placement]);

  const updateColor = useCallback(
    (newHsv: { h: number; s: number; v: number }) => {
      setHsv(newHsv);
      const newHex = hsvToHex(newHsv.h, newHsv.s, newHsv.v);
      setHexInput(newHex.replace("#", ""));
      if (newHex.toLowerCase() !== color.toLowerCase()) {
        onChange(newHex);
      }
    },
    [color, onChange],
  );

  const handleSvUpdate = (e: React.PointerEvent | PointerEvent) => {
    if (!svRef.current) return;
    const rect = svRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    updateColor({
      ...hsv,
      s: Math.round(x * 100),
      v: Math.round((1 - y) * 100),
    });
  };

  const handleHueUpdate = (e: React.PointerEvent | PointerEvent) => {
    if (!hueRef.current) return;
    const rect = hueRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    updateColor({ ...hsv, h: Math.round(x * 360) });
  };

  const handleHexInput = (val: string) => {
    const cleanVal = val.replace(/[^0-9A-Fa-f]/g, "").toUpperCase();
    setHexInput(cleanVal);
    if (cleanVal.length === 6) {
      const newHsv = hexToHsv(`#${cleanVal}`);
      setHsv(newHsv);
      if (`#${cleanVal}`.toLowerCase() !== color.toLowerCase()) {
        onChange(`#${cleanVal}`);
      }
    }
  };

  const handleEyedropper = async () => {
    if (!window.EyeDropper) return;
    try {
      const eyeDropper = new window.EyeDropper();
      const result = await eyeDropper.open();
      const newColor = result.sRGBHex.toUpperCase();
      updateColor(hexToHsv(newColor));
    } catch (e: any) {
      if (e.name !== "AbortError") console.error(e);
    }
  };

  return (
    <div className="relative flex items-center justify-center" ref={triggerRef}>
      {/* ✅ اگر دکمه سفارشی داده شده باشد از آن استفاده می‌کند، در غیر این صورت آیکون پیش‌فرض */}
      {trigger ? (
        <div onClick={() => setIsOpen(!isOpen)} className="cursor-pointer">
          {trigger}
        </div>
      ) : (
        <button
          onClick={() => setIsOpen(!isOpen)}
          className={`p-2.5 rounded-xl transition-all duration-200 flex items-center justify-center ${isOpen ? "bg-nm-raise text-nm-text" : "text-nm-muted hover:text-nm-text hover:bg-nm-raise"}`}
          title={title}
        >
          <Palette size={18} />
        </button>
      )}

      {isOpen &&
        menuPos &&
        createPortal(
          <div
            ref={popoverRef}
            className="fixed w-[260px] bg-nm-panel border border-nm-edge rounded-2xl shadow-nm-float p-4 z-[99999] animate-in fade-in duration-150"
            style={{ top: menuPos.top, left: menuPos.left }}
          >
          <div
            ref={svRef}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              handleSvUpdate(e);
            }}
            onPointerMove={(e) => {
              if (e.buttons === 1) handleSvUpdate(e);
            }}
            className="relative w-full h-28 rounded-lg mb-4 cursor-crosshair overflow-hidden border border-nm-edge shadow-inner"
            style={{ backgroundColor: `hsl(${hsv.h}, 100%, 50%)` }}
          >
            <div className="absolute inset-0 bg-gradient-to-r from-white to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-t from-black to-transparent" />
            <div
              className="absolute w-3.5 h-3.5 rounded-full border-2 border-white shadow-nm-pop -translate-x-1/2 -translate-y-1/2 pointer-events-none"
              style={{
                left: `${hsv.s}%`,
                top: `${100 - hsv.v}%`,
                backgroundColor: `#${hexInput}`,
              }}
            />
          </div>

          <div
            ref={hueRef}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              handleHueUpdate(e);
            }}
            onPointerMove={(e) => {
              if (e.buttons === 1) handleHueUpdate(e);
            }}
            className="relative w-full h-3 rounded-full mb-4 cursor-pointer border border-nm-edge"
            style={{
              background:
                "linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)",
            }}
          >
            <div
              className="absolute w-4 h-4 rounded-full border-2 border-white shadow-md -translate-x-1/2 -translate-y-1/2 top-1/2 pointer-events-none"
              style={{
                left: `${(hsv.h / 360) * 100}%`,
                backgroundColor: `hsl(${hsv.h}, 100%, 50%)`,
              }}
            />
          </div>

          <div className="text-[10px] font-bold text-nm-muted mb-2 uppercase tracking-[0.1em]">
            Theme Accent
          </div>
          {(() => {
            const accentColor = getLiveAccentHex().toUpperCase();
            const accentActive = color.toUpperCase() === accentColor;
            return (
              <button
                type="button"
                onClick={() => updateColor(hexToHsv(accentColor))}
                aria-label="Use current theme accent colour"
                title="Current theme accent"
                className={`w-full flex items-center gap-3 rounded-xl border px-3 py-2 mb-4 transition-all hover:scale-[1.01] ${accentActive ? "border-nm-accent bg-nm-accent/10 ring-1 ring-nm-accent/30" : "border-nm-edge bg-nm-deep hover:border-nm-accent/50"}`}
              >
                <span
                  className="w-6 h-6 rounded-full shrink-0 border-2 border-white/80 shadow-md flex items-center justify-center"
                  style={{ backgroundColor: accentColor, boxShadow: "0 0 0 2px rgb(var(--nm-accent) / .25), 0 3px 10px rgb(var(--nm-accent) / .22)" }}
                >
                  {accentActive && <Check size={12} className="text-white drop-shadow" />}
                </span>
                <span className="flex-1 text-left text-xs font-semibold text-nm-text">Use selected theme accent</span>
                <Sparkles size={14} className="text-nm-accent shrink-0" />
              </button>
            );
          })()}
          <div className="flex items-center justify-between mb-2">
            <div className="text-[10px] font-bold text-nm-muted uppercase tracking-[0.1em]">
              Quick Presets
            </div>
            <span className="text-[9px] text-nm-dim">White is first</span>
          </div>
          <div className="grid grid-cols-5 gap-2 mb-4">
            {PRESET_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Choose ${c} preset`}
                onClick={() => updateColor(hexToHsv(c))}
                className={`w-full aspect-square max-h-6 rounded-full border border-nm-edge transition-all hover:scale-110 flex items-center justify-center ${color.toUpperCase() === c.toUpperCase() ? "ring-2 ring-nm-accent ring-offset-1 ring-offset-nm-panel" : ""}`}
                style={{ backgroundColor: c }}
              >
                {color.toUpperCase() === c.toUpperCase() && (
                  <Check
                    size={12}
                    className={
                      c === "#ffffff" || c === "#f4f4f5" || c === "#d9d3df"
                        ? "text-black"
                        : "text-white"
                    }
                  />
                )}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 bg-nm-deep border border-nm-edge rounded-xl px-3 py-2 focus-within:border-nm-accent/70 transition-colors shadow-inner">
            <button
              onClick={handleEyedropper}
              className="text-nm-muted hover:text-nm-accent transition-colors shrink-0"
              title="Pick color from screen"
            >
              <Pipette size={16} />
            </button>
            <span className="text-nm-muted font-mono text-sm shrink-0">#</span>
            <input
              type="text"
              value={hexInput}
              onChange={(e) => handleHexInput(e.target.value)}
              className="flex-1 w-full bg-transparent outline-none text-nm-text font-mono text-sm uppercase placeholder:text-nm-muted"
              maxLength={6}
              spellCheck={false}
              placeholder="HEX"
            />
          </div>
        </div>,
          getMenuPortalRoot(),
        )}
    </div>
  );
}
