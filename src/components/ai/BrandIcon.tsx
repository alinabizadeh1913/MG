"use client";

import React, { useEffect, useState } from "react";

// Model IDs resolve to the logo of the company that makes the model,
// not merely the gateway currently serving it.
const MODEL_COMPANIES: Array<[RegExp, string]> = [
  [/^(gpt-|o[134](?:-|$)|codex|dall-e|sora)/i, "openai"],
  [/claude/i, "anthropic"],
  [/(gemini|gemma|palm|nano-banana)/i, "google"],
  [/deepseek/i, "deepseek"],
  [/qwen/i, "alibaba"],
  [/grok/i, "xai"],
  [/(mistral|codestral|pixtral)/i, "mistral"],
  [/(command|aya|cohere)/i, "cohere"],
  [/llava/i, "llava"],
  [/minimax/i, "minimax"],
  [/chatglm|glm-/i, "zhipu"],
  [/hunyuan/i, "tencent"],
  [/kimi|moonshot/i, "moonshot"],
  [/mimo/i, "xiaomi"],
];

function providerFromModel(model?: string): string | null {
  const id = (model || "").toLowerCase().split("/").pop() || "";
  if (/llama/.test(id)) return "meta";
  if (/phi-/.test(id)) return "microsoft";
  if (/nemotron/.test(id)) return "nvidia";
  if (/command|aya/.test(id)) return "cohere";
  if (/nova/.test(id)) return "aws";
  if (/kimi|moonshot/.test(id)) return "moonshot";
  if (/mimo/.test(id)) return "xiaomi";
  return null;
}

const PROVIDER_ALIASES: Record<string, string> = {
  openai: "openai", anthropic: "anthropic", claude: "claude", google: "google", gemini: "gemini",
  deepseek: "deepseek", xai: "xai", grok: "grok", mistral: "mistral",
  qwen: "qwen", alibaba: "alibaba", copilot: "copilot", meta: "meta", metaai: "metaai", poe: "poe", you: "you", openrouter: "openrouter",
  groq: "groq", cohere: "cohere", microsoft: "microsoft", azure: "azure",
  pi: "pi", minimax: "minimax", longcat: "longcat", venice: "venice",
  zhipu: "z-ai", zai: "zai", deepai: "deepai",
  monica: "monica", kagi: "kagi", duckduckgo: "duckduckgo", duckai: "duckduckgo", chathub: "chathub", merlin: "merlin", abacus: "abacus", chatllm: "abacus", aidungeon: "aidungeon",
  nvidia: "nvidia", huggingface: "huggingface", perplexity: "perplexity",
  together: "togetherai", togetherai: "togetherai", cerebras: "cerebras",
  fireworks: "fireworks", deepinfra: "deepinfra", ollama: "ollama", github: "github",
  vertex: "vertexai", vertexai: "vertexai", aws: "aws", bedrock: "aws",
  moonshotai: "moonshot", moonshot: "moonshot", kimi: "kimi",
  characterai: "characterai", replika: "replika", nomi: "nomi", kindroid: "kindroid", polybuzz: "polybuzz",
  lmarena: "lmarena", hix: "hix", sider: "sider", genspark: "genspark", dola: "dola",
  custom: "openai", bazaarlink: "openai", requesty: "openai", cloudflare: "cloudflare",
};

/**
 * Near-black / monochrome brand marks that disappear on dark surfaces.
 * These always sit on a light plate in BOTH light and dark themes —
 * including when the caller passes framed={false}.
 */
const LIGHT_PLATE_LOGOS = new Set([
  "openai", "anthropic", "xai", "groq", "meta", "metaai", "github", "perplexity", "cohere", "z-ai",
  "huggingface", "aws", "ollama", "moonshot", "grok", "cloudflare", "poe", "you",
]);

function resolveModelIcon(model?: string): string | null {
  if (!model) return null;
  const id = model.trim().split("/").pop() || model.trim();
  return MODEL_COMPANIES.find(([pattern]) => pattern.test(id))?.[1] || null;
}

function resolveProviderIcon(providerId?: string): string | null {
  if (!providerId) return null;
  const id = providerId.toLowerCase().replace(/[^a-z0-9]/g, "");
  return PROVIDER_ALIASES[id] || null;
}

/**
 * Uses locally bundled Lobe static SVG assets when available, then the
 * per-brand, light/dark vector fallbacks shipped in public/ai-icons. No CDN is
 * requested at runtime. Monochrome upstream logos retain a high-contrast plate.
 */
export function BrandIcon({
  providerId,
  model,
  size = 22,
  className = "",
  /** When false, skip the decorative plate for colorful logos. Mono logos still get a light plate. */
  framed = true,
}: {
  providerId?: string;
  model?: string;
  size?: number;
  className?: string;
  framed?: boolean;
}) {
  const modelIcon = resolveModelIcon(model);
  const iconSlug = modelIcon || providerFromModel(model) || resolveProviderIcon(providerId);
  const [themeMode, setThemeMode] = useState<"light" | "dark">("light");
  useEffect(() => {
    const root = document.documentElement;
    const syncMode = () => setThemeMode(root.getAttribute("data-mode") === "dark" ? "dark" : "light");
    syncMode();
    const observer = new MutationObserver(syncMode);
    observer.observe(root, { attributes: true, attributeFilter: ["data-mode"] });
    return () => observer.disconnect();
  }, []);

  // Prefer the bundled static Lobe SVG when available. Every external catalog
  // brand also has two self-contained, offline theme fallbacks in public/ai-icons.
  const candidates = iconSlug
    ? [
        `/ai-icons/${iconSlug}-color.svg`,
        `/ai-icons/${iconSlug}.svg`,
        `/ai-icons/${iconSlug}-brand-color.svg`,
        `/ai-icons/${iconSlug}-brand.svg`,
        `/ai-icons/fallback-${iconSlug}-${themeMode}.svg`,
      ]
    : [];
  const [srcIndex, setSrcIndex] = useState(0);
  useEffect(() => { setSrcIndex(0); }, [iconSlug, themeMode]);

  const src = candidates[srcIndex];
  const missing = !src || srcIndex >= candidates.length;
  const isBundledFallback = !!src && src.includes("/fallback-");
  const needsLightPlate = !!iconSlug && LIGHT_PLATE_LOGOS.has(iconSlug);
  // Bundled fallback SVGs include their own light/dark tile; upstream mono
  // marks continue to use the common high-contrast light plate.
  const showPlate = !isBundledFallback && (framed || needsLightPlate);
  const fallbackMonograms: Record<string, string> = {
    "duck-ai": "D", "duckduckgo": "D", "lmarena": "LA", "character-ai": "CA", "characterai": "CA",
    "replika": "R", "nomi": "N", "kindroid": "K", "polybuzz": "PB", "hix": "HIX",
    "genspark": "GS", "dola": "D", "sider": "S", "chathub": "CH", "merlin": "M", "abacus": "A", "aidungeon": "AD",
  };
  const fallbackInitial = fallbackMonograms[(providerId || "").toLowerCase()] || (providerId || model || "AI").trim().slice(0, 2).toUpperCase();
  const pad = showPlate ? Math.max(3, Math.round(size * 0.14)) : 0;
  const radius = showPlate ? Math.max(8, Math.round(size * 0.28)) : 0;

  return (
    <span
      className={`${showPlate ? "mg-brand-plate " : ""}relative inline-flex shrink-0 items-center justify-center overflow-hidden ${className}`}
      style={{ width: size, height: size, padding: pad, borderRadius: radius }}
      aria-label={`${model || providerId || "AI"} logo`}
      title={model || providerId || "AI provider"}
    >
      {!missing ? (
        <img
          key={src}
          src={src}
          alt=""
          aria-hidden="true"
          draggable={false}
          onError={() => setSrcIndex((i) => i + 1)}
          className="h-full w-full object-contain"
        />
      ) : (
        <span aria-hidden="true" className="flex h-full w-full items-center justify-center rounded-[inherit] bg-[var(--mg-surface-2)] text-[var(--mg-accent)] font-extrabold tracking-tight" style={{ fontSize: Math.max(10, Math.round(size * (fallbackInitial.length > 2 ? 0.34 : 0.48)) ) }}>{fallbackInitial}</span>
      )}
    </span>
  );
}
