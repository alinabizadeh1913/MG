"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createGuard, PAID_CONFIRMATION } = require("../electron/ai/billing");
const { createEngine } = require("../electron/ai/engine");
const { createAiDbStore } = require("../electron/ai/aidb");
const { registerAiIpc } = require("../electron/ai/ipc");
const { PROVIDERS } = require("../electron/ai/providers");
const registry = require("../electron/ai/registry.json");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "mg-bill-"));
const REQ = { messages: [{ role: "user", text: "hi" }], stream: false };
const okJson = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }), { status: 200 });

test("registry sanity: all providers have metadata and only exact free model IDs pass Free Only", () => {
  for (const id of Object.keys(PROVIDERS)) assert.ok(registry.providers[id], `registry entry for ${id}`);
  for (const p of Object.values(registry.providers)) for (const u of Object.values(p.links || {})) assert.match(u, /^https:\/\//);
  const g = createGuard({ userDataDir: tmp() });
  for (const m of registry.providers.gemini.free.models) assert.equal(g.check("gemini", m).allowed, true);
  assert.throws(() => g.check("gemini", "gemini-unknown-preview"), (e) => e.code === "billing_blocked");
  assert.equal(g.check("groq", "qwen/qwen3.8-27b").allowed, true);
  assert.throws(() => g.check("groq", "groq/unknown-paid-model"), (e) => e.code === "billing_blocked");
  assert.equal(g.check("openrouter", "openrouter/free").allowed, true);
  assert.equal(g.check("openrouter", "provider/model-name:free").allowed, true);
  assert.throws(() => g.check("custom", "provider/model-name:free"), (e) => e.code === "billing_blocked");
});

test("Zero-Cost Lock allows only the exact BazaarLink host and allow-listed free model", () => {
  const g = createGuard({ userDataDir: tmp() });
  assert.equal(g.snapshot().mode, "FREE_ONLY");
  assert.equal(g.snapshot().protection, "EXPLICIT_BILLING_MODE");
  const baseUrl = "https://api.bazaarlink.ai/v1";
  assert.equal(g.check("custom", "qwen/qwen3.7-flash:free", { baseUrl }).allowed, true);
  assert.throws(() => g.check("custom", "qwen/qwen3.7-flash", { baseUrl }), (e) => e.code === "billing_blocked");
  for (const [provider, model, url] of [
    ["custom", "qwen/qwen-plus", baseUrl],
    ["custom", "deepseek/deepseek-flash-free", baseUrl],
    ["custom", "qwen/qwen3.7-flash:free", "https://api.bazaarlink.ai.evil.test/v1"],
    ["custom", "qwen/qwen3.7-flash:free", "http://api.bazaarlink.ai/v1"],
    ["custom", "qwen/qwen3.7-flash:free", "https://api.bazaarlink.ai/v2"],
    ["gemini", "gemini-3.8-pro-preview", "https://generativelanguage.googleapis.com/v1beta"],
    ["openai", "gpt-4o", "https://api.openai.com/v1"],
    ["anthropic", "claude-sonnet", "https://api.anthropic.com/v1"],
  ]) assert.throws(() => g.check(provider, model, { baseUrl: url }), (e) => e.code === "billing_blocked", `${provider}/${model}/${url}`);
});

test("main-process engine blocks non-allow-listed or non-BazaarLink requests before fetch", async () => {
  const g = createGuard({ userDataDir: tmp() });
  let calls = 0;
  const eng = createEngine({ guard: g, getCredentials: () => ({ key: "sk-test-key", baseUrl: "https://api.bazaarlink.ai/v1" }), fetchImpl: async () => { calls++; return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 }); } });
  await assert.rejects(eng.generate({ providerId: "custom", model: "qwen/qwen-plus", request: REQ }), (e) => e.code === "billing_blocked");
  assert.equal(calls, 0);
  const allowed = await eng.generate({ providerId: "custom", model: "qwen/qwen3.7-flash:free", request: REQ });
  assert.equal(allowed.text, "ok");
  assert.equal(calls, 1);
});

test("Paid Mode remains off by default and requires the exact long confirmation phrase", () => {
  const dir = tmp();
  const g = createGuard({ userDataDir: dir });
  assert.throws(() => g.setAttested("custom", "qwen/qwen-plus", true), (e) => e.code === "billing_blocked");
  assert.throws(() => g.check("custom", "qwen/qwen-plus", { baseUrl: "https://api.bazaarlink.ai/v1" }), (e) => e.code === "billing_blocked");
  assert.throws(() => g.setMode("PAID_ENABLED", "yes"), (e) => e.code === "billing_blocked");
  assert.equal(g.snapshot().mode, "FREE_ONLY");
  g.setMode("PAID_ENABLED", PAID_CONFIRMATION);
  assert.equal(g.check("openai", "gpt-4o", { baseUrl: "https://api.openai.com/v1" }).allowed, true);
  const restarted = createGuard({ userDataDir: dir });
  assert.equal(restarted.snapshot().mode, "PAID_ENABLED");
  restarted.setMode("FREE_ONLY");
  assert.equal(restarted.snapshot().mode, "FREE_ONLY");
});

/* ------------------------------ IPC surface ------------------------------ */
function harness() {
  const handlers = {};
  const sender = { isDestroyed: () => false, send() {} };
  const opened = [];
  const dir = tmp();
  registerAiIpc({
    ipcMain: { handle: (c, f) => (handlers[c] = f), on() {} }, app: { getPath: () => dir, on() {} },
    safeStorage: { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() },
    getWindow: () => ({ isDestroyed: () => false, webContents: sender }), shell: { openExternal: async (u) => opened.push(u) },
    engineOverride: { generate: async () => ({ text: "x" }), listModels: async () => [], catalog: async () => [{ id: "gemini-3.5-flash-lite", name: "x" }, { id: "gemini-4-argon", name: "y" }], diagnose: async () => ({}), stats: () => ({}) },
  });
  const call = (c, p) => handlers[c]({ sender }, p || {});
  return { call, opened, dir };
}

test("ipc: Paid Mode requires the exact confirmation phrase and can be turned off again", async () => {
  const h = harness();
  assert.equal((await h.call("ai:policy")).data.mode, "FREE_ONLY");
  assert.equal((await h.call("ai:policy")).data.protection, "EXPLICIT_BILLING_MODE");
  const bad = await h.call("ai:policy-mode", { mode: "PAID_ENABLED", confirmPaid: "I agree" });
  assert.equal(bad.ok, false);
  const good = await h.call("ai:policy-mode", { mode: "PAID_ENABLED", confirmPaid: PAID_CONFIRMATION });
  assert.equal(good.ok, true);
  assert.equal(good.data.mode, "PAID_ENABLED");
  assert.equal((await h.call("ai:policy-mode", { mode: "FREE_ONLY" })).data.mode, "FREE_ONLY");
});

test("ipc: only official allow-listed links can be opened externally", async () => {
  const h = harness();
  assert.equal((await h.call("ai:open-external", { url: "https://evil.example.com/" })).ok, false);
  assert.equal((await h.call("ai:open-external", { url: "javascript:alert(1)" })).ok, false);
  assert.equal((await h.call("ai:open-external", { url: "https://ai.google.dev/gemini-api/docs/pricing" })).ok, true);
  assert.deepEqual(h.opened, ["https://ai.google.dev/gemini-api/docs/pricing"]);
});

/* ------------------------- independent AI database file ------------------------- */
const fakeDb = (n) => { const b = Buffer.alloc(4096, n); Buffer.from("SQLite format 3\0", "binary").copy(b); return b; };

test("ai db file: atomic save/load, rejects non-SQLite data, never touches the core db file", () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "margyn.db"), "CORE-DB-UNTOUCHED");
  const s = createAiDbStore({ userDataDir: dir });
  assert.equal(s.load().bytes, null);
  assert.throws(() => s.save(Buffer.from("hello")));
  s.save(fakeDb(1));
  assert.ok(fs.existsSync(path.join(dir, "margyn_ai.db")));
  assert.deepEqual(s.load().bytes, fakeDb(1));
  assert.equal(fs.readFileSync(path.join(dir, "margyn.db"), "utf8"), "CORE-DB-UNTOUCHED");
  assert.equal(fs.readdirSync(dir).filter((f) => f.includes(".tmp")).length, 0);
});

test("ai db file: corrupt file is quarantined and the rolling backup is restored", () => {
  const dir = tmp();
  let t = 1_000_000;
  const s = createAiDbStore({ userDataDir: dir, now: () => t });
  s.save(fakeDb(1));
  t += 6 * 60 * 1000; s.save(fakeDb(2));                       // second save copies v1 to .bak
  fs.writeFileSync(path.join(dir, "margyn_ai.db"), "garbage garbage garbage");
  const r = s.load();
  assert.equal(r.recovered, "backup"); assert.deepEqual(r.bytes, fakeDb(1));
  assert.ok(r.quarantined && fs.existsSync(r.quarantined), "bad file kept for inspection, not deleted");
  const s2 = createAiDbStore({ userDataDir: tmp() });
  fs.writeFileSync(s2.file, "garbage"); assert.equal(s2.load().recovered, "fresh");
});


test("ai db file: latest recovery backup falls back to the rolling .bak and quarantine preserves corrupt main bytes", () => {
  const dir = tmp();
  let t = 2_000_000;
  const s = createAiDbStore({ userDataDir: dir, now: () => t });
  s.save(fakeDb(1));
  t += 6 * 60 * 1000;
  s.save(fakeDb(2));
  assert.deepEqual(s.latestBackup().bytes, fakeDb(1), "rolling .bak is available without a timestamped backup");
  fs.writeFileSync(s.file, Buffer.concat([fakeDb(3), Buffer.from("corrupt-tail")]));
  const quarantined = s.quarantine();
  assert.ok(quarantined && fs.existsSync(quarantined));
  assert.ok(fs.readFileSync(quarantined).includes(Buffer.from("corrupt-tail")));
  assert.deepEqual(s.latestBackup().bytes, fakeDb(1));
});


test("ai db file: a failed Windows-style atomic replacement leaves the previous database intact", () => {
  const dir = tmp();
  const target = path.join(dir, "margyn_ai.db");
  const baseFs = fs;
  const injectedFs = new Proxy(baseFs, {
    get(base, prop) {
      if (prop === "renameSync") return (from, to) => {
        if (from === target) throw Object.assign(new Error("simulated Windows file lock"), { code: "EPERM" });
        return base.renameSync(from, to);
      };
      const value = base[prop];
      return typeof value === "function" ? value.bind(base) : value;
    },
  });
  const store = createAiDbStore({ userDataDir: dir, fs: injectedFs, path });
  store.save(fakeDb(4));
  assert.throws(() => store.save(fakeDb(5)), /simulated Windows file lock/);
  assert.deepEqual(fs.readFileSync(target), fakeDb(4));
});

test("ai db file: timestamped backups are rotated (newest 5 kept) and restorable", () => {
  const dir = tmp();
  let t = 1_700_000_000_000;
  const s = createAiDbStore({ userDataDir: dir, now: () => (t += 1000) });
  s.save(fakeDb(7));
  for (let i = 0; i < 8; i++) s.backupNow();
  assert.equal(s.info().backups.length, 5);
  assert.deepEqual(s.latestBackup().bytes, fakeDb(7));
});

test("AI DB backup scrub replaces historical snapshots with the sanitised current database", () => {
  const dir = tmp();
  const store = createAiDbStore({ userDataDir: dir });
  const current = fakeDb(9);
  current.write("CIPHERTEXT_ONLY", 128, "utf8");
  const old = fakeDb(3);
  old.write("PLAINTEXT_API_KEY_MARKER", 128, "utf8");
  store.save(current);
  fs.writeFileSync(path.join(dir, "margyn_ai.db.bak"), old, { mode: 0o600 });
  fs.mkdirSync(path.join(dir, "ai-backups"));
  fs.writeFileSync(path.join(dir, "ai-backups", "margyn_ai-old.db"), old, { mode: 0o600 });
  fs.writeFileSync(path.join(dir, "margyn_ai.db.corrupt-12345"), old, { mode: 0o600 });
  fs.writeFileSync(path.join(dir, "margyn_ai.db.tmp-12345"), old, { mode: 0o600 });
  const result = store.scrubBackups();
  assert.equal(result.updated, 4);
  assert.deepEqual(fs.readFileSync(path.join(dir, "margyn_ai.db.bak")), current);
  assert.deepEqual(fs.readFileSync(path.join(dir, "margyn_ai.db.corrupt-12345")), current);
  assert.deepEqual(fs.readFileSync(path.join(dir, "margyn_ai.db.tmp-12345")), current);
  assert.deepEqual(fs.readFileSync(path.join(dir, "ai-backups", "margyn_ai-old.db")), current);
  assert.ok(!fs.readFileSync(path.join(dir, "margyn_ai.db.bak")).includes(Buffer.from("PLAINTEXT_API_KEY_MARKER")));
});

test("dedicated BazaarLink provider is separately registered and uses the same strict free-route allow-list", () => {
  const { PROVIDERS } = require("../electron/ai/providers");
  assert.equal(PROVIDERS.bazaarlink.baseUrl, "https://api.bazaarlink.ai/v1");
  const guard = createGuard({ userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), "mg-bl-policy-")) });
  assert.equal(guard.check("bazaarlink", "qwen/qwen3.7-flash:free", { baseUrl: PROVIDERS.bazaarlink.baseUrl }).access, "free");
  assert.throws(() => guard.check("bazaarlink", "qwen/qwen-plus", { baseUrl: PROVIDERS.bazaarlink.baseUrl }), (e) => e.code === "billing_blocked");
});
