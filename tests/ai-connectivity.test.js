"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");
const { createKeystore } = require("../electron/ai/keystore");
const { createEngine } = require("../electron/ai/engine");

const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from("enc:" + s),
  decryptString: (b) => b.toString().slice(4),
};
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "mg-"));
const add = (ks, apiKey = "test-key-123456") => ks.addApiKey({ name: "", providerId: "openai", apiKey });
const req = (extra) => ({ messages: [{ role: "user", text: "hi" }], stream: false, ...extra });
const engine = (fetchImpl) => createEngine({ getCredentials: () => ({ key: "test-key-123456" }), guard: { check() {} }, fetchImpl, sleepImpl: async () => {} });

test("first saved key is usable for any model, also after restart", () => {
  const userDataDir = dir();
  add(createKeystore({ userDataDir, safeStorage }));
  assert.equal(createKeystore({ userDataDir, safeStorage }).getCredentialPool("openai", "gpt-4o").length, 1);
});
test("a later key is not silently added to the rotation", () => {
  const ks = createKeystore({ userDataDir: dir(), safeStorage });
  add(ks); add(ks, "second-key-123456");
  assert.deepEqual(ks.getCredentialPool("openai", "gpt-4o").map((c) => c.key), ["test-key-123456"]);
});
test("stranded keys from older builds are repaired", () => {
  const userDataDir = dir();
  const { id } = add(createKeystore({ userDataDir, safeStorage }));
  const file = path.join(userDataDir, "ai-key-vault.json");
  const v = JSON.parse(fs.readFileSync(file)); v.assignments = {}; fs.writeFileSync(file, JSON.stringify(v));
  assert.equal(createKeystore({ userDataDir, safeStorage }).getCredentialPool("openai", "gpt-4o")[0].id, id);
});
test("a deliberately unassigned key stays unassigned", () => {
  const ks = createKeystore({ userDataDir: dir(), safeStorage });
  add(ks); ks.assignApiKeys("openai", "__default__", []);
  assert.equal(ks.getCredentialPool("openai", "gpt-4o").length, 0);
});
test("session-only key works when OS encryption is unavailable", () => {
  const ks = createKeystore({ userDataDir: dir(), safeStorage: null });
  add(ks);
  assert.equal(ks.getCredentialPool("openai", "gpt-4o").length, 1);
});
test("output-limit exhaustion is reported once, without retries", async () => {
  let calls = 0;
  const e = engine(async () => { calls++; return Response.json({ choices: [{ message: { content: "" }, finish_reason: "length" }] }); });
  await assert.rejects(e.generate({ providerId: "openai", model: "gpt-5", request: req() }), /output limit/);
  assert.equal(calls, 1);
});
test("Claude thinking format follows the model generation", () => {
  const a = engine()._adapters.anthropic;
  const type = (model) => a.build({ baseUrl: "https://x", key: "k", model, req: req({ thinking: true, maxOutputTokens: 8000 }), capabilities: { thinking: "toggle" } }).body.thinking.type;
  for (const m of ["claude-sonnet-4-5", "claude-haiku-4-5-20251001", "claude-opus-4-20250514", "claude-3-7-sonnet-20250219"]) assert.equal(type(m), "enabled", m);
  for (const m of ["claude-sonnet-4-6", "claude-opus-4-8", "claude-haiku-5-5"]) assert.equal(type(m), "adaptive", m);
});
