"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { getModelCapabilities, getChatToolVisibility } = require("../electron/ai/capabilities");

test("unknown model with no Tavily key sees neither Search nor Thinking controls", () => {
  const caps = getModelCapabilities("custom", "vendor/unknown-model");
  assert.deepEqual(getChatToolVisibility(caps, false), {
    webSearch: false,
    nativeSearch: false,
    externalSearch: false,
    thinkingToggle: false,
    thinkingAlways: false,
  });
});

test("external Search appears for every provider only when Tavily is configured", () => {
  const caps = getModelCapabilities("custom", "vendor/unknown-model");
  const visible = getChatToolVisibility(caps, true);
  assert.equal(visible.webSearch, true);
  assert.equal(visible.nativeSearch, false);
  assert.equal(visible.externalSearch, true);
  assert.equal(visible.thinkingToggle, false);
});

test("native Search appears only for models with a supported native API route", () => {
  const supported = getChatToolVisibility(getModelCapabilities("gemini", "gemini-3.8-flash"), false);
  assert.equal(supported.webSearch, true);
  assert.equal(supported.nativeSearch, true);
  assert.equal(supported.externalSearch, false);
  const unsupported = getChatToolVisibility(getModelCapabilities("openai", "gpt-4o-mini"), false);
  assert.equal(unsupported.webSearch, false);
  assert.equal(unsupported.nativeSearch, false);
});

test("Thinking controls distinguish optional and always-on reasoning", () => {
  const optional = getChatToolVisibility(getModelCapabilities("openai", "o3"), false);
  assert.equal(optional.thinkingToggle, true);
  assert.equal(optional.thinkingAlways, false);
  const always = getChatToolVisibility(getModelCapabilities("deepseek", "deepseek-reasoner"), false);
  assert.equal(always.thinkingToggle, false);
  assert.equal(always.thinkingAlways, true);
});

test("Perplexity Sonar and OpenRouter online models expose only their supported search route", () => {
  assert.equal(getChatToolVisibility(getModelCapabilities("perplexity", "sonar-pro"), false).nativeSearch, true);
  assert.equal(getChatToolVisibility(getModelCapabilities("openrouter", "vendor/model:online"), false).nativeSearch, true);
  assert.equal(getChatToolVisibility(getModelCapabilities("openrouter", "vendor/model"), false).nativeSearch, false);
});


test("OpenRouter exposes Thinking only for recognised upstream reasoning families", () => {
  assert.equal(getModelCapabilities("openrouter", "openai/gpt-6.3-astra").thinking, "toggle");
  assert.equal(getModelCapabilities("openrouter", "anthropic/claude-sonnet-5-5").thinking, "toggle");
  assert.equal(getModelCapabilities("openrouter", "google/gemini-3.8-flash").thinking, "toggle");
  assert.equal(getModelCapabilities("openrouter", "deepseek/deepseek-r1").thinking, "always");
  assert.equal(getModelCapabilities("openrouter", "vendor/unknown-model").thinking, "none");
});
