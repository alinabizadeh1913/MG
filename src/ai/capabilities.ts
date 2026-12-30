import type { ProviderMeta } from "./types";

export type ThinkingCapability = "none" | "toggle" | "always";
export interface ChatModelCapabilities {
  nativeSearch: boolean;
  thinking: ThinkingCapability;
  adaptive: true;
}

export interface ChatToolVisibility {
  /** Show the Search control only when at least one real route is available. */
  webSearch: boolean;
  /** Native route exists only for models whose API shape is explicitly supported. */
  nativeSearch: boolean;
  /** External route is app-level and requires a configured Tavily credential. */
  externalSearch: boolean;
  thinkingToggle: boolean;
  thinkingAlways: boolean;
}

export function getChatToolVisibility(
  capabilities: ChatModelCapabilities,
  externalSearchConfigured: boolean,
): ChatToolVisibility {
  return {
    webSearch: capabilities.nativeSearch || externalSearchConfigured,
    nativeSearch: capabilities.nativeSearch,
    externalSearch: externalSearchConfigured,
    thinkingToggle: capabilities.thinking === "toggle",
    thinkingAlways: capabilities.thinking === "always",
  };
}

/** Conservative mirror of electron/ai/capabilities.js; keep both in sync. */
export function getChatModelCapabilities(provider: ProviderMeta | undefined, model: string): ChatModelCapabilities {
  const providerId = String(provider?.id || "").toLowerCase();
  const id = String(model || "").trim().toLowerCase();
  const leaf = id.split("/").pop() || id;
  const leafBase = leaf.replace(/:online$/, "");
  const openRouterNamespace = id.includes("/") ? id.split("/")[0] : "";
  let nativeSearch = false;
  if (providerId === "anthropic") nativeSearch = /^claude-(?:(?:3-7|4|5|6)(?:[.-]|$)|(?:sonnet|opus|haiku)-.*(?:3-7|4|5|6)(?:[.-]|$))/.test(leaf);
  else if (providerId === "gemini") nativeSearch = /gemini-(?:2\.0|2\.5|3(?:\.\d+)?)(?:-|$)/.test(leaf);
  // Chat Completions exposes hosted search only on this dedicated model.
  else if (providerId === "openai") nativeSearch = leaf === "gpt-5-search-api";
  else if (providerId === "perplexity") nativeSearch = /sonar/.test(leaf);
  else if (providerId === "openrouter") nativeSearch = /:online$|\bonline\b/.test(id);

  let thinking: ThinkingCapability = "none";
  if (/deepseek-(?:reasoner|r1)(?:-|$)|deepseek.*(?:reasoning|thinking)/.test(id) || /magistral/.test(id) || /claude-(?:fable|mythos)/.test(leaf)) thinking = "always";
  else if (providerId === "openai" && leaf !== "gpt-5-search-api" && /^(?:o[134](?:-|$)|gpt-[56](?:[.-]|$))/.test(leaf)) thinking = "toggle";
  else if (providerId === "anthropic" && /^claude-(?:(?:3-7|4|5|6)(?:[.-]|$)|(?:sonnet|opus|haiku)-.*(?:3-7|4|5|6)(?:[.-]|$))/.test(leaf)) thinking = "toggle";
  else if (providerId === "gemini" && /gemini-(?:2\.5|3(?:\.\d+)?)(?:-|$)/.test(leaf)) thinking = "toggle";
  // OpenRouter exposes reasoning through its unified `reasoning.effort` field.
  // Only known upstream families with a documented reasoning API are surfaced.
  else if (providerId === "openrouter" && (
    (openRouterNamespace === "openai" && /^(?:o[134](?:-|$)|gpt-[56](?:[.-]|$))/.test(leafBase)) ||
    (openRouterNamespace === "anthropic" && /^claude-(?:(?:3-7|4|5|6)(?:[.-]|$)|(?:sonnet|opus|haiku)-.*(?:3-7|4|5|6)(?:[.-]|$))/.test(leafBase)) ||
    (openRouterNamespace === "google" && /gemini-(?:2\.5|3(?:\.\d+)?)(?:-|$)/.test(leafBase))
  )) thinking = "toggle";

  return { nativeSearch, thinking, adaptive: true };
}
