/**
 * MARGYN theme system.
 * Base appearance (dark/light) and accent (brand tint) are independent axes.
 * The base palette owns neutral surfaces; the accent palette only owns
 * interactive/highlight colours, so changing an accent never changes the
 * selected light/dark appearance.
 */

export type ThemeMode = "dark" | "light";
export type ThemeId = "red" | "blue" | "yellow" | "orange" | "green" | "brown" | "purple" | "aqua" | "rose" | "teal" | "indigo" | "coral" | "slate" | "lime" | "magenta" | "gold";
export type AccentId = ThemeId;

export interface ThemeOption {
  id: ThemeId;
  label: string;
  /** RGB channel triplet used by the Settings swatch. */
  rgb: string;
}

export const THEMES: ThemeOption[] = [
  // Row 1 — Ink Navy first (default accent, matched to MARGYN logo blue), then core accents
  { id: "slate", label: "Ink Navy", rgb: "43 82 130" },
  { id: "red", label: "Ruby", rgb: "198 40 61" },
  { id: "blue", label: "Sapphire", rgb: "40 102 215" },
  { id: "yellow", label: "Golden Yellow", rgb: "201 154 22" },
  // Tangerine = pure orange; Coral = pink-salmon — must not share the same hex family.
  { id: "orange", label: "Tangerine", rgb: "224 118 36" },   // #E07624
  { id: "green", label: "Emerald", rgb: "30 121 72" },
  { id: "brown", label: "Cocoa", rgb: "135 83 26" },
  { id: "purple", label: "Amethyst", rgb: "112 67 198" },
  // Row 2 — extended studio accents
  { id: "aqua", label: "Aqua", rgb: "20 122 145" },
  { id: "rose", label: "Rose Pink", rgb: "190 66 111" },
  { id: "teal", label: "Teal", rgb: "20 118 110" },
  { id: "indigo", label: "Indigo", rgb: "81 72 187" },
  { id: "coral", label: "Coral", rgb: "206 92 98" },          // #CE5C62 — pink coral, far from tangerine
  { id: "lime", label: "Chartreuse", rgb: "109 146 31" },
  { id: "magenta", label: "Fuchsia", rgb: "161 62 168" },
  { id: "gold", label: "Gold", rgb: "154 104 20" },
];

/** Accents whose foreground check mark should be dark on the swatch. */
export const LIGHT_ACCENT_IDS: ReadonlySet<ThemeId> = new Set(["yellow", "lime"]);

/** Accent swatches remain the same across appearance modes; only the
 * accessible text treatment changes. */
export const LIGHT_MODE_ACCENT_RGB: Partial<Record<ThemeId, string>> = {};

/** RGB triplet for an accent as it actually appears in a given appearance mode. */
export function accentRgbForMode(id: ThemeId, mode: ThemeMode): string {
  if (mode === "light") {
    const light = LIGHT_MODE_ACCENT_RGB[id];
    if (light) return light;
  }
  return THEMES.find((t) => t.id === id)?.rgb ?? "43 82 130";
}

export const THEME_MODES: { id: ThemeMode; label: string; description: string }[] = [
  { id: "dark", label: "Dark", description: "Soft graphite surfaces with low glare and clear contrast." },
  { id: "light", label: "Snow Pearl", description: "A snow-white and warm-pearl canvas, never stark pure white." },
];

export const DEFAULT_THEME: ThemeId = "slate";
export const DEFAULT_THEME_MODE: ThemeMode = "light";
export const THEME_STORAGE_KEY = "margyn.accent";
export const THEME_MODE_STORAGE_KEY = "margyn.appearance";
export const THEME_DB_KEY = "themeAccent";
export const THEME_MODE_DB_KEY = "themeMode";
export const THEME_EVENT = "margyn-theme-change";

export function isThemeId(v: unknown): v is ThemeId {
  return typeof v === "string" && THEMES.some((t) => t.id === v);
}

export function isThemeMode(v: unknown): v is ThemeMode {
  return v === "dark" || v === "light";
}

/** Convert "R G B" channel string to #rrggbb. */
export function rgbTripletToHex(rgb: string): string {
  const parts = rgb.trim().split(/\s+/).map((n) => Math.max(0, Math.min(255, Number(n) || 0)));
  if (parts.length < 3) return "#2b5282";
  return (
    "#" +
    parts
      .slice(0, 3)
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")
  );
}

/** Hex for a known accent id (stable, no DOM needed). */
export function accentToHex(id: ThemeId = getStoredTheme()): string {
  const t = THEMES.find((x) => x.id === id);
  return rgbTripletToHex(t?.rgb ?? "43 82 130");
}

/** Live accent from CSS --nm-accent (falls back to stored theme). */
export function getLiveAccentHex(): string {
  if (typeof document === "undefined") return accentToHex();
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--nm-accent").trim();
  if (raw) return rgbTripletToHex(raw);
  return accentToHex();
}

export function getStoredTheme(): ThemeId {
  try {
    const v = localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeId(v) ? v : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

export function getStoredThemeMode(): ThemeMode {
  try {
    const v = localStorage.getItem(THEME_MODE_STORAGE_KEY);
    return isThemeMode(v) ? v : DEFAULT_THEME_MODE;
  } catch {
    return DEFAULT_THEME_MODE;
  }
}

export function hasStoredTheme(): boolean {
  try { return localStorage.getItem(THEME_STORAGE_KEY) !== null; } catch { return false; }
}

export function hasStoredThemeMode(): boolean {
  try { return localStorage.getItem(THEME_MODE_STORAGE_KEY) !== null; } catch { return false; }
}

export function applyTheme(mode: ThemeMode, accent: ThemeId) {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-mode", mode);
  document.documentElement.setAttribute("data-accent", accent);
  document.documentElement.style.colorScheme = mode;
  try {
    localStorage.setItem(THEME_MODE_STORAGE_KEY, mode);
    localStorage.setItem(THEME_STORAGE_KEY, accent);
  } catch { /* The database copy remains the durable fallback. */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(THEME_EVENT));
}

/** Runs before first paint so the app never flashes the wrong appearance. */
export const THEME_BOOT_SCRIPT = `try{var m=localStorage.getItem("${THEME_MODE_STORAGE_KEY}");var a=localStorage.getItem("${THEME_STORAGE_KEY}");if(m==="light"||m==="dark"){document.documentElement.setAttribute("data-mode",m);document.documentElement.style.colorScheme=m;}else{document.documentElement.setAttribute("data-mode","light");}if(a&&/^(red|blue|yellow|orange|green|brown|purple|aqua|rose|teal|indigo|coral|slate|lime|magenta|gold)$/.test(a)){document.documentElement.setAttribute("data-accent",a);}else{document.documentElement.setAttribute("data-accent","slate");}}catch(e){document.documentElement.setAttribute("data-mode","light");document.documentElement.setAttribute("data-accent","slate");}`;
