"use strict";

/**
 * Conservative model capability detection for the adaptive Chat workspace.
 * Unknown models are never assumed to support provider-native tools.
 */
function getModelCapabilities(providerId, model) {
  const provider = String(providerId || "").toLowerCase();
  const id = String(model || "").trim().toLowerCase();
  const leaf = id.split("/").pop() || id;
  const leafBase = leaf.replace(/:online$/, "");
  const openRouterNamespace = id.includes("/") ? id.split("/")[0] : "";

  let nativeSearch = false;
  if (provider === "anthropic") nativeSearch = /^claude-(?:(?:3-7|4|5|6)(?:[.-]|$)|(?:sonnet|opus|haiku)-.*(?:3-7|4|5|6)(?:[.-]|$))/.test(leaf);
  else if (provider === "gemini") nativeSearch = /gemini-(?:2\.0|2\.5|3(?:\.\d+)?)(?:-|$)/.test(leaf);
  // Chat Completions exposes hosted search only on this dedicated model.
  // Generic GPT models require the Responses API and are not routed here.
  else if (provider === "openai") nativeSearch = leaf === "gpt-5-search-api";
  else if (provider === "perplexity") nativeSearch = /sonar/.test(leaf);
  else if (provider === "openrouter") nativeSearch = /:online$|\bonline\b/.test(id);

  let thinking = "none";
  if (/deepseek-(?:reasoner|r1)(?:-|$)|deepseek.*(?:reasoning|thinking)/.test(id) || /magistral/.test(id) || /claude-(?:fable|mythos)/.test(leaf)) {
    thinking = "always";
  } else if (provider === "openai" && leaf !== "gpt-5-search-api" && /^(?:o[134](?:-|$)|gpt-[56](?:[.-]|$))/.test(leaf)) {
    thinking = "toggle";
  } else if (provider === "anthropic" && /^claude-(?:(?:3-7|4|5|6)(?:[.-]|$)|(?:sonnet|opus|haiku)-.*(?:3-7|4|5|6)(?:[.-]|$))/.test(leaf)) {
    thinking = "toggle";
  } else if (provider === "gemini" && /gemini-(?:2\.5|3(?:\.\d+)?)(?:-|$)/.test(leaf)) {
    thinking = "toggle";
  } else if (provider === "openrouter" && (
    (openRouterNamespace === "openai" && /^(?:o[134](?:-|$)|gpt-[56](?:[.-]|$))/.test(leafBase)) ||
    (openRouterNamespace === "anthropic" && /^claude-(?:(?:3-7|4|5|6)(?:[.-]|$)|(?:sonnet|opus|haiku)-.*(?:3-7|4|5|6)(?:[.-]|$))/.test(leafBase)) ||
    (openRouterNamespace === "google" && /gemini-(?:2\.5|3(?:\.\d+)?)(?:-|$)/.test(leafBase))
  )) {
    thinking = "toggle";
  }

  return {
    nativeSearch,
    thinking,
    /** These controls are capability hints, not guarantees from the provider. */
    adaptive: true,
  };
}

function getChatToolVisibility(capabilities, externalSearchConfigured) {
  return {
    webSearch: !!(capabilities && capabilities.nativeSearch) || externalSearchConfigured === true,
    nativeSearch: !!(capabilities && capabilities.nativeSearch),
    externalSearch: externalSearchConfigured === true,
    thinkingToggle: !!capabilities && capabilities.thinking === "toggle",
    thinkingAlways: !!capabilities && capabilities.thinking === "always",
  };
}

module.exports = { getModelCapabilities, getChatToolVisibility };
