"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createCloudStorageService } = require("../electron/ai/cloudStorage");

const secret = "sk-test-very-secret-value-123456";
const credential = (id = "key-main", name = "Primary key", key = secret) => ({ id, name, key });
const response = (data, status = 200) => new Response(data === null ? "" : JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const providerService = (providerId, fetchImpl, pool = [credential()]) => createCloudStorageService({ getCredentialPool: (id, model) => id === providerId && model ? pool : [], fetchImpl, timeoutMs: 2000 });

function openAiFetch({ files = [], stores = [] } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(String(url));
    calls.push({ url: parsed, method: init.method || "GET", headers: new Headers(init.headers || {}) });
    if (parsed.pathname === "/v1/files" && (init.method || "GET") === "GET") return response({ data: files, has_more: false });
    if (parsed.pathname === "/v1/vector_stores" && (init.method || "GET") === "GET") return response({ data: stores, has_more: false });
    if ((init.method || "GET") === "DELETE" && /^\/v1\/(files|vector_stores)\//.test(parsed.pathname)) return response({ id: parsed.pathname.split("/").pop(), deleted: true });
    return response({ error: { code: "not_found" } }, 404);
  };
  return { fetchImpl, calls };
}

test("capabilities only advertise providers with documented remote cleanup APIs", () => {
  const service = createCloudStorageService({ getCredentialPool: () => [], fetchImpl: async () => { throw new Error("must not fetch"); } });
  assert.deepEqual(service.capabilities("openrouter").categories, []);
  assert.equal(service.capabilities("openrouter").supported, false);
  assert.deepEqual(service.capabilities("deepseek").categories, []);
  assert.equal(service.capabilities("gemini").categories.some((x) => x.id === "cached_contents"), true);
  assert.equal(service.capabilities("openai").categories.some((x) => x.id === "vector_stores"), true);
});

test("OpenAI scan covers the selected model's key pool and sanitizes returned metadata", async () => {
  const fake = openAiFetch({
    files: [{ id: "file-abc123", filename: "report.pdf", bytes: 2048, purpose: "user_data", created_at: 1700000000 }],
    stores: [{ id: "vs_abc123", name: "Research index", usage_bytes: 4096, file_counts: { total: 2 }, created_at: 1700000001 }],
  });
  const service = providerService("openai", fake.fetchImpl);
  const inventory = await service.scan("openai", "gpt-test");
  assert.equal(inventory.complete, true);
  assert.equal(inventory.accounts[0].categories.files[0].name, "report.pdf");
  assert.equal(inventory.accounts[0].categories.vector_stores[0].id, "vs_abc123");
  assert.equal(JSON.stringify(inventory).includes(secret), false);
  assert.equal(fake.calls.every((call) => call.headers.get("authorization") === `Bearer ${secret}`), true);
  assert.equal(fake.calls.every((call) => !call.url.href.includes(secret)), true);
});

test("OpenAI deletion requires exact confirmation, re-scans, and only then sends DELETE", async () => {
  const fake = openAiFetch({ files: [{ id: "file-abc123", filename: "report.pdf", bytes: 120, purpose: "user_data" }], stores: [] });
  const service = providerService("openai", fake.fetchImpl);
  const inventory = await service.scan("openai", "gpt-test");
  const item = inventory.accounts[0].categories.files[0];
  await assert.rejects(service.deleteCategory("openai", "gpt-test", "files", "CONFIRM", [{ keyId: item.keyId, id: item.id }]), (error) => error.code === "forbidden");
  assert.equal(fake.calls.some((call) => call.method === "DELETE"), false);
  const result = await service.deleteCategory("openai", "gpt-test", "files", "DELETE CLOUD FILES", [{ keyId: item.keyId, id: item.id }]);
  assert.equal(result.deleted, 1);
  assert.equal(result.failed, 0);
  assert.equal(fake.calls.filter((call) => call.method === "DELETE").length, 1);
  assert.equal(fake.calls.find((call) => call.method === "DELETE").url.pathname, "/v1/files/file-abc123");
});

test("remote deletion refuses a stale inventory snapshot and performs no DELETE", async () => {
  let scan = 0;
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    if (init.method === "DELETE") return response({ id: "file-new", deleted: true });
    if (u.pathname === "/v1/files") {
      scan++;
      return response({ data: [{ id: scan === 1 ? "file-old" : "file-new", filename: "x.txt", bytes: 1 }], has_more: false });
    }
    if (u.pathname === "/v1/vector_stores") return response({ data: [], has_more: false });
    return response({}, 404);
  };
  const service = providerService("openai", fetchImpl);
  const inventory = await service.scan("openai", "gpt-test");
  const item = inventory.accounts[0].categories.files[0];
  await assert.rejects(service.deleteCategory("openai", "gpt-test", "files", "DELETE CLOUD FILES", [{ keyId: item.keyId, id: item.id }]), (error) => error.code === "conflict");
});

test("Gemini Files and cached contents use the API-key header and fixed official endpoints", async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = init.method || "GET";
    calls.push({ url: u, method, headers: new Headers(init.headers || {}) });
    if (method === "DELETE") return response({});
    if (u.pathname === "/v1beta/files") return response({ files: [{ name: "files/gem-file_1", displayName: "notes.pdf", sizeBytes: "900" }] });
    if (u.pathname === "/v1beta/cachedContents") return response({ cachedContents: [{ name: "cachedContents/cache_1", model: "models/gemini-test", ttl: "3600s" }] });
    return response({}, 404);
  };
  const service = providerService("gemini", fetchImpl);
  const inventory = await service.scan("gemini", "gemini-test");
  assert.equal(inventory.counts.files, 1);
  assert.equal(inventory.counts.cached_contents, 1);
  assert.equal(calls.every((call) => call.headers.get("x-goog-api-key") === secret), true);
  assert.equal(calls.every((call) => !call.url.href.includes(secret)), true);
  const file = inventory.accounts[0].categories.files[0];
  const result = await service.deleteCategory("gemini", "gemini-test", "files", "DELETE CLOUD FILES", [{ keyId: file.keyId, id: file.id }]);
  assert.equal(result.deleted, 1);
  assert.ok(calls.some((call) => call.method === "DELETE" && call.url.pathname === "/v1beta/files/gem-file_1"));
});

test("Anthropic stable Files API paginates with current version header and deletes by file id", async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url)); const method = init.method || "GET";
    calls.push({ url: u, method, headers: new Headers(init.headers || {}) });
    if (method === "DELETE") return response({ id: "file_2", type: "file_deleted" });
    const page = u.searchParams.get("page");
    return page ? response({ data: [{ id: "file_2", filename: "b.pdf", size_bytes: 20 }], next_page: null })
      : response({ data: [{ id: "file_1", filename: "a.pdf", size_bytes: 10 }], next_page: "page_next" });
  };
  const service = providerService("anthropic", fetchImpl);
  const inventory = await service.scan("anthropic", "claude-test");
  assert.equal(inventory.accounts[0].categories.files.length, 2);
  assert.equal(calls.every((call) => call.headers.get("authorization") === `Bearer ${secret}`), true);
  assert.equal(calls.every((call) => call.headers.get("anthropic-version") === "2026-10-21"), true);
  const item = inventory.accounts[0].categories.files.find((row) => row.id === "file_2");
  const result = await service.deleteCategory("anthropic", "claude-test", "files", "DELETE CLOUD FILES", [{ keyId: item.keyId, id: item.id }, ...inventory.accounts[0].categories.files.filter((row) => row.id === "file_1").map((row) => ({ keyId: row.keyId, id: row.id }))]);
  assert.equal(result.deleted, 2);
  assert.equal(calls.filter((call) => call.method === "DELETE").length, 2);
});

test("Groq batch files are listed and deleted through the Groq Files API", async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url)); const method = init.method || "GET";
    calls.push({ url: u, method, headers: new Headers(init.headers || {}) });
    if (method === "DELETE") return response({ id: "file_groq_1", deleted: true });
    if (u.pathname === "/openai/v1/files") return response({ data: [{ id: "file_groq_1", filename: "batch.jsonl", bytes: 500, purpose: "batch" }] });
    return response({}, 404);
  };
  const service = providerService("groq", fetchImpl);
  const inventory = await service.scan("groq", "llama-test");
  const item = inventory.accounts[0].categories.files[0];
  const result = await service.deleteCategory("groq", "llama-test", "files", "DELETE CLOUD FILES", [{ keyId: item.keyId, id: item.id }]);
  assert.equal(result.deleted, 1);
  assert.equal(calls.find((call) => call.method === "DELETE").url.pathname, "/openai/v1/files/file_groq_1");
});

test("unsupported providers never receive network calls or fabricated cloud delete actions", async () => {
  let calls = 0;
  const service = providerService("openrouter", async () => { calls++; throw new Error("unexpected network call"); });
  assert.equal((await service.scan("openrouter", "some-model")).supported, false);
  await assert.rejects(service.deleteCategory("openrouter", "some-model", "files", "DELETE CLOUD FILES", []), /no supported remote cleanup/);
  assert.equal(calls, 0);
});

test("partial provider scan disables bulk deletion and no deletion is attempted", async () => {
  let deletes = 0;
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    if (init.method === "DELETE") { deletes++; return response({ deleted: true }); }
    if (u.pathname === "/v1/files") return response({ data: [{ id: "file-1", filename: "ok.txt" }] });
    if (u.pathname === "/v1/vector_stores") return response({ error: { code: "permission_denied" } }, 403);
    return response({}, 404);
  };
  const service = providerService("openai", fetchImpl);
  const inventory = await service.scan("openai", "model");
  assert.equal(inventory.complete, false);
  await assert.rejects(service.deleteCategory("openai", "model", "vector_stores", "DELETE VECTOR STORES", []), (error) => error.code === "conflict");
  assert.equal(deletes, 0);
});

test("provider errors never echo API secrets to the renderer", async () => {
  const service = providerService("openai", async () => response({ error: { code: "invalid_api_key", message: `bad key ${secret}` } }, 401));
  const inventory = await service.scan("openai", "model");
  assert.equal(inventory.complete, false);
  assert.equal(inventory.categoryComplete.files, false);
  const publicError = inventory.accounts[0].errors.join(" ");
  assert.match(publicError, /HTTP 401/);
  assert.equal(publicError.includes(secret), false);
  assert.equal(JSON.stringify(inventory).includes(secret), false);
});

test("a failed category does not block cleanup of a separately verified category", async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url)); const method = init.method || "GET";
    calls.push({ path: u.pathname, method });
    if (u.pathname === "/v1/files" && method === "GET") return response({ data: [{ id: "file-verified", filename: "safe.txt", bytes: 10 }], has_more: false });
    if (u.pathname === "/v1/vector_stores" && method === "GET") return response({ error: { code: "permission_denied" } }, 403);
    if (u.pathname === "/v1/files/file-verified" && method === "DELETE") return response({ id: "file-verified", deleted: true });
    return response({}, 404);
  };
  const service = providerService("openai", fetchImpl);
  const inventory = await service.scan("openai", "model");
  assert.equal(inventory.complete, false);
  assert.equal(inventory.categoryComplete.files, true);
  assert.equal(inventory.categoryComplete.vector_stores, false);
  const item = inventory.accounts[0].categories.files[0];
  const result = await service.deleteCategory("openai", "model", "files", "DELETE CLOUD FILES", [{ keyId: item.keyId, id: item.id }]);
  assert.equal(result.deleted, 1);
  assert.equal(calls.some((call) => call.path === "/v1/files/file-verified" && call.method === "DELETE"), true);
  assert.equal(calls.some((call) => call.path === "/v1/vector_stores/vs_should-not-delete" && call.method === "DELETE"), false);
});

test("missing or inaccessible keys never produce a successful empty inventory", async () => {
  const service = providerService("openai", async () => response({ data: [], has_more: false }), []);
  await assert.rejects(service.scan("openai", "model"), (error) => error.code === "not_configured");
});
