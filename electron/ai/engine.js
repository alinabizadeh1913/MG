"use strict";
/**
 * Provider-independent generation engine (main process).
 *
 * Normalised request:
 *   { system?: string,
 *     messages: [{ role: "user"|"assistant", text: string, images?: [{mime, data(base64)}] }],
 *     json?: boolean, maxOutputTokens?: number, temperature?: number, stream?: boolean }
 * Normalised result:
 *   { text, usage:{inputTokens?,outputTokens?}, finishReason, truncated, model,
 *     providerId, rateLimit?, attempts }
 */
const { AiError, classifyHttp, classifyTransport, scrub } = require("./errors");
const { PROVIDERS, modelSupportsImages } = require("./providers");
const { isBazaarLinkBaseUrl, isHardFreeRoute, sameFreeModel, addNoPaidFallbackHeader } = require("./freeSafety");
const { getModelCapabilities } = require("./capabilities");

const HEADER_TIMEOUT_MS = 45000;
const IDLE_TIMEOUT_MS = 60000;
const TOTAL_TIMEOUT_MS = 6 * 60 * 1000;
// Non-streaming responses send no headers until generation has finished.
const NON_STREAM_TIMEOUT_MS = 3 * 60 * 1000;
const MAX_ATTEMPTS = 3;

/* ------------------------------ helpers ------------------------------ */

function abortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(new AiError("cancelled", "Cancelled."));
    const t = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new AiError("cancelled", "Cancelled."));
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Reject on abort even if the underlying fetch or read ignores the signal. */
function raceAbort(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new AiError("cancelled", "Cancelled."));
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve(promise).then(
      (v) => { signal.removeEventListener("abort", onAbort); resolve(v); },
      (e) => { signal.removeEventListener("abort", onAbort); reject(e); },
    );
  });
}

/** Parse a Server-Sent-Events body. Calls onEvent(eventName, dataString). */
async function readSse(res, onEvent, { idleMs = IDLE_TIMEOUT_MS, signal } = {}) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  const flush = (block) => {
    let ev = "message";
    const data = [];
    for (const line of block.split(/\r?\n/)) {
      if (!line || line.startsWith(":")) continue;
      const i = line.indexOf(":");
      const f = i === -1 ? line : line.slice(0, i);
      const v = i === -1 ? "" : line.slice(i + 1).replace(/^ /, "");
      if (f === "event") ev = v;
      else if (f === "data") data.push(v);
    }
    if (data.length) onEvent(ev, data.join("\n"));
  };
  try {
    for (;;) {
      let timer;
      const idle = new Promise((_, rej) => {
        timer = setTimeout(
          () => rej(new AiError("timeout", "The provider stopped responding.", { retryable: true })),
          idleMs,
        );
      });
      let chunk;
      try {
        chunk = await raceAbort(Promise.race([reader.read(), idle]), signal);
      } finally {
        clearTimeout(timer);
      }
      if (signal && signal.aborted) throw new AiError("cancelled", "Cancelled.");
      if (chunk.done) break;
      buf += dec.decode(chunk.value, { stream: true });
      let idx;
      while ((idx = buf.search(/\r?\n\r?\n/)) !== -1) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx + (buf[idx] === "\r" ? 4 : 2));
        flush(block);
      }
    }
    buf += dec.decode();
    if (buf.trim()) flush(buf);
  } finally {
    // Not awaited: cancelling a dead connection may itself never settle.
    try {
      Promise.resolve(reader.cancel()).catch(() => {});
    } catch {}
  }
}

function headerPick(headers, names) {
  const out = {};
  let any = false;
  for (const n of names) {
    const v = headers && headers.get ? headers.get(n) : null;
    if (v != null) {
      out[n] = v;
      any = true;
    }
  }
  return any ? out : undefined;
}

function cleanWebSources(items) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== "object") continue;
    const url = String(item.url || item.uri || "").trim();
    let parsed;
    try { parsed = new URL(url); } catch { continue; }
    if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) continue;
    const key = parsed.href;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      title: String(item.title || item.name || parsed.hostname).slice(0, 240),
      url: key,
      content: String(item.content || item.snippet || "").slice(0, 1400),
      score: Number.isFinite(Number(item.score)) ? Number(item.score) : undefined,
      publishedDate: item.publishedDate || item.published_date || null,
    });
    if (out.length >= 10) break;
  }
  return out;
}

function geminiGroundingSources(candidate) {
  const chunks = candidate && candidate.groundingMetadata && candidate.groundingMetadata.groundingChunks;
  return cleanWebSources((chunks || []).map((chunk) => chunk && chunk.web ? ({
    title: chunk.web.title, url: chunk.web.uri,
  }) : null).filter(Boolean));
}

function anthropicSearchSources(content) {
  const rows = [];
  for (const block of Array.isArray(content) ? content : []) {
    if (!block || typeof block !== "object") continue;
    const values = Array.isArray(block.content) ? block.content : Array.isArray(block.results) ? block.results : [];
    for (const value of values) {
      if (value && typeof value === "object") rows.push({ title: value.title, url: value.url || value.uri, content: value.snippet || value.content });
    }
    if (block.type === "web_search_result" || block.type === "web_search_tool_result") {
      if (block.url) rows.push({ title: block.title, url: block.url, content: block.snippet });
    }
  }
  return cleanWebSources(rows);
}

/* ------------------------------ adapters ------------------------------ */

const openaiAdapter = {
  rateHeaders: [
    "x-ratelimit-limit-requests",
    "x-ratelimit-remaining-requests",
    "x-ratelimit-reset-requests",
    "x-ratelimit-limit-tokens",
    "x-ratelimit-remaining-tokens",
    "x-ratelimit-reset-tokens",
  ],
  build({ provider, baseUrl, key, model, req, stream, quirks, capabilities }) {
    const messages = [];
    if (req.system) messages.push({ role: "system", content: req.system });
    for (const m of req.messages) {
      if (m.images && m.images.length) {
        messages.push({
          role: m.role,
          content: [
            { type: "text", text: m.text },
            ...m.images.map((im) => ({
              type: "image_url",
              image_url: { url: `data:${im.mime};base64,${im.data}` },
            })),
          ],
        });
      } else messages.push({ role: m.role, content: m.text });
    }
    const body = { model, messages, stream: !!stream };
    const isOpenAI = provider.id === "openai";
    if (req.thinking && capabilities && capabilities.thinking === "toggle") {
      const effort = ["low", "medium", "high"].includes(req.reasoningEffort) ? req.reasoningEffort : "high";
      if (provider.id === "openrouter") {
        // OpenRouter's OpenAI-compatible endpoint uses its unified reasoning field.
        body.reasoning = { effort };
      } else {
        body.reasoning_effort = effort;
      }
    }
    if (req.webSearchMode === "native" && capabilities && capabilities.nativeSearch && provider.id === "openai") {
      body.web_search_options = {};
    }
    const maxTok = req.maxOutputTokens;
    if (maxTok) {
      const useCompletion = quirks.maxParam
        ? quirks.maxParam === "max_completion_tokens"
        : isOpenAI;
      body[useCompletion ? "max_completion_tokens" : "max_tokens"] = maxTok;
    }
    const noTemp = quirks.noTemperature || (isOpenAI && !/^gpt-4/i.test(model));
    if (req.temperature != null && !noTemp) body.temperature = req.temperature;
    if (req.json && !quirks.noJsonMode) body.response_format = { type: "json_object" };
    if (stream && !quirks.noStreamUsage && provider.id !== "custom" && provider.id !== "bazaarlink")
      body.stream_options = { include_usage: true };
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${key}` };
    // BazaarLink explicitly documents this header as the server-side switch
    // that returns 429 instead of routing an exhausted free request to paid.
    addNoPaidFallbackHeader(headers, baseUrl);
    return {
      url: `${baseUrl}/chat/completions`,
      headers,
      body,
    };
  },
  parse(json) {
    const c = json && json.choices && json.choices[0];
    if (!c) throw new AiError("invalid_response", "The provider returned no answer.");
    let text = "";
    const content = c.message && c.message.content;
    if (typeof content === "string") text = content;
    else if (Array.isArray(content))
      text = content.map((p) => (p && (p.text || "")) || "").join("");
    return {
      text,
      finishReason: c.finish_reason || null,
      usage: json.usage
        ? { inputTokens: json.usage.prompt_tokens, outputTokens: json.usage.completion_tokens }
        : {},
      sources: cleanWebSources([
        ...((json && json.citations) || []),
        ...((c.message && c.message.annotations) || []).filter((a) => a && (a.type === "url_citation" || a.url)).map((a) => a.url_citation || a),
      ]),
    };
  },
  newStream() {
    return { text: "", finishReason: null, usage: {}, sources: [] };
  },
  onEvent(acc, ev, data, emit) {
    if (data === "[DONE]") return;
    let j;
    try {
      j = JSON.parse(data);
    } catch {
      return;
    }
    if (j.error) throw new AiError("server", String(j.error.message || "Provider stream error"), { retryable: true });
    const c = j.choices && j.choices[0];
    if (c) {
      const d = c.delta && c.delta.content;
      if (typeof d === "string" && d) {
        acc.text += d;
        emit(d);
      }
      if (c.finish_reason) acc.finishReason = c.finish_reason;
    }
    if (j.usage)
      acc.usage = { inputTokens: j.usage.prompt_tokens, outputTokens: j.usage.completion_tokens };
    const delta = c && c.delta;
    if (delta && Array.isArray(delta.annotations)) {
      acc.sources = cleanWebSources([...(acc.sources || []), ...delta.annotations.map((a) => a && (a.url_citation || a)).filter(Boolean)]);
    }
  },
  models(json, providerId) {
    let ids = ((json && json.data) || []).map((m) => m.id).filter(Boolean);
    if (providerId === "openai")
      ids = ids.filter(
        (id) =>
          /^(gpt|o\d|chatgpt)/i.test(id) &&
          (!/embedding|whisper|tts|dall-e|moderation|davinci|babbage|realtime|transcribe|audio|image|search|instruct$/i.test(id) || id === "gpt-5-search-api"),
      );
    return ids.sort();
  },
  modelsRequest({ baseUrl, key }) {
    return { url: `${baseUrl}/models`, headers: { Authorization: `Bearer ${key}` } };
  },
};

const geminiAdapter = {
  rateHeaders: [],
  build({ baseUrl, key, model, req, stream, capabilities }) {
    const m = String(model).startsWith("models/") ? model : `models/${model}`;
    const contents = req.messages.map((msg) => {
      const parts = [{ text: msg.text }];
      for (const im of msg.images || []) parts.push({ inlineData: { mimeType: im.mime, data: im.data } });
      return { role: msg.role === "assistant" ? "model" : "user", parts };
    });
    const generationConfig = {};
    if (req.maxOutputTokens) generationConfig.maxOutputTokens = req.maxOutputTokens;
    if (req.temperature != null) generationConfig.temperature = req.temperature;
    if (req.json) generationConfig.responseMimeType = "application/json";
    if (req.thinking && capabilities && capabilities.thinking === "toggle") {
      const effort = ["low", "medium", "high"].includes(req.reasoningEffort) ? req.reasoningEffort : "high";
      if (/gemini-3(?:\.|-|$)/i.test(String(model))) {
        generationConfig.thinkingConfig = { thinkingLevel: effort.toUpperCase() };
      } else {
        // Gemini 2.5 uses a token budget rather than Gemini 3's named thinking level.
        const thinkingBudgets = { low: 2048, medium: 8192, high: 16384 };
        generationConfig.thinkingConfig = { thinkingBudget: thinkingBudgets[effort] };
      }
    }
    const body = { contents, generationConfig };
    if (req.system) body.systemInstruction = { parts: [{ text: req.system }] };
    if (req.webSearchMode === "native" && capabilities && capabilities.nativeSearch) body.tools = [{ googleSearch: {} }];
    const url = stream
      ? `${baseUrl}/${m}:streamGenerateContent?alt=sse`
      : `${baseUrl}/${m}:generateContent`;
    return {
      url,
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body,
    };
  },
  _text(j) {
    const cand = j && j.candidates && j.candidates[0];
    if (!cand) {
      const br = j && j.promptFeedback && j.promptFeedback.blockReason;
      if (br) throw new AiError("bad_request", `The provider blocked this request (${br}). Try different pages or wording.`);
      throw new AiError("invalid_response", "The provider returned no answer.");
    }
    const parts = (cand.content && cand.content.parts) || [];
    const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("");
    return { cand, text };
  },
  parse(json) {
    const { cand, text } = this._text(json);
    if (!text && cand.finishReason === "SAFETY")
      throw new AiError("bad_request", "The provider's safety filter blocked this answer.");
    const u = json.usageMetadata || {};
    return {
      text,
      finishReason: cand.finishReason || null,
      usage: { inputTokens: u.promptTokenCount, outputTokens: u.candidatesTokenCount },
      sources: geminiGroundingSources(cand),
    };
  },
  newStream() {
    return { text: "", finishReason: null, usage: {}, sources: [] };
  },
  onEvent(acc, ev, data, emit) {
    let j;
    try {
      j = JSON.parse(data);
    } catch {
      return;
    }
    if (j.error) throw new AiError("server", String(j.error.message || "Provider stream error"), { retryable: true });
    const cand = j.candidates && j.candidates[0];
    if (cand) {
      if (cand.groundingMetadata) acc.sources = cleanWebSources([...(acc.sources || []), ...geminiGroundingSources(cand)]);
      const parts = (cand.content && cand.content.parts) || [];
      const t = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("");
      if (t) {
        acc.text += t;
        emit(t);
      }
      if (cand.finishReason) acc.finishReason = cand.finishReason;
    } else if (j.promptFeedback && j.promptFeedback.blockReason) {
      throw new AiError("bad_request", `The provider blocked this request (${j.promptFeedback.blockReason}).`);
    }
    if (j.usageMetadata)
      acc.usage = {
        inputTokens: j.usageMetadata.promptTokenCount,
        outputTokens: j.usageMetadata.candidatesTokenCount,
      };
  },
  models(json) {
    return ((json && json.models) || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m) => String(m.name).replace(/^models\//, ""))
      .filter((id) => !/embedding|aqa|imagen|veo|tts|live|audio|image-generation/i.test(id))
      .sort();
  },
  modelsRequest({ baseUrl, key }) {
    return { url: `${baseUrl}/models?pageSize=200`, headers: { "x-goog-api-key": key } };
  },
};

const anthropicAdapter = {
  rateHeaders: [
    "anthropic-ratelimit-requests-limit",
    "anthropic-ratelimit-requests-remaining",
    "anthropic-ratelimit-requests-reset",
    "anthropic-ratelimit-tokens-limit",
    "anthropic-ratelimit-tokens-remaining",
    "anthropic-ratelimit-tokens-reset",
  ],
  build({ baseUrl, key, model, req, stream, quirks, capabilities }) {
    const messages = req.messages.map((m) => {
      const content = [];
      for (const im of m.images || [])
        content.push({ type: "image", source: { type: "base64", media_type: im.mime, data: im.data } });
      content.push({ type: "text", text: m.text });
      return { role: m.role, content };
    });
    const body = { model, max_tokens: req.maxOutputTokens || 4096, messages, stream: !!stream };
    if (req.system) body.system = req.system;
    if (req.thinking && capabilities && capabilities.thinking === "toggle") {
      const lowerModel = String(model).toLowerCase();
      // Adaptive thinking starts at Claude 4.6. Read major[-minor] so that the
      // "-5" in "claude-sonnet-4-5" is not mistaken for generation 5.
      const v = /-(\d)(?:[-.](\d)(?!\d))?(?=[-.]|$)/.exec(lowerModel);
      const adaptiveThinking = !!v && (Number(v[1]) >= 5 || (Number(v[1]) === 4 && Number(v[2] || 0) >= 6));
      if (adaptiveThinking) {
        body.thinking = { type: "adaptive" };
        body.output_config = { effort: req.reasoningEffort || "high" };
      } else {
        // Legacy Claude models use a bounded token budget; map the same UI depth choices.
        const effort = ["low", "medium", "high"].includes(req.reasoningEffort) ? req.reasoningEffort : "high";
        const requestedBudget = { low: 1024, medium: 2048, high: 3072 }[effort];
        const maxBudget = Math.max(1024, (body.max_tokens || 4096) - 1024);
        body.thinking = { type: "enabled", budget_tokens: Math.min(requestedBudget, maxBudget) };
      }
    }
    if (req.webSearchMode === "native" && capabilities && capabilities.nativeSearch) {
      body.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: 5 }];
    }
    if (req.temperature != null && !quirks.noTemperature && !body.thinking) body.temperature = req.temperature;
    return {
      url: `${baseUrl}/messages`,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        ...(body.tools ? { "anthropic-beta": "web-search-2025-03-05" } : {}),
      },
      body,
    };
  },
  parse(json) {
    if (!json || !Array.isArray(json.content))
      throw new AiError("invalid_response", "The provider returned no answer.");
    const text = json.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    return {
      text,
      finishReason: json.stop_reason || null,
      usage: json.usage
        ? { inputTokens: json.usage.input_tokens, outputTokens: json.usage.output_tokens }
        : {},
      sources: anthropicSearchSources(json.content),
    };
  },
  newStream() {
    return { text: "", finishReason: null, usage: {}, sources: [] };
  },
  onEvent(acc, ev, data, emit) {
    let j;
    try {
      j = JSON.parse(data);
    } catch {
      return;
    }
    const t = j.type || ev;
    if (j.content_block) acc.sources = cleanWebSources([...(acc.sources || []), ...anthropicSearchSources([j.content_block])]);
    if (j.message && Array.isArray(j.message.content)) acc.sources = cleanWebSources([...(acc.sources || []), ...anthropicSearchSources(j.message.content)]);
    if (t === "error")
      throw new AiError(
        j.error && /overloaded|rate/i.test(j.error.type || "") ? "server" : "unknown",
        String((j.error && j.error.message) || "Provider stream error"),
        { retryable: true },
      );
    if (t === "message_start" && j.message && j.message.usage)
      acc.usage.inputTokens = j.message.usage.input_tokens;
    else if (t === "content_block_delta" && j.delta && j.delta.type === "text_delta") {
      acc.text += j.delta.text;
      emit(j.delta.text);
    } else if (t === "message_delta") {
      if (j.delta && j.delta.stop_reason) acc.finishReason = j.delta.stop_reason;
      if (j.usage && j.usage.output_tokens != null) acc.usage.outputTokens = j.usage.output_tokens;
    }
  },
  models(json) {
    return ((json && json.data) || []).map((m) => m.id).filter(Boolean).sort();
  },
  modelsRequest({ baseUrl, key }) {
    return {
      url: `${baseUrl}/models?limit=100`,
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
    };
  },
};

const ADAPTERS = { openai: openaiAdapter, gemini: geminiAdapter, anthropic: anthropicAdapter };

/* -------------------------------- engine -------------------------------- */

function createEngine({ getCredentials, getCredentialPool, getToolSecret, isProviderEnabled, fetchImpl, sleepImpl, guard, userDataDir } = {}) {
  const doFetch = fetchImpl || ((...a) => globalThis.fetch(...a));
  const wait = sleepImpl || abortable;
  const stats = new Map();

  const stat = (id) => {
    if (!stats.has(id))
      stats.set(id, { requests: 0, inputTokens: 0, outputTokens: 0, errors: 0, lastError: null, lastOkAt: null, rateLimit: null });
    return stats.get(id);
  };

  function resolvePool(providerId, model) {
    const provider = PROVIDERS[providerId];
    if (!provider) throw new AiError("not_configured", "Unknown provider.", { providerId });
    if (typeof isProviderEnabled === "function" && !isProviderEnabled(providerId))
      throw new AiError("not_configured", `${provider.name} is disabled in Providers.`, { providerId });
    const hasCredentialPool = typeof getCredentialPool === "function";
    const rawPool = hasCredentialPool ? getCredentialPool(providerId, model || "") : null;
    const creds = hasCredentialPool ? (Array.isArray(rawPool) ? rawPool : []) : [getCredentials(providerId)].filter(Boolean);
    const pool = creds.filter((c) => c && c.key).map((cred) => {
      const baseUrl = (cred.baseUrl || provider.baseUrl || "").replace(/\/+$/, "");
      if (!baseUrl) throw new AiError("not_configured", "Set the base URL for this custom provider.", { providerId });
      return { provider, adapter: ADAPTERS[provider.kind], baseUrl, key: cred.key, keyId: cred.id || null, keyName: cred.name || null };
    });
    if (!pool.length) throw new AiError("not_configured", `${provider.name} has no usable API key${model ? ` for ${model}` : ""}. Add a key, or tick a saved key under this provider's model.`, { providerId });
    return pool;
  }

  function resolve(providerId, model) {
    return resolvePool(providerId, model)[0];
  }

  function validate(providerId, model, req) {
    if (!model || typeof model !== "string" || model.length > 200)
      throw new AiError("unsupported_model", "Choose a model first.", { providerId });
    if (!req || !Array.isArray(req.messages) || !req.messages.length)
      throw new AiError("bad_request", "Empty request.", { providerId });
    const hasImages = req.messages.some((m) => m.images && m.images.length);
    if (hasImages && modelSupportsImages(providerId, model) === false)
      throw new AiError(
        "unsupported_input",
        "This provider/model does not accept image input. Choose a vision-capable model or use text pages.",
        { providerId },
      );
  }

  async function postOnce({ adapter, provider, baseUrl, key, model, req, stream, quirks, onChunk, signal, capabilities }) {
    const built = adapter.build({ provider, baseUrl, key, model, req, stream, quirks, capabilities });
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    if (signal) {
      if (signal.aborted) throw new AiError("cancelled", "Cancelled.", { providerId: provider.id });
      signal.addEventListener("abort", onAbort, { once: true });
    }
    let headerTimer = setTimeout(() => ctrl.abort(new Error("header-timeout")), stream ? HEADER_TIMEOUT_MS : NON_STREAM_TIMEOUT_MS);
    const totalTimer = setTimeout(() => ctrl.abort(new Error("total-timeout")), TOTAL_TIMEOUT_MS);
    let emitted = false;
    try {
      let res;
      try {
        res = await raceAbort(doFetch(built.url, {
          method: "POST",
          headers: built.headers,
          body: JSON.stringify(built.body),
          signal: ctrl.signal,
          redirect: "error",
        }), ctrl.signal);
      } catch (e) {
        if (signal && signal.aborted) throw new AiError("cancelled", "Cancelled.", { providerId: provider.id });
        if (ctrl.signal.aborted)
          throw new AiError("timeout", "The provider did not respond in time.", { retryable: true, providerId: provider.id });
        throw classifyTransport(e, [key], provider.id);
      }
      clearTimeout(headerTimer);
      headerTimer = null;
      const rateLimit = headerPick(res.headers, adapter.rateHeaders);
      const isBazaarLink = isBazaarLinkBaseUrl(baseUrl);
      if (isBazaarLink) {
        // A correctly configured free-only route must never report a paid
        // downgrade. Treat the header as a hard violation and never display
        // returned content if the gateway says it degraded the request.
        const fallbackReason = res.headers && res.headers.get ? res.headers.get("x-bl-free-fallback") : null;
        if (fallbackReason) {
          throw new AiError(
            "free_fallback_violation",
            `BazaarLink reported a paid-fallback/degradation marker (${fallbackReason}) even though MARGYN sent X-Free-Fallback: false. The response was discarded. Stop using this key and contact the provider.`,
            { providerId: provider.id },
          );
        }
        const resolvedModel = res.headers && res.headers.get ? res.headers.get("x-auto-resolved-model") : null;
        if (resolvedModel && !sameFreeModel(resolvedModel, model)) {
          throw new AiError(
            "free_model_mismatch",
            `BazaarLink resolved this request to a different model (${resolvedModel}). MARGYN discarded the response to protect the free-only policy.`,
            { providerId: provider.id },
          );
        }
      }
      if (!res.ok) {
        let text = "";
        try {
          text = await raceAbort(res.text(), ctrl.signal);
        } catch {}
        if (signal && signal.aborted) throw new AiError("cancelled", "Cancelled.", { providerId: provider.id });
        if (isBazaarLink && (res.status === 402 || res.status === 429 || (res.status === 403 && /free|quota|limit|credit|balance|daily/i.test(text)))) {
          throw new AiError(
            "free_limit_reached",
            "BazaarLink refused this request because its free daily quota or per-minute limit is exhausted. MARGYN sent X-Free-Fallback: false, so it will not retry through a paid route. Wait for the free quota to reset and try again.",
            { status: res.status, providerId: provider.id },
          );
        }
        throw classifyHttp(res.status, text, res.headers, [key], provider.id);
      }
      if (stream && res.body) {
        const acc = adapter.newStream();
        // Buffer BazaarLink's stream until the completed response has passed
        // model/fallback validation. If the gateway reveals a downgrade in a
        // later SSE frame, not even an earlier partial answer reaches the UI.
        const pendingFreeDeltas = isBazaarLink ? [] : null;
        const emit = (d) => {
          if (isBazaarLink) { pendingFreeDeltas.push(d); return; }
          emitted = true;
          if (onChunk) onChunk(d);
        };
        try {
          await readSse(res, (ev, data) => {
            if (isBazaarLink) {
              try {
                const frame = JSON.parse(data);
                if (frame && frame.model && !sameFreeModel(frame.model, model)) {
                  throw new AiError("free_model_mismatch", `BazaarLink streamed a different model (${String(frame.model)}). MARGYN discarded the response.`, { providerId: provider.id });
                }
                const frameCost = frame && frame.usage ? Number(frame.usage.cost) : NaN;
                if (Number.isFinite(frameCost) && frameCost > 0) {
                  throw new AiError("free_fallback_violation", `BazaarLink reported a positive request cost (${frameCost} USD) on a route that MARGYN requires to be free. The response was discarded. Check the provider's Activity and stop using this key until resolved.`, { providerId: provider.id });
                }
              } catch (frameError) {
                if (frameError instanceof AiError) throw frameError;
              }
            }
            adapter.onEvent(acc, ev, data, emit);
          }, { signal: ctrl.signal });
        } catch (e) {
          if (signal && signal.aborted) throw new AiError("cancelled", "Cancelled.", { providerId: provider.id });
          if (e instanceof AiError && !ctrl.signal.aborted) {
            e.emitted = emitted;
            throw e;
          }
          const ce = ctrl.signal.aborted
            ? new AiError("timeout", "The provider took too long to finish the answer.", { providerId: provider.id })
            : classifyTransport(e, [key], provider.id);
          ce.emitted = emitted;
          throw ce;
        }
        if (isBazaarLink && pendingFreeDeltas.length) {
          emitted = true;
          if (onChunk) onChunk(pendingFreeDeltas.join(""));
        }
        return { text: acc.text, finishReason: acc.finishReason, usage: acc.usage, rateLimit, sources: cleanWebSources(acc.sources || []) };
      }
      let json;
      try {
        json = await raceAbort(res.json(), ctrl.signal);
      } catch {
        if (signal && signal.aborted) throw new AiError("cancelled", "Cancelled.", { providerId: provider.id });
        throw new AiError("invalid_response", "The provider returned an unreadable response.", { providerId: provider.id });
      }
      if (isBazaarLinkBaseUrl(baseUrl) && json && json.model && !sameFreeModel(json.model, model)) {
        throw new AiError(
          "free_model_mismatch",
          `BazaarLink returned a different model (${String(json.model)}). MARGYN discarded the response to protect the free-only policy.`,
          { providerId: provider.id },
        );
      }
      const reportedCost = json && json.usage ? Number(json.usage.cost) : NaN;
      if (isBazaarLinkBaseUrl(baseUrl) && Number.isFinite(reportedCost) && reportedCost > 0) {
        throw new AiError(
          "free_fallback_violation",
          `BazaarLink reported a positive request cost (${reportedCost} USD) on a route that MARGYN requires to be free. The response was discarded. Check the provider's Activity and stop using this key until resolved.`,
          { providerId: provider.id },
        );
      }
      const parsed = adapter.parse(json);
      return { ...parsed, rateLimit };
    } finally {
      if (headerTimer) clearTimeout(headerTimer);
      clearTimeout(totalTimer);
      if (signal) signal.removeEventListener("abort", onAbort);
    }
  }

  async function generate({ providerId, model, request, onChunk, signal }) {
    validate(providerId, model, request);
    const pool = resolvePool(providerId, model);
    if (!guard || typeof guard.check !== "function")
      throw new AiError("billing_blocked", "MARGYN billing protection is unavailable. The request was blocked before it could reach the provider.", { providerId });

    const stream = request.stream !== false;
    const capabilities = getModelCapabilities(providerId, model);
    const effectiveRequest = { ...request };
    if (effectiveRequest.thinking && capabilities.thinking !== "toggle") effectiveRequest.thinking = false;
    if (effectiveRequest.webSearchMode === "native" && !capabilities.nativeSearch) {
      throw new AiError("unsupported_input", "Native web search is not supported by this model. Choose Auto or External search.", { providerId });
    }
    const st = stat(providerId);
    st.requests++;
    let attempt = 0;
    let emittedAny = false;
    let credentialIndex = 0;
    let ctx = pool[0];
    let hardFreeRoute = isHardFreeRoute(providerId, model, ctx.baseUrl);
    let quirks = {};
    let lastCredentialError = null;
    const wrappedChunk = (d) => { emittedAny = true; if (onChunk) onChunk(d); };

    for (;;) {
      if (signal && signal.aborted) throw new AiError("cancelled", "Cancelled.", { providerId });
      guard.check(providerId, model, { baseUrl: ctx.baseUrl });
      attempt++;
      try {
        const out = await postOnce({ ...ctx, model, req: effectiveRequest, stream, quirks, onChunk: wrappedChunk, signal, capabilities });
        if (!out.text || !out.text.trim()) {
          if (out.finishReason && /safety|content_filter/i.test(out.finishReason))
            throw new AiError("bad_request", "The provider's safety filter blocked this answer.", { providerId });
          if (/length|max_tokens/i.test(out.finishReason || ""))
            // Reasoning models can spend the whole budget before writing text.
            // Retrying would only spend the same tokens again.
            throw new AiError("invalid_response", "The model used its whole output limit before writing an answer. Raise the output limit or lower the thinking depth.", { providerId });
          throw new AiError("invalid_response", "The provider returned an empty answer.", { retryable: true, providerId });
        }
        st.inputTokens += out.usage.inputTokens || 0;
        st.outputTokens += out.usage.outputTokens || 0;
        st.lastOkAt = Date.now();
        if (out.rateLimit) st.rateLimit = { at: Date.now(), ...out.rateLimit };
        const fr = String(out.finishReason || "").toLowerCase();
        return {
          text: out.text, usage: out.usage, finishReason: out.finishReason,
          truncated: /length|max_tokens/.test(fr), model, providerId,
          rateLimit: out.rateLimit, attempts: attempt,
          sources: cleanWebSources(out.sources || []),
          keyName: ctx.keyName || undefined,
          keysTried: credentialIndex + 1,
        };
      } catch (err) {
        const e = err instanceof AiError ? err : classifyTransport(err, [ctx.key], providerId);
        if (!e.providerId) e.providerId = providerId;

        // Rotate only on credential/quota/rate-limit errors, before any text
        // has reached the renderer. Each retry remains on the same provider
        // and exact selected model; BazaarLink's no-paid-fallback header stays on.
        const rotateCodes = new Set(["auth", "forbidden", "rate_limit", "quota", "free_limit_reached"]);
        const mayRotate = rotateCodes.has(e.code) && !e.emitted && !emittedAny &&
          !(signal && signal.aborted) && credentialIndex + 1 < pool.length;
        if (mayRotate) {
          lastCredentialError = e;
          credentialIndex++;
          ctx = pool[credentialIndex];
          hardFreeRoute = isHardFreeRoute(providerId, model, ctx.baseUrl);
          quirks = {};
          attempt = 0;
          continue;
        }

        // One-shot parameter adaptation for pickier OpenAI-compatible servers.
        if (!hardFreeRoute && e.code === "bad_request" && ctx.adapter === openaiAdapter && !emittedAny) {
          const m = String(e.message);
          if (/max_completion_tokens/i.test(m) && quirks.maxParam !== "max_completion_tokens") { quirks.maxParam = "max_completion_tokens"; continue; }
          if (/max_tokens/i.test(m) && quirks.maxParam !== "max_tokens") { quirks.maxParam = "max_tokens"; continue; }
          if (/temperature/i.test(m) && !quirks.noTemperature) { quirks.noTemperature = true; continue; }
          if (/response_format|json_object|json mode/i.test(m) && !quirks.noJsonMode) { quirks.noJsonMode = true; continue; }
          if (/stream_options/i.test(m) && !quirks.noStreamUsage) { quirks.noStreamUsage = true; continue; }
        }
        if (!hardFreeRoute && e.code === "bad_request" && ctx.adapter === anthropicAdapter && /temperature/i.test(e.message) && !quirks.noTemperature) {
          quirks.noTemperature = true; continue;
        }

        // Never retry sooner than the provider asked, and never resend a request
        // that timed out: it may still be running (and billed) upstream.
        const waitTooLong = e.retryAfterMs != null && e.retryAfterMs > 30000;
        const canRetry = !hardFreeRoute && e.retryable && !waitTooLong && e.code !== "timeout" && !e.emitted && !emittedAny && attempt < MAX_ATTEMPTS && !(signal && signal.aborted);
        if (canRetry) {
          const backoff = Math.min(e.retryAfterMs != null ? e.retryAfterMs : 1000 * 2 ** (attempt - 1), 30000);
          await wait(backoff, signal);
          continue;
        }
        if (e.code !== "cancelled") { st.errors++; st.lastError = { code: e.code, at: Date.now() }; }
        e.message = scrub(e.message, pool.map((x) => x.key));
        e.attempts = attempt;
        if (lastCredentialError && credentialIndex > 0) e.message = `${e.message} (${credentialIndex + 1} API keys tried.)`;
        throw e;
      }
    }
  }

  /** Short-lived catalogue cache with in-flight sharing for automatic loads. */
  const catalogCache = new Map();
  const CATALOG_TTL_MS = 5 * 60 * 1000;
  async function listModelsCached(providerId) {
    const pool = resolvePool(providerId, "");
    const signature = JSON.stringify(pool.map((c) => [c.baseUrl, c.key]));
    let entry = catalogCache.get(providerId);
    if (!entry || entry.signature !== signature) catalogCache.set(providerId, (entry = { signature, at: 0, models: null, pending: null }));
    if (entry.models && Date.now() - entry.at < CATALOG_TTL_MS) return entry.models;
    if (!entry.pending) {
      entry.pending = listModels(providerId)
        .then((models) => { entry.models = models; entry.at = Date.now(); return models; })
        .catch((error) => {
          // A passing outage must not wipe a list that was valid minutes ago.
          if (entry.models && ["network", "dns", "timeout", "server", "rate_limit"].includes(error.code)) return entry.models;
          throw error;
        })
        .finally(() => { entry.pending = null; });
    }
    return entry.pending;
  }

  async function listModels(providerId, signal) {
    // A provider may have several API keys (and custom endpoints) saved.
    // A failure on the first key must not hide models exposed by another key.
    // This endpoint is a metadata GET: it does not submit prompts or consume
    // input/output tokens.
    const pool = resolvePool(providerId, "");
    const found = new Set();
    const failures = [];
    let cursor = 0;
    const concurrency = Math.min(3, pool.length);

    async function fetchFor(ctx) {
      const rq = ctx.adapter.modelsRequest({ baseUrl: ctx.baseUrl, key: ctx.key });
      const ctrl = new AbortController();
      const onAbort = () => ctrl.abort();
      if (signal) {
        if (signal.aborted) throw new AiError("cancelled", "Cancelled.", { providerId });
        signal.addEventListener("abort", onAbort, { once: true });
      }
      const timer = setTimeout(() => ctrl.abort(), 20000);
      try {
        let res;
        try {
          res = await doFetch(rq.url, { method: "GET", headers: rq.headers, signal: ctrl.signal, redirect: "error" });
        } catch (e) {
          if (signal && signal.aborted) throw new AiError("cancelled", "Cancelled.", { providerId });
          if (ctrl.signal.aborted) throw new AiError("timeout", "The provider did not respond in time.", { providerId });
          throw classifyTransport(e, [ctx.key], providerId);
        }
        if (!res.ok) {
          const body = await res.text().catch(() => "");
          throw classifyHttp(res.status, body, res.headers, [ctx.key], providerId);
        }
        let json;
        try { json = await res.json(); }
        catch { throw new AiError("invalid_response", "The provider returned an unreadable model list.", { providerId }); }
        return ctx.adapter.models(json, providerId);
      } finally {
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", onAbort);
      }
    }

    async function worker() {
      while (cursor < pool.length) {
        const index = cursor++;
        const ctx = pool[index];
        try {
          const ids = await fetchFor(ctx);
          for (const id of ids) if (typeof id === "string" && id.trim()) found.add(id.trim());
        } catch (err) {
          failures.push(err);
        }
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    if (signal && signal.aborted) throw new AiError("cancelled", "Cancelled.", { providerId });
    if (!found.size && failures.length === pool.length) throw failures[0];
    return Array.from(found).sort((a, b) => a.localeCompare(b));
  }

  /**
   * Step-by-step connectivity check that tells the user WHICH layer fails
   * (no internet / DNS / TLS / region block / bad key) instead of guessing.
   * Makes no billable generation call.
   */
  async function diagnose(providerId, signal) {
    const provider = PROVIDERS[providerId];
    if (!provider) throw new AiError("bad_request", "Unknown provider.");
    const cred = getCredentials(providerId);
    const baseUrl = ((cred && cred.baseUrl) || provider.baseUrl || "").replace(/\/+$/, "");
    const steps = [];
    if (!baseUrl) {
      return { ok: false, code: "not_configured", steps: [{ id: "config", ok: false, detail: "No base URL is set for this provider." }] };
    }
    let host = baseUrl;
    try {
      host = new URL(baseUrl).host;
    } catch {}
    // 1) can we reach the endpoint at all? Any HTTP answer (even 401/404) means yes.
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => ctrl.abort(), 12000);
    let reached = false;
    let code = null;
    try {
      const t0 = Date.now();
      try {
        const res = await doFetch(baseUrl, { method: "GET", signal: ctrl.signal });
        reached = true;
        let text = "";
        try {
          text = (await res.text()).slice(0, 2000);
        } catch {}
        const e = res.status === 451 || ((res.status === 403 || res.status === 400) && text) ? classifyHttp(res.status, text, res.headers, [], providerId) : null;
        if (e && e.code === "region") {
          code = "region";
          steps.push({ id: "reach", ok: false, detail: e.message, ms: Date.now() - t0 });
        } else {
          steps.push({ id: "reach", ok: true, detail: `${host} answered (HTTP ${res.status}).`, ms: Date.now() - t0 });
        }
      } catch (err) {
        const e = classifyTransport(err, [], providerId);
        code = e.code === "cancelled" ? "cancelled" : e.code;
        steps.push({ id: "reach", ok: false, detail: e.message });
      }
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    }
    if (!reached || code === "region") return { ok: false, code, steps };
    // 2) does the key work?
    if (!cred || !cred.key) {
      steps.push({ id: "auth", ok: false, detail: "No API key saved yet." });
      return { ok: false, code: "not_configured", steps };
    }
    try {
      const models = await listModels(providerId, signal);
      steps.push({ id: "auth", ok: true, detail: `Key accepted (${models.length} models listed).` });
      return { ok: true, code: null, steps, models };
    } catch (err) {
      const e = err instanceof AiError ? err : classifyTransport(err, [cred.key], providerId);
      steps.push({ id: "auth", ok: false, detail: scrub(e.message, [cred.key]) });
      return { ok: false, code: e.code, steps };
    }
  }

  /** External web search. The Tavily key is read from the encrypted main-process vault only. */
  async function searchWeb(query, signal) {
    const q = String(query || "").trim().replace(/\s+/g, " ").slice(0, 1200);
    if (q.length < 2) throw new AiError("bad_request", "Enter a more specific search query.");
    const saved = typeof getToolSecret === "function" ? getToolSecret("tavily") : null;
    if (!saved || !saved.key) throw new AiError("not_configured", "External Web Search is not configured. Add your Tavily API key in Chat Settings, or choose a model with native search.");
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => ctrl.abort(), 25000);
    try {
      let res;
      try {
        if (signal && signal.aborted) throw new AiError("cancelled", "Search cancelled.");
        res = await raceAbort(doFetch("https://api.tavily.com/search", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${saved.key}` },
          body: JSON.stringify({ query: q, topic: "general", search_depth: "basic", max_results: 5, include_answer: false, include_raw_content: false }),
          signal: ctrl.signal,
          redirect: "error",
        }), ctrl.signal);
      } catch (e) {
        if (signal && signal.aborted) throw new AiError("cancelled", "Search cancelled.");
        if (ctrl.signal.aborted) throw new AiError("timeout", "External search timed out. Try again.", { retryable: true });
        throw classifyTransport(e, [saved.key], "tavily");
      }
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        if (res.status === 401 || res.status === 403) throw new AiError("auth", "Tavily rejected the Web Search key. Check it in Chat Settings.", { status: res.status });
        if (res.status === 429) throw new AiError("rate_limit", "Tavily Web Search rate limit reached. Wait and try again.", { status: 429, retryable: true });
        throw new AiError("server", `External search failed (HTTP ${res.status}). ${scrub(body.slice(0, 240), [saved.key])}`, { status: res.status, retryable: res.status >= 500 });
      }
      const json = await raceAbort(res.json(), ctrl.signal);
      const sources = cleanWebSources((json && json.results) || []);
      if (!sources.length) throw new AiError("invalid_response", "External search returned no usable web results.");
      return { sources, answer: typeof json.answer === "string" ? json.answer.slice(0, 1500) : null };
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    }
  }

  /** Rich catalog for the Models tab. OpenRouter's public catalog carries verified live pricing. */
  async function catalog(providerId, signal) {
    const provider = PROVIDERS[providerId];
    if (!provider) throw new AiError("bad_request", "Unknown provider.");
    if (providerId === "openrouter") {
      const cred = getCredentials(providerId);
      const base = ((cred && cred.baseUrl) || provider.baseUrl).replace(/\/+$/, "");
      const res = await doFetch(`${base}/models`, { method: "GET", headers: cred && cred.key ? { Authorization: `Bearer ${cred.key}` } : {}, signal, redirect: "error" });
      if (!res.ok) throw classifyHttp(res.status, await res.text().catch(() => ""), res.headers, [], providerId);
      const j = await res.json();
      const per = (v) => (v == null || v === "" ? null : Number(v));
      const rows = ((j && j.data) || []).map((m) => {
        const pi = per(m.pricing && m.pricing.prompt), po = per(m.pricing && m.pricing.completion);
        const mods = (m.architecture && m.architecture.input_modalities) || [];
        return { id: m.id, name: m.name || m.id, context: m.context_length || null, vision: mods.includes("image"), input: pi, output: po, live: pi != null && po != null };
      });
      if (guard) guard.recordLivePricing(providerId, rows.filter((r) => r.live));
      return rows.map((r) => ({ id: r.id, name: r.name, context: r.context, vision: r.vision, inputPerM: r.input == null ? null : +(r.input * 1e6).toFixed(4), outputPerM: r.output == null ? null : +(r.output * 1e6).toFixed(4), pricing: r.live ? "live" : "unavailable" }));
    }
    const ids = await listModels(providerId, signal);
    return ids.map((id) => ({ id, name: id, context: null, vision: modelSupportsImages(providerId, id), inputPerM: null, outputPerM: null, pricing: "unavailable" }));
  }

  function modelAccess(providerId, model) {
    if (!guard) return { access: "unknown", basis: "guard-unavailable" };
    try {
      const ctx = resolve(providerId);
      return guard.accessOf(providerId, model, { baseUrl: ctx.baseUrl });
    } catch {
      return { access: "unknown", basis: "provider-not-configured" };
    }
  }

  /**
   * Durable model evidence (userData/ai-model-health.json).
   * "ok" requires a real successful user response; "listed" means the
   * provider's authenticated catalogue returned the model; "unknown" means
   * the catalogue did not prove either way. "unavailable" is reserved for an
   * explicit model-not-found response to a real user request. Every manual
   * refresh rechecks the catalogue without sending a generation prompt.
   */
  const fs = require("fs");
  const path = require("path");
  const crypto = require("crypto");
  const healthFile = userDataDir
    ? path.join(userDataDir, "ai-model-health.json")
    : null;
  /** @type {{ v: number, providers: Record<string, { keyFp: string, models: Record<string, { status: string, detail: string|null, at: number }> }> }} */
  let healthDisk = { v: 2, providers: {} };
  if (healthFile) {
    try {
      const parsed = JSON.parse(fs.readFileSync(healthFile, "utf8"));
      if (parsed && parsed.providers && typeof parsed.providers === "object") {
        healthDisk = { v: 2, providers: parsed.providers };
        // v1 wrote "unavailable" after a missing catalogue entry or a probe
        // generation failure. Those are not proof that a model is inaccessible.
        // Clear those false negatives once, but retain known successful usage.
        if (Number(parsed.v || 1) < 2) {
          for (const bucket of Object.values(healthDisk.providers)) {
            for (const entry of Object.values((bucket && bucket.models) || {})) {
              if (entry && (entry.status === "unavailable" || entry.status === "blocked")) {
                entry.status = "unknown";
                entry.detail = "Previous status came from an unreliable probe. Refresh the provider catalogue to re-check.";
              }
            }
          }
        }
      }
    } catch {}
  }
  let healthSaveTimer = null;
  function persistHealthSoon() {
    if (!healthFile) return;
    if (healthSaveTimer) clearTimeout(healthSaveTimer);
    healthSaveTimer = setTimeout(() => {
      healthSaveTimer = null;
      try {
        const tmp = `${healthFile}.tmp-${process.pid}`;
        const text = JSON.stringify(healthDisk);
        fs.writeFileSync(tmp, text, { mode: 0o600 });
        try { fs.renameSync(tmp, healthFile); }
        catch { fs.writeFileSync(healthFile, text, { mode: 0o600 }); try { fs.unlinkSync(tmp); } catch {} }
      } catch {}
    }, 120);
  }

  function currentKeyFingerprint(providerId) {
    try {
      const pool = typeof getCredentialPool === "function"
        ? getCredentialPool(providerId, "")
        : [];
      const parts = [];
      if (Array.isArray(pool)) {
        for (const c of pool) {
          if (c && c.key) parts.push(String(c.key));
          else if (c && c.keyId) parts.push(String(c.keyId));
        }
      }
      if (!parts.length) {
        const one = getCredentials && getCredentials(providerId);
        if (one && one.key) parts.push(String(one.key));
      }
      if (!parts.length) return "none";
      return crypto.createHash("sha256").update(parts.sort().join("|")).digest("hex").slice(0, 16);
    } catch {
      return "none";
    }
  }

  function ensureProviderBucket(providerId) {
    const fp = currentKeyFingerprint(providerId);
    let bucket = healthDisk.providers[providerId];
    if (!bucket || bucket.keyFp !== fp) {
      bucket = { keyFp: fp, models: {} };
      healthDisk.providers[providerId] = bucket;
      persistHealthSoon();
    }
    return bucket;
  }

  function setModelHealth(providerId, model, status, detail) {
    if (!providerId || !model) return;
    const bucket = ensureProviderBucket(providerId);
    const prev = bucket.models[model];

    // A catalogue listing is weaker evidence than a real successful response.
    // Never downgrade an actual success just because a provider's /models list
    // is incomplete or temporarily unavailable.
    if (prev && prev.status === "ok" && (status === "listed" || status === "unknown")) return;

    bucket.models[model] = {
      status,
      detail: detail || null,
      at: Date.now(),
    };
    persistHealthSoon();
  }

  function getModelHealthMap(providerId) {
    const bucket = ensureProviderBucket(providerId);
    const out = {};
    for (const [id, v] of Object.entries(bucket.models || {})) {
      out[id] = { status: v.status, detail: v.detail || null, at: v.at };
    }
    return out;
  }

  /** Wipe stored health for a provider (call when API keys change). */
  function invalidateModelHealth(providerId) {
    if (!providerId) return;
    delete healthDisk.providers[providerId];
    catalogCache.delete(providerId);
    persistHealthSoon();
  }

  function resetModelHealth() {
    if (healthSaveTimer) {
      clearTimeout(healthSaveTimer);
      healthSaveTimer = null;
    }
    healthDisk = { v: 2, providers: {} };
  }

  /**
   * Token-free model availability refresh.
   * It performs only an authenticated GET to the provider's model catalogue.
   * It never sends a prompt, calls /chat/completions, or spends generation tokens.
   * A missing id in /models is NOT proof of no access: some providers return
   * partial lists or require an account-specific model slug. Such entries stay
   * unknown and remain selectable from the All tab.
   */
  async function probeModels(providerId, models, signal) {
    const requested = Array.from(new Set(
      (models || []).filter((m) => typeof m === "string" && m.trim()).map((m) => m.trim()),
    )).slice(0, 2000);
    const bucket = ensureProviderBucket(providerId);
    let live = [];
    let catalogError = null;

    try {
      live = await listModels(providerId, signal);
    } catch (err) {
      catalogError = err && err.message ? String(err.message) : "Could not refresh the provider model list.";
    }

    const liveSet = new Set(live);
    const ids = Array.from(new Set([...live, ...requested]));
    for (const id of ids) {
      const previous = bucket.models[id];
      if (liveSet.has(id)) {
        if (!previous || previous.status !== "ok") {
          setModelHealth(providerId, id, "listed", "Listed by the provider for at least one saved API key; this metadata check uses zero generation tokens.");
        }
      } else if (catalogError) {
        if (!previous || previous.status !== "ok") {
          setModelHealth(providerId, id, "unknown", catalogError);
        }
      } else if (!previous || previous.status !== "ok") {
        setModelHealth(providerId, id, "unknown", "Not returned by the current catalogue. This does not prove that the model is inaccessible; you can still try its exact model ID.");
      }
    }

    const health = getModelHealthMap(providerId);
    const resultIds = Array.from(new Set([...live, ...requested]));
    const modelsResult = resultIds.map((id) => {
      const h = health[id] || { status: "unknown", detail: null };
      return { id, status: h.status, detail: h.detail || null };
    });
    const rank = { ok: 0, listed: 1, unknown: 2, blocked: 3, unavailable: 4 };
    modelsResult.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || a.id.localeCompare(b.id));

    return {
      models: modelsResult,
      liveCatalog: live,
      health,
      probedCount: 0,
      requestsMade: catalogError ? 0 : 1,
      tokensUsed: 0,
      checkType: "authenticated-model-catalog-get",
      fromCache: false,
      catalogError,
    };
  }

  // Real chat/generate traffic also updates durable health (still no re-probe).
  const _origGenerate = generate;
  async function generateTracked(args) {
    try {
      const out = await _origGenerate(args);
      setModelHealth(args.providerId, args.model, "ok", null);
      return out;
    } catch (err) {
      const code = err && err.code ? String(err.code) : "";
      if (code === "unsupported_model") {
        // The provider explicitly rejected this exact model during a real user
        // request. This is the only response treated as model-level no-access.
        setModelHealth(args.providerId, args.model, "unavailable", err.message || code);
      } else if (code && code !== "cancelled") {
        // Auth, quota, rate limits, billing policy, unsupported input, context,
        // and server faults are not model availability signals. Do not label
        // the model as inaccessible because of these unrelated errors.
        const bucket = ensureProviderBucket(args.providerId);
        if (!bucket.models[args.model] || bucket.models[args.model].status !== "ok") {
          setModelHealth(args.providerId, args.model, "unknown", err.message || code);
        }
      }
      throw err;
    }
  }

  return {
    generate: generateTracked,
    searchWeb,
    modelCapabilities: getModelCapabilities,
    listModels,
    listModelsCached,
    catalog,
    diagnose,
    modelAccess,
    probeModels,
    getModelHealthMap,
    invalidateModelHealth,
    resetModelHealth,
    stats: () => Object.fromEntries(stats),
    _adapters: ADAPTERS,
  };
}

module.exports = { createEngine, readSse };
