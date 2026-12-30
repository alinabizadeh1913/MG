"use strict";
/**
 * Static provider registry + capability detection.
 *
 * IMPORTANT honesty rules (surfaced in the UI):
 *  - `freeTier` is only a hint ("possible" / "none-known" / "unknown"); MARGYN
 *    never claims a provider is free or has a specific quota remaining.
 *  - Consumer subscriptions (ChatGPT Plus, Claude Pro, Gemini Advanced…) are
 *    NOT API access. Every provider here uses its official API key.
 *  - `contextTokens` are conservative defaults; real limits vary by model and
 *    context errors are detected at runtime.
 */

const PROVIDERS = {
  openai: {
    id: "openai",
    name: "OpenAI",
    kind: "openai",
    baseUrl: "https://api.openai.com/v1",
    keyUrl: "https://platform.openai.com/api-keys",
    contextTokens: 128000,
    suggestedModels: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "gpt-5-search-api"],
    freeTier: "none-known",
    note:
      "Uses the OpenAI API (platform.openai.com). A ChatGPT Plus/Pro subscription does not include API credits; API usage is billed separately.",
    capabilities: { text: true, images: "model", stream: true, json: "native" },
  },
  gemini: {
    id: "gemini",
    name: "Google Gemini",
    kind: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    keyUrl: "https://aistudio.google.com/apikey",
    contextTokens: 1000000,
    suggestedModels: ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-2.5-pro"],
    freeTier: "possible",
    note:
      "Google AI Studio keys may include a free tier for some models. Limits change and vary by account and region: verify in your Google AI Studio console.",
    capabilities: { text: true, images: true, stream: true, json: "native" },
  },
  anthropic: {
    id: "anthropic",
    name: "Anthropic Claude",
    kind: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    keyUrl: "https://console.anthropic.com/settings/keys",
    contextTokens: 200000,
    suggestedModels: ["claude-haiku-5-5", "claude-sonnet-5-5"],
    freeTier: "none-known",
    note:
      "Uses the Claude API (console.anthropic.com). A Claude.ai subscription does not include API credits; API usage is billed separately.",
    capabilities: { text: true, images: true, stream: true, json: "prompt" },
  },
  deepseek: {
    id: "deepseek",
    name: "DeepSeek",
    kind: "openai",
    baseUrl: "https://api.deepseek.com",
    keyUrl: "https://platform.deepseek.com/api_keys",
    contextTokens: 64000,
    suggestedModels: ["deepseek-flash", "deepseek-v4-pro"],
    freeTier: "unknown",
    note:
      "Pay-as-you-go API. MARGYN does not assume any free allowance; an empty balance is reported as an error.",
    capabilities: { text: true, images: false, stream: true, json: "native" },
  },
  qwen: {
    id: "qwen",
    name: "Alibaba Qwen (Model Studio)",
    kind: "openai",
    baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    keyUrl: "https://modelstudio.console.alibabacloud.com/",
    contextTokens: 32000,
    suggestedModels: ["qwen-plus", "qwen-turbo", "qwen-vl-plus"],
    freeTier: "possible",
    note:
      "Alibaba Model Studio may offer an introductory free quota in some regions. Verify in your console. Mainland-China accounts use a different endpoint: set it under Custom endpoint.",
    capabilities: { text: true, images: "model", stream: true, json: "native" },
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    kind: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    keyUrl: "https://openrouter.ai/settings/keys",
    contextTokens: 32000,
    suggestedModels: [],
    freeTier: "possible",
    note: "One key for many models. Models whose id ends in \":free\" (or that the live catalog prices at zero) are treated as free; everything else is paid. Free routes are rate-limited.",
    capabilities: { text: true, images: "model", stream: true, json: "model" },
  },
  groq: {
    id: "groq",
    name: "Groq",
    kind: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    keyUrl: "https://console.groq.com/keys",
    contextTokens: 32000,
    suggestedModels: [],
    freeTier: "possible",
    note: "Groq has a rate-limited Free plan and a separately billed Developer tier. The same model IDs can appear on both plans, and the model catalogue cannot reveal your account tier; verify billing in the Groq console.",
    capabilities: { text: true, images: "model", stream: true, json: "native" },
  },
  mistral: {
    id: "mistral",
    name: "Mistral",
    kind: "openai",
    baseUrl: "https://api.mistral.ai/v1",
    keyUrl: "https://console.mistral.ai/",
    contextTokens: 32000,
    suggestedModels: [],
    freeTier: "unknown",
    note: "Mistral API. Free-plan terms are not verified by MARGYN.",
    capabilities: { text: true, images: "model", stream: true, json: "native" },
  },
  xai: {
    id: "xai",
    name: "xAI Grok",
    kind: "openai",
    baseUrl: "https://api.x.ai/v1",
    keyUrl: "https://console.x.ai/",
    contextTokens: 32000,
    suggestedModels: [],
    freeTier: "none-known",
    note: "xAI API (console.x.ai). Billed separately from any X/Grok consumer subscription.",
    capabilities: { text: true, images: "model", stream: true, json: "native" },
  },
  requesty: {
    id: "requesty",
    name: "Requesty",
    kind: "openai",
    baseUrl: "https://router.requesty.ai/v1",
    keyUrl: "https://app.requesty.ai/api-keys",
    contextTokens: 1000000,
    suggestedModels: [
      "nvidia/nemotron-3-ultra-550b-a55b",
      "nvidia/nemotron-3-super-120b-a12b",
      "google/gemma-4-31b-it",
      "nvidia/nemotron-3.5-lightning-30b-a3b",
    ],
    freeTier: "possible",
    note:
      "OpenAI-compatible gateway (router.requesty.ai). New orgs get a shared free slice (~200 requests/day on $0 models). Only $0 catalog models are free; everything else is pay-as-you-go.",
    capabilities: { text: true, images: "model", stream: true, json: "model" },
  },
  cloudflare: {
    id: "cloudflare",
    name: "Cloudflare Workers AI",
    kind: "openai",
    baseUrl: "",
    keyUrl: "https://dash.cloudflare.com/profile/api-tokens",
    contextTokens: 128000,
    suggestedModels: [
      "@cf/meta/llama-3.1-8b-instruct",
      "@cf/openai/gpt-oss-20b",
      "@cf/openai/gpt-oss-120b",
      "@cf/qwen/qwen3-30b-a3b-fp8",
    ],
    freeTier: "possible",
    note:
      "Workers AI free allocation is about 10,000 Neurons/day. Base URL is not universal — paste yours with Account ID: https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1. Prefer @cf/ Cloudflare-hosted models for the free pool.",
    capabilities: { text: true, images: "model", stream: true, json: "model" },
    customBase: true,
  },
  custom: {
    id: "custom",
    name: "Custom (OpenAI-compatible)",
    kind: "openai",
    baseUrl: "",
    keyUrl: "",
    contextTokens: 32000,
    suggestedModels: [],
    freeTier: "unknown",
    note:
      "Any service that implements the OpenAI chat-completions API (for example OpenRouter or Groq, or a server you run yourself). You provide the base URL and key; MARGYN makes no claims about its pricing.",
    capabilities: { text: true, images: "model", stream: true, json: "model" },
    customBase: true,
  },
  bazaarlink: {
    id: "bazaarlink",
    name: "BazaarLink.ai",
    kind: "openai",
    baseUrl: "https://api.bazaarlink.ai/v1",
    keyUrl: "https://bazaarlink.ai/keys",
    contextTokens: 1000000,
    suggestedModels: [
      "deepseek/deepseek-flash-free",
      "qwen/qwen3.7-flash:free",
      "nvidia/nemotron-3.5-lightning-free",
      "auto:free",
    ],
    freeTier: "possible",
    note:
      "Official BazaarLink.ai OpenAI-compatible gateway. MARGYN enforces no-paid-fallback only for the exact allow-listed free models; other models require Paid Mode and may incur charges. Free quota is shared (~60 weighted units/day without credit).",
    capabilities: { text: true, images: "model", stream: true, json: "model" },
  },
};

function getProvider(id) {
  return PROVIDERS[id] || null;
}

/** Does this model accept images? Returns true / false / "unknown". */
function modelSupportsImages(providerId, model) {
  const p = PROVIDERS[providerId];
  if (!p) return false;
  const c = p.capabilities.images;
  if (c === true || c === false) return c;
  const m = String(model || "").toLowerCase();
  if (providerId === "openai")
    return /gpt-4o|gpt-4\.1|gpt-4-turbo|gpt-5|\bo[134]\b|vision|omni/.test(m);
  if (providerId === "qwen") return /vl|omni/.test(m);
  return /vision|vl\b|4o|llava|pixtral|gemini|claude/.test(m) ? true : "unknown";
}

function publicMeta(id, status) {
  const p = PROVIDERS[id];
  return {
    id: p.id,
    name: p.name,
    baseUrl: p.baseUrl,
    keyUrl: p.keyUrl,
    contextTokens: p.contextTokens,
    suggestedModels: p.suggestedModels,
    freeTier: p.freeTier,
    note: p.note,
    capabilities: p.capabilities,
    customBase: !!p.customBase,
    status,
  };
}

module.exports = { PROVIDERS, getProvider, modelSupportsImages, publicMeta };
