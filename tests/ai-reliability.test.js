"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createEngine } = require("../electron/ai/engine");

const REQ = { messages: [{ role: "user", text: "hi" }], stream: false };
const make = (fetchImpl) => createEngine({ getCredentials: () => ({ key: "test-key-123456" }), guard: { check() {} }, fetchImpl, sleepImpl: async () => {} });
const never = () => new Promise(() => {});
const call = (e, extra) => e.generate({ providerId: "openai", model: "gpt-5", request: REQ, ...extra });

async function cancelsPromptly(fetchImpl, request = REQ) {
  const e = make(fetchImpl), c = new AbortController();
  const p = call(e, { signal: c.signal, request });
  setTimeout(() => c.abort(), 20);
  await assert.rejects(p, (err) => err.code === "cancelled");
}
test("stop: connection that ignores the abort signal", { timeout: 2000 }, () => cancelsPromptly(never));
test("stop: response body that never arrives", { timeout: 2000 }, () => cancelsPromptly(async () => ({ ok: true, headers: new Headers(), json: never })));
test("stop: stalled stream, even if reader.cancel never settles", { timeout: 2000 }, () =>
  cancelsPromptly(async () => ({ ok: true, headers: new Headers(), body: { getReader: () => ({ read: never, cancel: never }) } }), { ...REQ, stream: true }));
test("rate limit: a long Retry-After is not retried early", async () => {
  let calls = 0;
  const e = make(async () => { calls++; return new Response("{}", { status: 429, headers: { "retry-after": "3600" } }); });
  await assert.rejects(call(e));
  assert.equal(calls, 1);
});
test("provider requests refuse redirects so keys are not forwarded", async () => {
  let init;
  const e = make(async (_u, i) => { init = i; return Response.json({ choices: [{ message: { content: "ok" } }] }); });
  await call(e);
  assert.equal(init.redirect, "error");
});
test("model catalogue: shared, cached, kept through an outage", async () => {
  let calls = 0, down = false;
  const e = make(async () => { calls++; if (down) throw new TypeError("fetch failed"); return Response.json({ data: [{ id: "gpt-5" }] }); });
  await Promise.all([e.listModelsCached("openai"), e.listModelsCached("openai")]);
  await e.listModelsCached("openai");
  assert.equal(calls, 1);
  const realNow = Date.now;
  try { down = true; Date.now = () => realNow() + 6 * 60 * 1000; assert.deepEqual(await e.listModelsCached("openai"), ["gpt-5"]); }
  finally { Date.now = realNow; }
});
test("stop: web search that never answers", { timeout: 2000 }, async () => {
  let reached = false;
  const e = createEngine({ getCredentials: () => null, getToolSecret: () => ({ key: "tvly-test-123456" }), guard: { check() {} }, fetchImpl: () => { reached = true; return never(); } });
  const c = new AbortController();
  const p = e.searchWeb("anything", c.signal);
  setTimeout(() => c.abort(), 20);
  await assert.rejects(p, (err) => err.code === "cancelled");
  assert.ok(reached);
});
