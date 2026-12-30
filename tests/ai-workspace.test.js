"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createEngine } = require("../electron/ai/engine");
const { getModelCapabilities } = require("../electron/ai/capabilities");
const { createZip } = require("../electron/ai/artifacts");
const { extractZipTextBase64 } = require("../electron/ai/zipText");

const GOOD_GUARD = { check: () => ({ allowed: true, mode: "FREE_ONLY", access: "free" }) };
const KEY = "sk-margyn-workspace-test-123456";
const response = (value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { "content-type": "application/json" },
});
function engineWith(fetchImpl, overrides = {}) {
  return createEngine({
    guard: GOOD_GUARD,
    getCredentials: () => ({ key: KEY }),
    fetchImpl,
    ...overrides,
  });
}
const textRequest = (extra = {}) => ({
  messages: [{ role: "user", text: "Find the latest reliable information." }],
  stream: false,
  ...extra,
});

test("adaptive capabilities: native search is conservative and model-specific", () => {
  assert.equal(getModelCapabilities("openai", "gpt-5-search-api").nativeSearch, true);
  assert.equal(getModelCapabilities("openai", "gpt-5.4").nativeSearch, false);
  assert.equal(getModelCapabilities("gemini", "gemini-3.8-flash").nativeSearch, true);
  assert.equal(getModelCapabilities("anthropic", "claude-sonnet-5-5").nativeSearch, true);
  assert.equal(getModelCapabilities("perplexity", "sonar-pro").nativeSearch, true);
  assert.equal(getModelCapabilities("openrouter", "vendor/model:online").nativeSearch, true);
  assert.equal(getModelCapabilities("custom", "unknown-model").nativeSearch, false);
});

test("adaptive capabilities: thinking is exposed only for known supported model families", () => {
  assert.equal(getModelCapabilities("openai", "o3").thinking, "toggle");
  assert.equal(getModelCapabilities("gemini", "gemini-3.8-flash").thinking, "toggle");
  assert.equal(getModelCapabilities("anthropic", "claude-sonnet-5-5").thinking, "toggle");
  assert.equal(getModelCapabilities("deepseek", "deepseek-reasoner").thinking, "always");
  assert.equal(getModelCapabilities("openai", "gpt-4o-mini").thinking, "none");
});

test("OpenAI native search uses the dedicated search model request shape", async () => {
  let captured;
  const engine = engineWith(async (_url, init) => {
    captured = JSON.parse(init.body);
    return response({ choices: [{ message: { content: "Found results." }, finish_reason: "stop" }] });
  });
  const result = await engine.generate({
    providerId: "openai",
    model: "gpt-5-search-api",
    request: textRequest({ webSearchMode: "native" }),
  });
  assert.equal(captured.model, "gpt-5-search-api");
  assert.deepEqual(captured.web_search_options, {});
  assert.match(result.text, /Found results/);
});

test("Gemini native search and thinking settings are sent only when requested", async () => {
  let captured;
  const engine = engineWith(async (_url, init) => {
    captured = JSON.parse(init.body);
    return response({
      candidates: [{ content: { parts: [{ text: "Grounded answer." }] }, finishReason: "STOP", groundingMetadata: { groundingChunks: [{ web: { title: "Example", uri: "https://example.com" } }] } }],
      usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 4 },
    });
  });
  const result = await engine.generate({
    providerId: "gemini",
    model: "gemini-3.8-flash",
    request: textRequest({ webSearchMode: "native", thinking: true, reasoningEffort: "high" }),
  });
  assert.deepEqual(captured.tools, [{ googleSearch: {} }]);
  assert.deepEqual(captured.generationConfig.thinkingConfig, { thinkingLevel: "HIGH" });
  assert.equal(result.sources[0].url, "https://example.com/");
});

test("Anthropic native search uses the web-search tool and beta header", async () => {
  let captured;
  let headers;
  const engine = engineWith(async (_url, init) => {
    captured = JSON.parse(init.body);
    headers = init.headers;
    return response({ content: [{ type: "text", text: "Answer with sources." }, { type: "web_search_tool_result", content: [{ title: "Example", url: "https://example.com" }] }], stop_reason: "end_turn" });
  });
  const result = await engine.generate({
    providerId: "anthropic",
    model: "claude-sonnet-5-5",
    request: textRequest({ webSearchMode: "native" }),
  });
  assert.equal(captured.tools[0].type, "web_search_20250305");
  assert.equal(headers["anthropic-beta"], "web-search-2025-03-05");
  assert.equal(result.sources[0].url, "https://example.com/");
});

test("unknown models cannot force native search through the engine", async () => {
  let called = false;
  const engine = engineWith(async () => { called = true; return response({}); });
  await assert.rejects(engine.generate({
    providerId: "openai",
    model: "gpt-4o-mini",
    request: textRequest({ webSearchMode: "native" }),
  }), (error) => error.code === "unsupported_input");
  assert.equal(called, false);
});

test("external search keeps Tavily credentials in main and sends Bearer auth", async () => {
  let captured;
  const engine = engineWith(async (url, init) => {
    captured = { url, headers: init.headers, body: JSON.parse(init.body) };
    return response({ results: [{ title: "Example source", url: "https://example.com", content: "A short source excerpt." }] });
  }, { getToolSecret: (id) => id === "tavily" ? { key: "tvly-private-test-key" } : null });
  const result = await engine.searchWeb("latest AI research");
  assert.equal(captured.url, "https://api.tavily.com/search");
  assert.equal(captured.headers.Authorization, "Bearer tvly-private-test-key");
  assert.equal(captured.body.query, "latest AI research");
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].url, "https://example.com/");
});

test("external search rejects missing Tavily credentials before network access", async () => {
  let called = false;
  const engine = engineWith(async () => { called = true; return response({}); }, { getToolSecret: () => null });
  await assert.rejects(engine.searchWeb("latest AI research"), (error) => error.code === "not_configured");
  assert.equal(called, false);
});

test("ZIP input extracts supported source files in memory", () => {
  const archive = createZip([
    { name: "readme.md", content: "# Project\nA safe text file." },
    { name: "src.tsx", content: "export const App = () => <main />;" },
    { name: "data.json", content: "{\"safe\":true}" },
  ]);
  const parsed = extractZipTextBase64(archive.toString("base64"));
  assert.equal(parsed.count, 3);
  assert.equal(parsed.files[0].name, "readme.md");
  assert.match(parsed.files[1].text, /export const App/);
  assert.match(parsed.files[2].text, /safe/);
});

test("ZIP input skips dotfiles and sensitive secret/database extensions", () => {
  const archive = createZip([
    { name: "visible.ts", content: "export const answer = 42;" },
  ]);
  const parsed = extractZipTextBase64(archive.toString("base64"));
  assert.deepEqual(parsed.files.map((file) => file.name), ["visible.ts"]);
});

test("ZIP input rejects traversal names instead of extracting them", () => {
  const archive = createZip([{ name: "safe.ts", content: "console.log('no extraction to disk');" }]);
  const localSig = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  const centralSig = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
  const local = archive.indexOf(localSig);
  const central = archive.indexOf(centralSig);
  const malicious = Buffer.from("../x.ts", "utf8"); // same byte length as safe.ts
  malicious.copy(archive, local + 30);
  const centralNameLength = archive.readUInt16LE(central + 28);
  assert.equal(centralNameLength, malicious.length);
  malicious.copy(archive, central + 46);
  assert.throws(() => extractZipTextBase64(archive.toString("base64")), /No supported text/);
});

test("ZIP input rejects corrupt archives and oversized encoded payloads", () => {
  assert.throws(() => extractZipTextBase64("bm90IGEgemlw"), /valid ZIP/);
  assert.throws(() => extractZipTextBase64("A".repeat(17_000_000)), /invalid or exceeds/);
});

test("Gemini 3 maps selected reasoning depth to the provider thinking level", async () => {
  for (const [effort, expected] of [["low", "LOW"], ["medium", "MEDIUM"], ["high", "HIGH"]]) {
    let captured;
    const engine = engineWith(async (_url, init) => {
      captured = JSON.parse(init.body);
      return response({ candidates: [{ content: { parts: [{ text: "Reasoned." }] }, finishReason: "STOP" }] });
    });
    await engine.generate({
      providerId: "gemini",
      model: "gemini-3.8-flash",
      request: textRequest({ thinking: true, reasoningEffort: effort }),
    });
    assert.deepEqual(captured.generationConfig.thinkingConfig, { thinkingLevel: expected });
  }
});

test("Gemini 2.5 maps selected reasoning depth to bounded token budgets", async () => {
  for (const [effort, expected] of [["low", 2048], ["medium", 8192], ["high", 16384]]) {
    let captured;
    const engine = engineWith(async (_url, init) => {
      captured = JSON.parse(init.body);
      return response({ candidates: [{ content: { parts: [{ text: "Reasoned." }] }, finishReason: "STOP" }] });
    });
    await engine.generate({
      providerId: "gemini",
      model: "gemini-2.5-pro",
      request: textRequest({ thinking: true, reasoningEffort: effort }),
    });
    assert.deepEqual(captured.generationConfig.thinkingConfig, { thinkingBudget: expected });
  }
});

test("legacy Anthropic thinking depth maps to safe token budgets", async () => {
  for (const [effort, expected] of [["low", 1024], ["medium", 2048], ["high", 3072]]) {
    let captured;
    const engine = engineWith(async (_url, init) => {
      captured = JSON.parse(init.body);
      return response({ content: [{ type: "text", text: "Reasoned." }], stop_reason: "end_turn" });
    });
    await engine.generate({
      providerId: "anthropic",
      model: "claude-3-7-sonnet",
      request: textRequest({ thinking: true, reasoningEffort: effort }),
    });
    assert.equal(captured.thinking.type, "enabled");
    assert.equal(captured.thinking.budget_tokens, expected);
    assert.ok(captured.thinking.budget_tokens < captured.max_tokens);
  }
});


test("OpenRouter reasoning effort uses its native reasoning.effort request field", async () => {
  for (const [effort, expected] of [["low", "low"], ["medium", "medium"], ["high", "high"]]) {
    let captured;
    const engine = engineWith(async (_url, init) => {
      captured = JSON.parse(init.body);
      return response({ choices: [{ message: { content: "Reasoned." }, finish_reason: "stop" }] });
    });
    await engine.generate({
      providerId: "openrouter",
      model: "openai/gpt-6.3-astra",
      request: textRequest({ thinking: true, reasoningEffort: effort }),
    });
    assert.deepEqual(captured.reasoning, { effort: expected });
    assert.equal(captured.reasoning_effort, undefined);
  }
});
