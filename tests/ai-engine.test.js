"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createEngine: rawCreateEngine } = require("../electron/ai/engine");
const TEST_GUARD = { check: () => ({ allowed: true }) };
const createEngine = (options = {}) => rawCreateEngine({ guard: TEST_GUARD, ...options });
const { createKeystore } = require("../electron/ai/keystore");
const { validateRequest } = require("../electron/ai/ipc");
const { classifyHttp, scrub } = require("../electron/ai/errors");

const KEY = "sk-test-SECRETSECRET123456";
const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", ...headers } });
const sse = (frames, splitEvery) => {
  const text = frames.join("");
  const enc = new TextEncoder();
  const bytes = enc.encode(text);
  const parts = [];
  const n = splitEvery || bytes.length;
  for (let i = 0; i < bytes.length; i += n) parts.push(bytes.slice(i, i + n));
  const stream = new ReadableStream({
    start(c) {
      parts.forEach((p) => c.enqueue(p));
      c.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
};
const engineWith = (handler, over = {}) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
    return handler(calls.length, url, init);
  };
  const e = createEngine({
    getCredentials: (id) => ({ key: KEY, baseUrl: over.baseUrl }),
    fetchImpl,
    sleepImpl: async () => {},
  });
  return { e, calls };
};
const REQ = { system: "SYS", messages: [{ role: "user", text: "hello" }], maxOutputTokens: 100, temperature: 0.2 };

test("openai: request shape, json mode, usage (non-stream)", async () => {
  const { e, calls } = engineWith(() =>
    json({ choices: [{ message: { content: "hi" }, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 2 } }),
  );
  const r = await e.generate({ providerId: "openai", model: "gpt-4o-mini", request: { ...REQ, json: true, stream: false } });
  assert.equal(r.text, "hi");
  assert.deepEqual(r.usage, { inputTokens: 5, outputTokens: 2 });
  const c = calls[0];
  assert.equal(c.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(c.init.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(c.body.max_completion_tokens, 100);
  assert.equal(c.body.max_tokens, undefined);
  assert.deepEqual(c.body.response_format, { type: "json_object" });
  assert.equal(c.body.messages[0].role, "system");
});

test("openai: reasoning-style models get no temperature", async () => {
  const { e, calls } = engineWith(() => json({ choices: [{ message: { content: "x" } }] }));
  await e.generate({ providerId: "openai", model: "o3-mini", request: { ...REQ, stream: false } });
  assert.equal(calls[0].body.temperature, undefined);
});

test("deepseek uses max_tokens and its own base URL", async () => {
  const { e, calls } = engineWith(() => json({ choices: [{ message: { content: "ok" } }] }));
  await e.generate({ providerId: "deepseek", model: "deepseek-chat", request: { ...REQ, stream: false } });
  assert.equal(calls[0].url, "https://api.deepseek.com/chat/completions");
  assert.equal(calls[0].body.max_tokens, 100);
});

test("openai streaming survives frames split across network chunks", async () => {
  const frames = [
    'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"lo, "}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"wörld"},"finish_reason":"stop"}]}\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":9,"completion_tokens":3}}\n\n',
    "data: [DONE]\n\n",
  ];
  const { e } = engineWith(() => sse(frames, 7));
  const got = [];
  const r = await e.generate({ providerId: "openai", model: "gpt-4o", request: REQ, onChunk: (d) => got.push(d) });
  assert.equal(r.text, "Hello, wörld");
  assert.equal(got.join(""), "Hello, wörld");
  assert.deepEqual(r.usage, { inputTokens: 9, outputTokens: 3 });
});

test("gemini: header auth, system instruction, inline image, json mime, streaming", async () => {
  const frames = [
    'data: {"candidates":[{"content":{"parts":[{"text":"A"}]}}]}\r\n\r\n',
    'data: {"candidates":[{"content":{"parts":[{"text":"B"},{"text":"hidden","thought":true}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":4,"candidatesTokenCount":2}}\r\n\r\n',
  ];
  const { e, calls } = engineWith(() => sse(frames, 11));
  const r = await e.generate({
    providerId: "gemini",
    model: "gemini-flash-latest",
    request: { ...REQ, json: true, messages: [{ role: "user", text: "see", images: [{ mime: "image/jpeg", data: "QUJD" }] }] },
  });
  assert.equal(r.text, "AB");
  assert.deepEqual(r.usage, { inputTokens: 4, outputTokens: 2 });
  const c = calls[0];
  assert.match(c.url, /models\/gemini-flash-latest:streamGenerateContent\?alt=sse$/);
  assert.ok(!c.url.includes(KEY), "key must not be in the URL");
  assert.equal(c.init.headers["x-goog-api-key"], KEY);
  assert.equal(c.body.systemInstruction.parts[0].text, "SYS");
  assert.equal(c.body.contents[0].parts[1].inlineData.mimeType, "image/jpeg");
  assert.equal(c.body.generationConfig.responseMimeType, "application/json");
});

test("anthropic: headers, image block, default max_tokens, stream events", async () => {
  const frames = [
    'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":12}}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi "}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"there"}}\n\n',
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":7}}\n\n',
  ];
  const { e, calls } = engineWith(() => sse(frames, 5));
  const r = await e.generate({
    providerId: "anthropic",
    model: "claude-haiku-5-5",
    request: { messages: [{ role: "user", text: "x", images: [{ mime: "image/png", data: "QQ==" }] }] },
  });
  assert.equal(r.text, "Hi there");
  assert.equal(r.truncated, true);
  assert.deepEqual(r.usage, { inputTokens: 12, outputTokens: 7 });
  const c = calls[0];
  assert.equal(c.init.headers["x-api-key"], KEY);
  assert.equal(c.init.headers["anthropic-version"], "2023-06-01");
  assert.equal(c.body.max_tokens, 4096);
  assert.equal(c.body.messages[0].content[0].type, "image");
});

test("error classification: auth / quota / context / model / server", () => {
  assert.equal(classifyHttp(401, '{"error":{"message":"Incorrect API key"}}', null, [KEY]).code, "auth");
  assert.equal(classifyHttp(429, '{"error":{"code":"insufficient_quota","message":"You exceeded your current quota"}}', null).code, "quota");
  assert.equal(classifyHttp(402, '{"error":{"message":"Insufficient Balance"}}', null).code, "quota");
  assert.equal(classifyHttp(429, '{"error":{"message":"Too many requests"}}', null).code, "rate_limit");
  assert.equal(classifyHttp(400, '{"error":{"message":"maximum context length is 8192 tokens"}}', null).code, "context_length");
  assert.equal(classifyHttp(404, '{"error":{"message":"model not found"}}', null).code, "unsupported_model");
  assert.equal(classifyHttp(503, "", null).code, "server");
  assert.equal(classifyHttp(400, '{"error":{"message":"image_url is not supported"}}', null).code, "unsupported_input");
  assert.equal(classifyHttp(429, "", new Headers({ "retry-after": "3" })).retryAfterMs, 3000);
});

test("rate limit is retried with Retry-After then succeeds", async () => {
  const waits = [];
  const calls = [];
  const e = createEngine({
    getCredentials: () => ({ key: KEY }),
    fetchImpl: async () => {
      calls.push(1);
      if (calls.length === 1) return json({ error: { message: "slow down" } }, 429, { "retry-after": "2" });
      return json({ choices: [{ message: { content: "done" } }] });
    },
    sleepImpl: async (ms) => waits.push(ms),
  });
  const r = await e.generate({ providerId: "openai", model: "gpt-4o", request: { ...REQ, stream: false } });
  assert.equal(r.text, "done");
  assert.equal(r.attempts, 2);
  assert.deepEqual(waits, [2000]);
});

test("quota errors are NOT retried and key never leaks", async () => {
  const { e, calls } = engineWith(() =>
    json({ error: { code: "insufficient_quota", message: `quota exceeded for ${KEY}` } }, 429),
  );
  await assert.rejects(
    e.generate({ providerId: "openai", model: "gpt-4o", request: { ...REQ, stream: false } }),
    (err) => {
      assert.equal(err.code, "quota");
      assert.ok(!JSON.stringify(err.toJSON()).includes("SECRETSECRET"));
      return true;
    },
  );
  assert.equal(calls.length, 1);
});

test("server errors retry up to 3 attempts then fail", async () => {
  const { e, calls } = engineWith(() => json({ error: { message: "boom" } }, 503));
  await assert.rejects(e.generate({ providerId: "deepseek", model: "deepseek-chat", request: { ...REQ, stream: false } }), (err) => err.code === "server");
  assert.equal(calls.length, 3);
});

test("network failure maps to retryable 'network'", async () => {
  let n = 0;
  const e = createEngine({
    getCredentials: () => ({ key: KEY }),
    fetchImpl: async () => {
      n++;
      throw new TypeError("fetch failed");
    },
    sleepImpl: async () => {},
  });
  await assert.rejects(e.generate({ providerId: "openai", model: "gpt-4o", request: { ...REQ, stream: false } }), (err) => err.code === "network");
  assert.equal(n, 3);
});

test("max_tokens/max_completion_tokens adaptation retries once", async () => {
  const { e, calls } = engineWith((n) =>
    n === 1
      ? json({ error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead." } }, 400)
      : json({ choices: [{ message: { content: "fine" } }] }),
    { baseUrl: "https://x.test/v1" },
  );
  const r = await e.generate({ providerId: "custom", model: "m", request: { ...REQ, stream: false } });
  // custom starts with max_tokens; adaptation flips to max_completion_tokens
  assert.equal(r.text, "fine");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.max_tokens, 100);
  assert.equal(calls[1].body.max_completion_tokens, 100);
  assert.equal(calls[1].body.max_tokens, undefined);
});

test("images on a text-only provider are refused before any network call", async () => {
  const { e, calls } = engineWith(() => json({}));
  await assert.rejects(
    e.generate({ providerId: "deepseek", model: "deepseek-chat", request: { messages: [{ role: "user", text: "x", images: [{ mime: "image/png", data: "QQ==" }] }] } }),
    (err) => err.code === "unsupported_input",
  );
  assert.equal(calls.length, 0);
});

test("cancellation aborts a streaming request", async () => {
  const ctrl = new AbortController();
  const e = createEngine({
    getCredentials: () => ({ key: KEY }),
    sleepImpl: async () => {},
    fetchImpl: async (url, init) => {
      const stream = new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"a"}}]}\n\n'));
          init.signal.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
        },
      });
      return new Response(stream, { status: 200 });
    },
  });
  const p = e.generate({ providerId: "openai", model: "gpt-4o", request: REQ, signal: ctrl.signal, onChunk: () => ctrl.abort() });
  await assert.rejects(p, (err) => err.code === "cancelled");
});

test("not configured provider fails clearly", async () => {
  const e = createEngine({ getCredentials: () => null, fetchImpl: async () => json({}) });
  await assert.rejects(e.generate({ providerId: "gemini", model: "m", request: REQ }), (err) => err.code === "not_configured");
});

test("listModels: filters per provider", async () => {
  const { e } = engineWith(() => json({ data: [{ id: "gpt-4o" }, { id: "text-embedding-3-small" }, { id: "whisper-1" }, { id: "o3-mini" }] }));
  assert.deepEqual(await e.listModels("openai"), ["gpt-4o", "o3-mini"]);
  const g = engineWith(() => json({ models: [{ name: "models/gemini-x", supportedGenerationMethods: ["generateContent"] }, { name: "models/emb", supportedGenerationMethods: ["embedContent"] }] }));
  assert.deepEqual(await g.e.listModels("gemini"), ["gemini-x"]);
});

test("scrub removes key shapes", () => {
  assert.ok(!scrub("url?key=AIzaSyABCDEFGHIJKLMNOPQRSTUV&x=1").includes("AIza"));
  assert.ok(!scrub("Bearer abcdefghijklmnop1234").includes("abcdefghijklmnop"));
});


test("engine rotates through selected API keys on quota/rate-limit errors before streaming", async () => {
  const calls = [];
  const pool = [
    { id: "k1", name: "First", key: "sk-first-SECRET123456", baseUrl: "https://compat.example/v1" },
    { id: "k2", name: "Second", key: "sk-second-SECRET123456", baseUrl: "https://compat.example/v1" },
  ];
  const eng = createEngine({
    guard: TEST_GUARD,
    getCredentials: () => pool[0],
    getCredentialPool: () => pool,
    fetchImpl: async (_url, init) => {
      calls.push(init.headers.Authorization);
      if (calls.length === 1) return json({ error: { message: "Too many requests" } }, 429);
      return json({ choices: [{ message: { content: "rotated successfully" }, finish_reason: "stop" }] });
    },
  });
  const result = await eng.generate({ providerId: "custom", model: "custom-model", request: { messages: [{ role: "user", text: "hello" }], stream: false } });
  assert.equal(result.text, "rotated successfully");
  assert.deepEqual(calls, ["Bearer " + pool[0].key, "Bearer " + pool[1].key]);
  assert.equal(result.keyName, "Second");
  assert.equal(result.keysTried, 2);
});

test("BazaarLink free route sends hard no-paid-fallback header and accepts only the selected model", async () => {
  const { e, calls } = engineWith(() => json({ model: "qwen/qwen3.7-flash", choices: [{ message: { content: "free answer" }, finish_reason: "stop" }] }), { baseUrl: "https://api.bazaarlink.ai/v1" });
  const r = await e.generate({ providerId: "custom", model: "qwen/qwen3.7-flash:free", request: { ...REQ, stream: false } });
  assert.equal(r.text, "free answer");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers["X-Free-Fallback"], "false");
  assert.equal(calls[0].url, "https://api.bazaarlink.ai/v1/chat/completions");
});

test("BazaarLink exhausted free quota stops on 429 without retry or paid fallback", async () => {
  const { e, calls } = engineWith(() => json({ error: { message: "free quota exhausted" } }, 429), { baseUrl: "https://api.bazaarlink.ai/v1" });
  await assert.rejects(e.generate({ providerId: "custom", model: "qwen/qwen3.7-flash:free", request: { ...REQ, stream: false } }), (err) => err.code === "free_limit_reached");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers["X-Free-Fallback"], "false");
});

test("BazaarLink downgrade or model substitution is discarded", async () => {
  const down = engineWith(() => json({ choices: [{ message: { content: "must not be shown" } }] }, 200, { "x-bl-free-fallback": "daily" }), { baseUrl: "https://api.bazaarlink.ai/v1" });
  await assert.rejects(down.e.generate({ providerId: "custom", model: "qwen/qwen3.7-flash:free", request: { ...REQ, stream: false } }), (err) => err.code === "free_fallback_violation");
  const wrong = engineWith(() => json({ model: "qwen/qwen-plus", choices: [{ message: { content: "wrong model" } }] }), { baseUrl: "https://api.bazaarlink.ai/v1" });
  await assert.rejects(wrong.e.generate({ providerId: "custom", model: "qwen/qwen3.7-flash:free", request: { ...REQ, stream: false } }), (err) => err.code === "free_model_mismatch");
});

test("BazaarLink streamed answer is buffered and never leaked if a later frame reports another model", async () => {
  const frames = [
    'data: {"model":"qwen/qwen3.7-flash","choices":[{"delta":{"content":"partial"}}]}\n\n',
    'data: {"model":"qwen/qwen-plus","choices":[{"delta":{"content":" paid"}}]}\n\n',
    "data: [DONE]\n\n",
  ];
  const { e } = engineWith(() => sse(frames, 13), { baseUrl: "https://api.bazaarlink.ai/v1" });
  const shown = [];
  await assert.rejects(e.generate({ providerId: "custom", model: "qwen/qwen3.7-flash:free", request: REQ, onChunk: (d) => shown.push(d) }), (err) => err.code === "free_model_mismatch");
  assert.deepEqual(shown, []);
});

test("BazaarLink payment/quota responses stop without retry", async () => {
  for (const status of [402, 403, 429]) {
    const { e, calls } = engineWith(() => json({ error: { message: "free daily quota exhausted" } }, status), { baseUrl: "https://api.bazaarlink.ai/v1" });
    await assert.rejects(e.generate({ providerId: "custom", model: "qwen/qwen3.7-flash:free", request: { ...REQ, stream: false } }), (err) => err.code === "free_limit_reached");
    assert.equal(calls.length, 1);
  }
});


test("BazaarLink free quota rotates only to the next explicitly assigned key and preserves no-paid-fallback", async () => {
  const calls = [];
  const pool = [
    { id: "free1", name: "Free 1", key: "sk-free-one-SECRET123", baseUrl: "https://api.bazaarlink.ai/v1" },
    { id: "free2", name: "Free 2", key: "sk-free-two-SECRET123", baseUrl: "https://api.bazaarlink.ai/v1" },
  ];
  const eng = createEngine({
    guard: { check: (...args) => ({ allowed: true, mode: "FREE_ONLY" }) },
    getCredentials: () => pool[0], getCredentialPool: () => pool,
    fetchImpl: async (_url, init) => {
      calls.push({ auth: init.headers.Authorization, fallback: init.headers["X-Free-Fallback"] });
      if (calls.length === 1) return json({ error: { message: "free daily quota exceeded" } }, 429);
      return json({ model: "qwen/qwen3.7-flash:free", choices: [{ message: { content: "free response" } }] });
    },
  });
  const result = await eng.generate({ providerId: "custom", model: "qwen/qwen3.7-flash:free", request: { messages: [{ role: "user", text: "hello" }], stream: false } });
  assert.equal(result.text, "free response");
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.fallback === "false"));
});

test("BazaarLink free route is single-shot even for transient and parameter errors", async () => {
  for (const status of [400, 500, 503]) {
    const { e, calls } = engineWith(() => json({ error: { message: status === 400 ? "max_tokens is not supported" : "temporary upstream error" } }, status), { baseUrl: "https://api.bazaarlink.ai/v1" });
    await assert.rejects(e.generate({ providerId: "custom", model: "qwen/qwen3.7-flash:free", request: { ...REQ, stream: false } }));
    assert.equal(calls.length, 1, `status ${status} must not issue a duplicate request`);
    assert.equal(calls[0].init.headers["X-Free-Fallback"], "false");
  }
});

test("BazaarLink positive usage.cost is rejected and never shown", async () => {
  const { e, calls } = engineWith(() => json({
    model: "qwen/qwen3.7-flash",
    choices: [{ message: { content: "must not be shown" } }],
    usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0.0001 },
  }), { baseUrl: "https://api.bazaarlink.ai/v1" });
  await assert.rejects(e.generate({ providerId: "custom", model: "qwen/qwen3.7-flash:free", request: { ...REQ, stream: false } }), (err) => err.code === "free_fallback_violation");
  assert.equal(calls.length, 1);
});

test("engine refuses generation when the zero-cost guard is unavailable", async () => {
  let calls = 0;
  const e = rawCreateEngine({ getCredentials: () => ({ key: KEY }), fetchImpl: async () => { calls++; return json({ choices: [{ message: { content: "unsafe" } }] }); } });
  await assert.rejects(e.generate({ providerId: "openai", model: "gpt-4o", request: { ...REQ, stream: false } }), (err) => err.code === "billing_blocked");
  assert.equal(calls, 0);
});

/* ------------------------------ keystore ------------------------------ */
const fakeSafe = (available = true) => ({
  isEncryptionAvailable: () => available,
  encryptString: (s) => Buffer.from("ENC:" + Buffer.from(s).toString("hex")),
  decryptString: (b) => Buffer.from(b.toString().slice(4), "hex").toString(),
});

test("keystore: encrypted at rest, never plaintext, status hides key", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-ks-"));
  const ks = createKeystore({ userDataDir: dir, safeStorage: fakeSafe(true) });
  assert.deepEqual(ks.set("openai", KEY), { persisted: true });
  const raw = fs.readFileSync(path.join(dir, "ai-credentials.json"), "utf8");
  assert.ok(!raw.includes("SECRETSECRET"));
  assert.deepEqual(Object.keys(ks.status("openai")).sort(), ["baseUrl", "configured", "enabled", "keyCount", "persisted", "stale"]);
  const ks2 = createKeystore({ userDataDir: dir, safeStorage: fakeSafe(true) });
  assert.equal(ks2.get("openai").key, KEY);
  ks2.remove("openai");
  assert.equal(ks2.status("openai").configured, false);
});

test("keystore refuses Electron Linux basic_text backend for persistent secrets", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-ks-basic-text-"));
  const safe = { ...fakeSafe(true), getSelectedStorageBackend: () => "basic_text" };
  const ks = createKeystore({ userDataDir: dir, safeStorage: safe });
  assert.deepEqual(ks.set("openai", KEY), { persisted: false });
  assert.equal(ks.addApiKey({ name: "Primary", providerId: "openai", apiKey: KEY }).persisted, false);
  assert.throws(() => ks.savePersonalKeyMagazine([{ id: "pkm_test", apiKey: KEY }]), /OS secure storage is unavailable/);
  assert.equal(fs.existsSync(path.join(dir, "ai-credentials.json")), false);
  assert.equal(fs.existsSync(path.join(dir, "ai-key-vault.json")), false);
});

test("keystore: no OS encryption => session-only, nothing written", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-ks-"));
  const ks = createKeystore({ userDataDir: dir, safeStorage: fakeSafe(false) });
  assert.deepEqual(ks.set("gemini", "AIzaFAKEKEYFAKEKEY1234"), { persisted: false });
  assert.ok(!fs.existsSync(path.join(dir, "ai-credentials.json")));
  assert.equal(ks.status("gemini").configured, true);
});

test("keystore: validates key and base URL", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-ks-"));
  const ks = createKeystore({ userDataDir: dir, safeStorage: fakeSafe(true) });
  assert.throws(() => ks.set("openai", "short"));
  assert.throws(() => ks.set("openai", "has space in key"));
  assert.throws(() => ks.set("custom", KEY, "ftp://x"));
  assert.throws(() => ks.set("custom", KEY, "http://api.example.com/v1"), /HTTPS is required/);
  ks.set("custom", KEY, "http://127.0.0.1:11434/v1");
  ks.set("custom", KEY, "https://example.com/v1/");
  assert.equal(ks.get("custom").baseUrl, "https://example.com/v1");
});

test("API key vault: named keys persist encrypted and preserve per-model multi-key order", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-vault-"));
  const safe = fakeSafe(true);
  const ks = createKeystore({ userDataDir: dir, safeStorage: safe });
  const a = ks.addApiKey({ name: "Primary", providerId: "custom", apiKey: KEY, baseUrl: "https://gateway.example/v1" });
  const b = ks.addApiKey({ name: "Backup", providerId: "custom", apiKey: "sk-test-BACKUPSECRET123456", baseUrl: "https://gateway.example/v1" });
  assert.equal(a.persisted, true); assert.equal(b.persisted, true);
  ks.assignApiKeys("custom", "qwen/model-a", [a.id, b.id]);
  const raw = fs.readFileSync(path.join(dir, "ai-key-vault.json"), "utf8");
  assert.ok(!raw.includes(KEY)); assert.ok(!raw.includes("BACKUPSECRET"));
  const restarted = createKeystore({ userDataDir: dir, safeStorage: safe });
  assert.deepEqual(restarted.getCredentialPool("custom", "qwen/model-a").map((x) => x.name), ["Primary", "Backup"]);
  assert.deepEqual(restarted.listApiKeys().map((x) => x.name).sort(), ["Backup", "Primary"]);
  restarted.removeApiKey(a.id);
  assert.deepEqual(restarted.assignedApiKeys("custom", "qwen/model-a"), [b.id]);
});

test("Personal API key magazine is encrypted at rest and remains viewable/editable after restart", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-personal-magazine-"));
  const safe = fakeSafe(true);
  const key = "sk-personal-MAGAZINE-SECRET-123456";
  const row = { id: "pkm_test123", label: "Main", company: "OpenAI", apiKey: key, baseUrl: "", note: "primary", createdAt: 100, updatedAt: 100 };
  const ks = createKeystore({ userDataDir: dir, safeStorage: safe });
  assert.deepEqual(ks.savePersonalKeyMagazine([row]), { persisted: true, count: 1 });
  const raw = fs.readFileSync(path.join(dir, "ai-key-vault.json"), "utf8");
  assert.ok(!raw.includes(key), "raw API key must never be written to the vault JSON");
  const restarted = createKeystore({ userDataDir: dir, safeStorage: safe });
  assert.deepEqual(restarted.getPersonalKeyMagazine(), [row]);
  const edited = { ...row, label: "Renamed", apiKey: "sk-personal-EDITED-SECRET-987654", updatedAt: 200 };
  restarted.savePersonalKeyMagazine([edited]);
  const afterEdit = createKeystore({ userDataDir: dir, safeStorage: safe });
  assert.deepEqual(afterEdit.getPersonalKeyMagazine(), [edited]);
  const finalRaw = fs.readFileSync(path.join(dir, "ai-key-vault.json"), "utf8");
  assert.ok(!finalRaw.includes(edited.apiKey));
});

test("Personal API key magazine refuses plaintext persistence when OS encryption is unavailable", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-personal-magazine-no-crypto-"));
  const ks = createKeystore({ userDataDir: dir, safeStorage: fakeSafe(false) });
  assert.throws(() => ks.savePersonalKeyMagazine([{ id: "pkm_1", apiKey: KEY }]), /OS secure storage is unavailable/);
  assert.equal(fs.existsSync(path.join(dir, "ai-key-vault.json")), false);
});

test("provider switchboard defaults every provider to OFF and persists explicit toggles", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-provider-state-"));
  const safe = fakeSafe(true);
  const ks = createKeystore({ userDataDir: dir, safeStorage: safe });
  assert.equal(ks.isProviderEnabled("openai"), false);
  assert.equal(ks.isProviderEnabled("gemini"), false);
  assert.equal(ks.status("custom").enabled, false);
  assert.equal(ks.setProviderEnabled("openai", true), true);
  assert.equal(ks.isProviderEnabled("openai"), true);
  assert.equal(ks.setProviderEnabled("openai", false), false);
  const restarted = createKeystore({ userDataDir: dir, safeStorage: safe });
  assert.equal(restarted.isProviderEnabled("openai"), false);
  assert.equal(restarted.isProviderEnabled("gemini"), false);
  restarted.setProviderEnabled("gemini", true);
  assert.equal(createKeystore({ userDataDir: dir, safeStorage: safe }).isProviderEnabled("gemini"), true);
});

test("legacy unnamed credentials migrate into the visible vault with a random 8-char label", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-legacy-vault-"));
  const safe = fakeSafe(true);
  const oldKey = "sk-test-LEGACYUNNAMEDKEY123456";
  const customKey = "sk-test-CUSTOMLEGACYKEY123456";
  fs.writeFileSync(path.join(dir, "ai-credentials.json"), JSON.stringify({
    v: 1,
    providers: {
      openai: { key: safe.encryptString(oldKey).toString("base64"), updatedAt: 1000 },
      custom: { key: safe.encryptString(customKey).toString("base64"), baseUrl: "https://gateway.example/v1", updatedAt: 2000 },
    },
  }));
  const ks = createKeystore({ userDataDir: dir, safeStorage: safe });
  const rows = ks.listApiKeys();
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.match(row.name, /^[A-Za-z][A-Za-z0-9]{7}$/);
    assert.equal(row.persisted, true);
    assert.equal(row.usable, true);
  }
  assert.equal(ks.getCredentialPool("openai", "gpt-4o-mini")[0].key, oldKey);
  assert.equal(ks.getCredentialPool("custom", "provider/model")[0].key, customKey);
  assert.equal(ks.status("openai").keyCount, 1);
  const migrated = JSON.parse(fs.readFileSync(path.join(dir, "ai-key-vault.json"), "utf8"));
  assert.ok(!JSON.stringify(migrated).includes(oldKey));
  const legacy = JSON.parse(fs.readFileSync(path.join(dir, "ai-credentials.json"), "utf8"));
  assert.deepEqual(legacy.providers, {});
});

test("API key vault repairs blank names already present in the vault", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-vault-blank-existing-"));
  const safe = fakeSafe(true);
  const secret = safe.encryptString(KEY).toString("base64");
  fs.writeFileSync(path.join(dir, "ai-key-vault.json"), JSON.stringify({
    v: 2,
    keys: { legacyId: { id: "legacyId", name: "  ", providerId: "openai", secret, createdAt: 10 } },
    assignments: {}, providerEnabled: {},
  }));
  const ks = createKeystore({ userDataDir: dir, safeStorage: safe });
  const [row] = ks.listApiKeys();
  assert.match(row.name, /^[A-Za-z][A-Za-z0-9]{7}$/);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "ai-key-vault.json"), "utf8"));
  assert.equal(saved.keys.legacyId.name, row.name);
});

test("API key vault permits blank names and generates a random readable label", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-vault-auto-name-"));
  const ks = createKeystore({ userDataDir: dir, safeStorage: fakeSafe(true) });
  const a = ks.addApiKey({ name: "", providerId: "openai", apiKey: KEY });
  const b = ks.addApiKey({ name: "   ", providerId: "openai", apiKey: "sk-test-SECONDKEY1234567890" });
  const names = ks.listApiKeys().map((row) => row.name);
  assert.equal(names.length, 2);
  assert.equal(new Set(names).size, 2);
  for (const name of names) assert.match(name, /^[A-Za-z][A-Za-z0-9]{7}$/);
  assert.ok(a.id && b.id);
});

test("Electron preload exposes working IPC bridges for vault keys and provider toggles", async () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "..", "electron", "preload.js"), "utf8");
  const calls = [];
  let exposed = null;
  const ipcRenderer = {
    invoke: (...args) => { calls.push(args); return Promise.resolve({ ok: true }); },
    send() {}, on() {}, removeListener() {},
  };
  const electron = {
    contextBridge: { exposeInMainWorld: (_name, api) => { exposed = api; } },
    ipcRenderer,
    webUtils: { getPathForFile: () => "" },
  };
  vm.runInNewContext(source, { require: (name) => name === "electron" ? electron : require(name), process });
  assert.ok(exposed);
  await exposed.aiKeyVaultList();
  await exposed.aiKeyVaultAdd({ name: "", providerId: "openai", apiKey: KEY });
  await exposed.aiKeyVaultRemove("key-id", "DELETE KEY");
  await exposed.aiKeyVaultAssigned("openai", "gpt-4o-mini");
  await exposed.aiKeyVaultAssign("openai", "gpt-4o-mini", ["key-id"]);
  await exposed.aiSetProviderEnabled("openai", false);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ["ai:key-vault-list"],
    ["ai:key-vault-add", { name: "", providerId: "openai", apiKey: KEY }],
    ["ai:key-vault-remove", { keyId: "key-id", confirmation: "DELETE KEY" }],
    ["ai:key-vault-assigned", { providerId: "openai", model: "gpt-4o-mini" }],
    ["ai:key-vault-assign", { providerId: "openai", model: "gpt-4o-mini", keyIds: ["key-id"] }],
    ["ai:provider-enabled", { providerId: "openai", enabled: false }],
  ]);
});

test("ipc validateRequest enforces limits", () => {
  assert.throws(() => validateRequest({ messages: [] }));
  assert.throws(() => validateRequest({ messages: [{ role: "system", text: "x" }] }));
  assert.throws(() => validateRequest({ messages: [{ role: "user", text: "x", images: [{ mime: "text/html", data: "a" }] }] }));
  assert.throws(() => validateRequest({ messages: [{ role: "user", text: "x".repeat(7 * 1024 * 1024) }] }));
  const ok = validateRequest({ messages: [{ role: "user", text: "hi" }], maxOutputTokens: 1e9, temperature: 9 });
  assert.equal(ok.maxOutputTokens, 65536);
  assert.equal(ok.temperature, 2);
});

/* ------------------- connectivity transparency (P4) ------------------- */
const { classifyTransport } = require("../electron/ai/errors");
const mkErr = (msg, code) => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error(msg), { code }) });

test("transport errors are told apart: dns / tls / timeout / network (never 'quota')", () => {
  assert.equal(classifyTransport(mkErr("getaddrinfo ENOTFOUND api.openai.com", "ENOTFOUND")).code, "dns");
  assert.equal(classifyTransport(new Error("net::ERR_NAME_NOT_RESOLVED")).code, "dns");
  assert.equal(classifyTransport(mkErr("unable to verify the first certificate", "UNABLE_TO_VERIFY_LEAF_SIGNATURE")).code, "tls");
  assert.equal(classifyTransport(new Error("net::ERR_CERT_AUTHORITY_INVALID")).code, "tls");
  assert.equal(classifyTransport(mkErr("connect ETIMEDOUT", "ETIMEDOUT")).code, "timeout");
  assert.equal(classifyTransport(mkErr("connect ECONNREFUSED", "ECONNREFUSED")).code, "network");
  assert.equal(classifyTransport(new Error("net::ERR_INTERNET_DISCONNECTED")).code, "network");
  for (const c of ["dns", "tls", "network", "timeout"]) assert.notEqual(c, "quota");
  assert.equal(classifyTransport(mkErr("x", "ENOTFOUND")).retryable, false);
  assert.equal(classifyTransport(mkErr("x", "ECONNRESET")).retryable, true);
});

test("regional restriction is its own non-retryable class and makes no VPN promise", () => {
  const e = classifyHttp(403, '{"error":{"message":"User location is not supported for the API use."}}', null);
  assert.equal(e.code, "region");
  assert.equal(e.retryable, false);
  assert.equal(classifyHttp(451, "", null).code, "region");
  assert.ok(!/vpn/i.test(e.message));
  assert.equal(classifyHttp(403, '{"error":{"message":"Invalid API key"}}', null).code, "auth");
});

test("dns failure is never retried", async () => {
  let n = 0;
  const e = createEngine({
    getCredentials: () => ({ key: KEY }),
    fetchImpl: async () => {
      n++;
      throw mkErr("getaddrinfo ENOTFOUND", "ENOTFOUND");
    },
    sleepImpl: async () => {},
  });
  await assert.rejects(e.generate({ providerId: "openai", model: "gpt-4o", request: { ...REQ, stream: false } }), (er) => er.code === "dns");
  assert.equal(n, 1);
});

test("diagnose: reports which layer fails", async () => {
  const mk = (fetchImpl, cred = { key: KEY }) => createEngine({ getCredentials: () => cred, fetchImpl, sleepImpl: async () => {} });
  let r = await mk(async () => { throw mkErr("ENOTFOUND", "ENOTFOUND"); }).diagnose("openai");
  assert.equal(r.ok, false); assert.equal(r.code, "dns"); assert.equal(r.steps.length, 1);
  r = await mk(async () => new Response('{"error":{"message":"Country, region, or territory not supported"}}', { status: 403 })).diagnose("openai");
  assert.equal(r.code, "region");
  r = await mk(async (u) => (u.endsWith("/models") ? json({ error: { message: "Incorrect API key" } }, 401) : new Response("hi", { status: 200 }))).diagnose("openai");
  assert.equal(r.code, "auth"); assert.equal(r.steps[0].ok, true);
  r = await mk(async (u) => (u.endsWith("/models") ? json({ data: [{ id: "gpt-4o" }] }) : new Response("ok", { status: 404 }))).diagnose("openai");
  assert.equal(r.ok, true); assert.deepEqual(r.models, ["gpt-4o"]);
  r = await mk(async () => new Response("ok", { status: 404 }), null).diagnose("openai");
  assert.equal(r.code, "not_configured");
});

test("ipc: at most 2 concurrent AI requests; extras get 'busy'", async () => {
  const { registerAiIpc } = require("../electron/ai/ipc");
  const handlers = {};
  const sender = { isDestroyed: () => false, send() {} };
  const ipcMain = { handle: (c, f) => (handlers[c] = f), on() {} };
  let release;
  const gate = new Promise((r) => (release = r));
  const engine = { generate: async () => { await gate; return { text: "x" }; }, listModels: async () => [], diagnose: async () => ({ ok: true, steps: [] }), stats: () => ({}) };
  registerAiIpc({ ipcMain, app: { getPath: () => os.tmpdir(), on() {} }, safeStorage: fakeSafe(true), getWindow: () => ({ isDestroyed: () => false, webContents: sender }), engineOverride: engine, keystoreOverride: { canEncrypt: () => true, status: () => ({}), clearMemory() {} } });
  const ev = { sender };
  const body = (id) => ({ requestId: id, providerId: "openai", model: "gpt-4o", request: { messages: [{ role: "user", text: "hi" }] } });
  const p1 = handlers["ai:generate"](ev, body("req-0001"));
  const p2 = handlers["ai:generate"](ev, body("req-0002"));
  await new Promise((r) => setTimeout(r, 5));
  const p3 = await handlers["ai:generate"](ev, body("req-0003"));
  assert.equal(p3.ok, false); assert.equal(p3.error.code, "busy");
  const untrusted = await handlers["ai:providers"]({ sender: {} }, {});
  assert.equal(untrusted.ok, false);
  release();
  assert.equal((await p1).ok, true); assert.equal((await p2).ok, true);
});


test("ipc: API key vault add/list/assign/delete requires typed confirmation and provider switches persist", async () => {
  const { registerAiIpc } = require("../electron/ai/ipc");
  const handlers = {};
  const sender = { isDestroyed: () => false, send() {} };
  const ipcMain = { handle: (c, f) => (handlers[c] = f), on() {} };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-vault-ipc-"));
  const ks = createKeystore({ userDataDir: dir, safeStorage: fakeSafe(true) });
  const engine = { generate: async () => ({ text: "x" }), listModels: async () => [], diagnose: async () => ({ ok: true, steps: [] }), stats: () => ({}) };
  registerAiIpc({ ipcMain, app: { getPath: () => dir, on() {} }, safeStorage: fakeSafe(true), getWindow: () => ({ isDestroyed: () => false, webContents: sender }), engineOverride: engine, keystoreOverride: ks });
  const ev = { sender };
  const added = await handlers["ai:key-vault-add"](ev, { name: "Primary Vault", providerId: "custom", apiKey: KEY, baseUrl: "https://api.bazaarlink.ai/v1" });
  assert.equal(added.ok, true);
  const keyId = added.data.id;
  const listed = await handlers["ai:key-vault-list"](ev, {});
  assert.equal(listed.ok, true);
  assert.equal(listed.data.keys[0].name, "Primary Vault");
  assert.ok(!JSON.stringify(listed).includes(KEY));
  const assigned = await handlers["ai:key-vault-assign"](ev, { providerId: "custom", model: "qwen/qwen3.7-flash:free", keyIds: [keyId] });
  assert.equal(assigned.ok, true);
  const loaded = await handlers["ai:key-vault-assigned"](ev, { providerId: "custom", model: "qwen/qwen3.7-flash:free" });
  assert.deepEqual(loaded.data.keyIds, [keyId]);
  const wrong = await handlers["ai:key-vault-remove"](ev, { keyId, confirmation: "DELETE PRIMARY" });
  assert.equal(wrong.ok, false);
  const right = await handlers["ai:key-vault-remove"](ev, { keyId, confirmation: "DELETE PRIMARY VAULT" });
  assert.equal(right.ok, true);
  const absent = await handlers["ai:key-vault-list"](ev, {});
  assert.equal(absent.data.keys.length, 0);
  const initial = await handlers["ai:providers"](ev, {});
  assert.equal(initial.data.providers.find((p) => p.id === "custom").status.enabled, false);
  const on = await handlers["ai:provider-enabled"](ev, { providerId: "custom", enabled: true });
  assert.equal(on.data.enabled, true);
  const enabledProviders = await handlers["ai:providers"](ev, {});
  assert.equal(enabledProviders.data.providers.find((p) => p.id === "custom").status.enabled, true);
  const off = await handlers["ai:provider-enabled"](ev, { providerId: "custom", enabled: false });
  assert.equal(off.data.enabled, false);
  const disabledProviders = await handlers["ai:providers"](ev, {});
  assert.equal(disabledProviders.data.providers.find((p) => p.id === "custom").status.enabled, false);
});

test("IPC Personal API key magazine preserves view/edit UX while using the encrypted main-process vault", async () => {
  const { registerAiIpc } = require("../electron/ai/ipc");
  const handlers = {};
  const sender = { isDestroyed: () => false, send() {} };
  const ipcMain = { handle: (c, f) => (handlers[c] = f), on() {} };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-personal-magazine-ipc-"));
  const safe = fakeSafe(true);
  const ks = createKeystore({ userDataDir: dir, safeStorage: safe });
  const engine = { generate: async () => ({ text: "x" }), listModels: async () => [], diagnose: async () => ({ ok: true, steps: [] }), stats: () => ({}) };
  registerAiIpc({ ipcMain, app: { getPath: () => dir, on() {} }, safeStorage: safe, getWindow: () => ({ isDestroyed: () => false, webContents: sender }), engineOverride: engine, keystoreOverride: ks });
  const ev = { sender };
  const row = { id: "pkm_ipc1", label: "Gemini main", company: "Google Gemini", apiKey: "AIza-PERSONAL-SECRET-123456", baseUrl: "", note: "", createdAt: 10, updatedAt: 10 };
  const saved = await handlers["ai:personal-key-magazine-save"](ev, { entries: [row] });
  assert.equal(saved.ok, true);
  const listed = await handlers["ai:personal-key-magazine-list"](ev, {});
  assert.equal(listed.ok, true);
  assert.deepEqual(listed.data.entries, [row]);
  const disk = fs.readFileSync(path.join(dir, "ai-key-vault.json"), "utf8");
  assert.ok(!disk.includes(row.apiKey));
  const denied = await handlers["ai:personal-key-magazine-list"]({ sender: {} }, {});
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, "forbidden");
});

test("dedicated BazaarLink provider enforces the exact free route and its independent provider id", async () => {
  const calls = [];
  const { createGuard } = require("../electron/ai/billing");
  const e = createEngine({
    guard: createGuard({ userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), "mg-bl-engine-")) }),
    getCredentials: () => ({ key: KEY }),
    fetchImpl: async (url, init) => {
      calls.push({ url, init, body: JSON.parse(init.body) });
      return json({ model: "qwen/qwen3.7-flash:free", choices: [{ message: { content: "free answer" }, finish_reason: "stop" }] });
    },
  });
  const r = await e.generate({ providerId: "bazaarlink", model: "qwen/qwen3.7-flash:free", request: { ...REQ, stream: false } });
  assert.equal(r.text, "free answer");
  assert.equal(calls[0].url, "https://api.bazaarlink.ai/v1/chat/completions");
  assert.equal(calls[0].init.headers["X-Free-Fallback"], "false");
  await assert.rejects(e.generate({ providerId: "bazaarlink", model: "qwen/qwen-plus", request: { ...REQ, stream: false } }), (err) => err.code === "billing_blocked");
});


test("model refresh uses only a token-free authenticated catalogue GET", async () => {
  const { e, calls } = engineWith(() => json({ data: [{ id: "gpt-4o-mini" }, { id: "gpt-4o" }] }));
  const result = await e.probeModels("openai", ["gpt-4o-mini", "gpt-account-alias"]);
  assert.equal(result.tokensUsed, 0);
  assert.equal(result.probedCount, 0);
  assert.equal(result.checkType, "authenticated-model-catalog-get");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].body, null);
  assert.equal(result.models.find((m) => m.id === "gpt-4o-mini").status, "listed");
  assert.equal(result.models.find((m) => m.id === "gpt-account-alias").status, "unknown");
  assert.ok(result.models.every((m) => m.status !== "unavailable"), "an incomplete catalogue must never prove no access");
});

test("model list refresh merges all saved API keys even when one key is rejected", async () => {
  const calls = [];
  const e = createEngine({
    getCredentialPool: () => [{ key: "key-one" }, { key: "key-two" }],
    getCredentials: () => ({ key: "key-one" }),
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (init.headers.Authorization === "Bearer key-one") {
        return json({ error: { message: "invalid api key" } }, 401);
      }
      return json({ data: [{ id: "gpt-4o-mini" }, { id: "gpt-4.1-mini" }] });
    },
  });
  const models = await e.listModels("openai");
  assert.deepEqual(models, ["gpt-4.1-mini", "gpt-4o-mini"]);
  assert.equal(calls.length, 2);
  assert.deepEqual(new Set(calls.map((c) => c.init.headers.Authorization)), new Set(["Bearer key-one", "Bearer key-two"]));
});

test("incomplete or temporarily failing catalogue leaves model access unverified, not NO ACCESS", async () => {
  const { e } = engineWith(() => json({ error: { message: "rate limit exceeded" } }, 429));
  const result = await e.probeModels("openai", ["gpt-4o-mini"]);
  assert.equal(result.tokensUsed, 0);
  assert.equal(result.models[0].status, "unknown");
  assert.match(result.models[0].detail, /rate.?limit/i);
  assert.notEqual(result.models[0].status, "unavailable");
});

test("real rate limit errors do not permanently mark a working model as unavailable", async () => {
  const { e } = engineWith(() => json({ error: { message: "Too many requests" } }, 429));
  await assert.rejects(
    e.generate({ providerId: "openai", model: "gpt-4o-mini", request: { ...REQ, stream: false } }),
    (err) => err.code === "rate_limit",
  );
  assert.equal(e.getModelHealthMap("openai")["gpt-4o-mini"].status, "unknown");
});

test("legacy v1 false-negative model health is migrated to unknown while real successes remain", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-model-health-"));
  const fp = require("crypto").createHash("sha256").update(KEY).digest("hex").slice(0, 16);
  fs.writeFileSync(path.join(dir, "ai-model-health.json"), JSON.stringify({
    v: 1,
    providers: {
      openai: {
        keyFp: fp,
        models: {
          "gpt-false-negative": { status: "unavailable", detail: "old probe failed", at: 1 },
          "gpt-known-good": { status: "ok", detail: null, at: 2 },
        },
      },
    },
  }));
  const e = createEngine({ getCredentials: () => ({ key: KEY }), fetchImpl: async () => json({ data: [] }), userDataDir: dir });
  const health = e.getModelHealthMap("openai");
  assert.equal(health["gpt-false-negative"].status, "unknown");
  assert.equal(health["gpt-known-good"].status, "ok");
});
