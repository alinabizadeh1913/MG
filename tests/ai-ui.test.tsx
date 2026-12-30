import { win } from "./shims/dom";
import test from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { MarkdownView } from "../src/components/ai/Markdown";
import { QuizRunner } from "../src/components/ai/QuizRunner";
import { ErrorBanner } from "../src/components/ai/ErrorBanner";
import { ProviderSetup } from "../src/components/ai/ProviderSetup";
import { AiProvider, type AiCtxValue } from "../src/components/ai/aiContext";
import { DEFAULT_AI_SETTINGS, type QuizQuestion, type ProviderMeta } from "../src/ai/types";
import * as store from "../src/db/ai";
import { setAiDbStorage } from "../src/db/aiDb";
import { candidateChain } from "../src/ai/client";
const resetShim = () => { let bytes: Uint8Array | null = null; setAiDbStorage({ load: async () => ({ bytes, recovered: "none" as const }), save: async (b) => { bytes = new Uint8Array(b); } }); };

const doc = win.document as Document;
test.after(() => { win.close(); });
let seq = 0;
async function mount(el: React.ReactElement) {
  const host = doc.createElement("div");
  host.id = `h${seq++}`;
  doc.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => { root.render(el); });
  return { host, unmount: async () => { await act(async () => root.unmount()); host.remove(); } };
}
const tick = (ms = 15) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const click = (el: Element) => act(async () => { el.dispatchEvent(new win.MouseEvent("click", { bubbles: true })); });
const byText = (root: ParentNode, sel: string, text: string) => [...root.querySelectorAll(sel)].find((e) => (e.textContent || "").trim().includes(text)) as HTMLElement | undefined;
async function typeInto(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el.tagName === "TEXTAREA" ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
  const set = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
  await act(async () => { set.call(el, value); el.dispatchEvent(new win.Event("input", { bubbles: true })); });
}

/* ------------------------------ markdown ------------------------------ */
test("lesson markdown: RTL-aware, structured, and never injects HTML", async () => {
  const md = "## عنوان درس\n\nسلام **دنیا** و `code`\n\n> **Important:** نکته مهم\n\n| a | b |\n|--|--|\n| 1 | 2 |\n\n```py\nprint(1)\n```\n\nرابطه $x^2$ و <script>window.pwned=1</script> <img src=x onerror=window.pwned=1>";
  const { host, unmount } = await mount(<MarkdownView text={md} />);
  assert.ok(host.querySelectorAll('[dir="auto"]').length >= 4, "blocks use dir=auto so Persian/English mix correctly");
  assert.ok(host.querySelector("h3"), "heading"); assert.ok(host.querySelector("table"), "table"); assert.ok(host.querySelector("blockquote"), "callout"); assert.ok(host.querySelector("pre code"), "code");
  assert.match(host.textContent || "", /x²/, "math is rendered readably");
  assert.equal(host.querySelector("script"), null); assert.equal(host.querySelector("img"), null);
  assert.match(host.textContent || "", /<script>window\.pwned=1<\/script>/, "shown as plain text");
  assert.equal((win as any).pwned, undefined);
  await unmount();
});

/* ------------------------------- error banner ------------------------------- */
test("error banner: honest wording and working recovery actions", async () => {
  const calls: string[] = [];
  const h = { retry: () => calls.push("retry"), switchProvider: () => calls.push("switch"), diagnose: () => calls.push("diagnose"), openProviders: () => calls.push("open") };
  let m = await mount(<ErrorBanner error={{ code: "rate_limit", message: "Slow down.", retryAfterMs: 4000 }} handlers={h} />);
  assert.match(m.host.textContent || "", /Rate limit reached/); assert.match(m.host.textContent || "", /Suggested wait: 4s/);
  await click(byText(m.host, "button", "Retry")!); await click(byText(m.host, "button", "Use another provider")!);
  assert.deepEqual(calls, ["retry", "switch"]); await m.unmount();
  m = await mount(<ErrorBanner error={{ code: "dns", message: "Address not found." }} handlers={h} />);
  assert.ok(byText(m.host, "button", "Check connection")); assert.ok(!/quota|balance|allowance/i.test(m.host.textContent || ""));
  await click(byText(m.host, "button", "Check connection")!); assert.equal(calls.at(-1), "diagnose"); await m.unmount();
  m = await mount(<ErrorBanner error={{ code: "cancelled", message: "Cancelled." }} handlers={h} />);
  assert.equal(m.host.innerHTML, ""); await m.unmount();
});

/* -------------------------------- quiz runner -------------------------------- */
const Q: QuizQuestion[] = [
  { id: "a1", type: "multiple_choice", format: "mcq", difficulty: "easy", prompt: "Where does photosynthesis happen?", choices: ["Mitochondria", "Chloroplasts", "Nucleus", "Ribosomes"], correct: [1], explanation: "Chloroplasts host it.", sourcePages: [3], evidence: "in chloroplasts", flags: [] },
  { id: "a2", type: "true_false", format: "tf", difficulty: "hard", prompt: "The Calvin cycle fixes carbon dioxide.", tf: true, explanation: "It fixes CO2.", sourcePages: [4], flags: ["unverified"] },
  { id: "a3", type: "essay", format: "open", difficulty: "expert", prompt: "Explain the light reactions in detail.", answer: "They capture light energy.", keyPoints: ["photosystems", "ATP"], explanation: "", sourcePages: [3], flags: [] },
];
const runner = (over: Partial<React.ComponentProps<typeof QuizRunner>> = {}) => (
  <QuizRunner resultId="r1" title="Bio quiz" questions={Q} showAnswers="after_submit" onRetry={() => {}} onMore={() => {}} onExit={() => {}} {...over} />
);

test("quiz runner: answer, navigate (click + keyboard), mark, submit, score, review, persist", async () => {
  resetShim();
  const { host, unmount } = await mount(runner());
  await tick();
  assert.match(host.textContent || "", /Q1 \/ 3/);
  assert.equal(host.querySelectorAll('[role="group"][aria-label="Question navigator"] button').length, 3);
  // answer Q1 (select the right option) and mark it
  const opt = byText(host, '[role="radio"]', "Chloroplasts")!;
  await click(opt); assert.equal(byText(host, '[role="radio"]', "Chloroplasts")!.getAttribute("aria-checked"), "true");
  await click(byText(host, "button", "Mark")!); assert.equal(byText(host, "button", "Marked")!.getAttribute("aria-pressed"), "true");
  // keyboard navigation on the runner container
  const box = host.querySelector('[tabindex="0"]') as HTMLElement;
  await act(async () => { box.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
  assert.match(host.textContent || "", /Q2 \/ 3/); assert.match(host.textContent || "", /Not verified against the page/);
  await click(byText(host, '[role="radio"]', "True")!);
  await click(byText(host, "button", "Next")!);
  assert.match(host.textContent || "", /Q3 \/ 3/);
  // submit while Q3 is unanswered and Q1 is marked -> confirmation dialog first
  await click(byText(host, "button", "Submit quiz")!);
  assert.ok(host.ownerDocument.querySelector('[role="dialog"]'), "confirmation shown");
  assert.match(doc.body.textContent || "", /1 question\(s\) are unanswered/);
  await click(byText(doc.body, '[role="dialog"] button', "Keep working")!);
  assert.equal(doc.querySelector('[role="dialog"]'), null);
  await typeInto(host.querySelector("textarea") as HTMLTextAreaElement, "Light is captured by photosystems.");
  await click(byText(host, "button", "Submit quiz")!);               // marked Q1 still triggers confirm
  await click(byText(doc.body, '[role="dialog"] button', "Submit")!);
  await tick(30);
  // results: Q1 + Q2 correct, open question not self-graded
  assert.match(host.textContent || "", /100%/); assert.match(host.textContent || "", /2 of 2 correct/); assert.match(host.textContent || "", /1 open question\(s\) not self-graded/);
  // review: go to Q1, correct answer + explanation visible
  await click(host.querySelector('[aria-label^="Question 1"]')!);
  assert.match(host.textContent || "", /Chloroplasts host it/); assert.match(host.textContent || "", /Correct/);
  // self-grade the open question as missed -> score recalculated live
  await click(host.querySelector('[aria-label^="Question 3"]')!);
  assert.match(host.textContent || "", /They capture light energy/);
  await click(byText(host, "button", "I missed it")!);
  assert.match(host.textContent || "", /67%/);
  // attempt persisted
  const att = await store.listAttempts("r1");
  assert.equal(att.length, 1); assert.equal(att[0].score, 100); assert.equal(att[0].total, 2); assert.deepEqual(att[0].marked, ["a1"]);
  await unmount();
});

test("quiz runner: wrong answers are flagged, retry-incorrect and 'another set' callbacks fire", async () => {
  resetShim();
  const calls: unknown[] = [];
  const { host, unmount } = await mount(runner({ onRetry: (ids) => calls.push(["retry", ids]), onMore: () => calls.push("more") }));
  await tick();
  await click(byText(host, '[role="radio"]', "Nucleus")!);      // wrong
  await click(host.querySelector('[aria-label^="Question 2"]')!);
  await click(byText(host, '[role="radio"]', "False")!);        // wrong
  await click(byText(host, "button", "Submit quiz")!);
  await click(byText(doc.body, '[role="dialog"] button', "Submit")!);   // Q3 unanswered -> confirm
  await tick(30);
  assert.match(host.textContent || "", /0%/);
  await click(byText(host, "button", "Retry 2 incorrect")!);
  assert.deepEqual(calls[0], ["retry", ["a1", "a2"]]);
  await click(byText(host, "button", "Generate another set")!);
  assert.equal(calls[1], "more");
  await unmount();
});

test("quiz runner: 'immediately' mode reveals and locks a question after checking", async () => {
  resetShim();
  const { host, unmount } = await mount(runner({ showAnswers: "immediately" }));
  await tick();
  assert.equal(byText(host, "button", "Check answer")!.hasAttribute("disabled"), true, "needs an answer first");
  await click(byText(host, '[role="radio"]', "Nucleus")!);
  await click(byText(host, "button", "Check answer")!);
  assert.match(host.textContent || "", /Incorrect/); assert.match(host.textContent || "", /Chloroplasts host it/);
  assert.equal(byText(host, '[role="radio"]', "Chloroplasts")!.hasAttribute("disabled"), true);
  await unmount();
});

test("quiz runner: resumes an unfinished attempt after reopening", async () => {
  resetShim();
  let m = await mount(runner({ resultId: "resume1" }));
  await tick();
  await click(byText(m.host, '[role="radio"]', "Chloroplasts")!);
  await tick(1100);                                              // debounced autosave (900 ms)
  await m.unmount();
  m = await mount(runner({ resultId: "resume1" }));
  await tick(40);
  assert.match(m.host.textContent || "", /Resumed your unfinished attempt/);
  assert.equal(byText(m.host, '[role="radio"]', "Chloroplasts")!.getAttribute("aria-checked"), "true");
  await m.unmount();
});

/* ----------------------------- provider key entry ----------------------------- */
const meta = (over: Partial<ProviderMeta> = {}): ProviderMeta => ({
  id: "openai", name: "OpenAI", baseUrl: "https://api.openai.com/v1", keyUrl: "https://platform.openai.com/api-keys", contextTokens: 128000, suggestedModels: ["gpt-4o-mini"],
  freeTier: "none-known", note: "Uses the OpenAI API.", capabilities: { text: true, images: "model", stream: true, json: "native" }, customBase: false,
  status: { configured: false, persisted: false }, ...over,
});
function ctxStub(over: Partial<AiCtxValue> = {}): AiCtxValue {
  const fallbackAcquireDoc = async (): Promise<import("../src/ai/pdfRegistry").PdfDocLease> => {
    throw new Error("No PDF document is available in this AI UI test.");
  };
  const base: AiCtxValue = {
    settings: DEFAULT_AI_SETTINGS,
    updateSettings: async () => true,
    providers: [meta()],
    secureStorage: true,
    refreshProviders: async () => {},
    templates: { lesson: [], quiz: [] },
    reloadTemplates: async () => {},
    openTemplates: () => {},
    filePath: null,
    fileName: "",
    totalPages: 0,
    currentPage: 1,
    isPdf: false,
    getDoc: () => undefined,
    acquireDoc: fallbackAcquireDoc,
    source: { mode: "text", spec: "", text: "" },
    setSource: () => {},
    resolvePages: () => ({ pages: [] }),
    makeRunCtx: (signal) => ({ settings: DEFAULT_AI_SETTINGS, providers: [], signal }),
    goTab: () => {},
    openResult: () => {},
    notify: () => {},
    pendingOpen: null,
    clearPendingOpen: () => {},
    lastDiag: null,
    // UI tests model a persistent context unless a test overrides the policy.
    scopeFor: () => "saved",
    canSave: () => true,
  };

  // Partial test overrides may explicitly contain undefined. Apply only defined
  // values so an incomplete override cannot erase a required AiCtxValue member.
  const result: AiCtxValue = { ...base };
  for (const key of Object.keys(over) as Array<keyof AiCtxValue>) {
    const value = over[key];
    if (value !== undefined) {
      Object.assign(result, { [key]: value });
    }
  }
  return result;
}

test("provider availability: off providers are excluded from generation until explicitly enabled", () => {
  const p = meta({
    id: "custom", name: "Custom / BazaarLink", baseUrl: "https://api.bazaarlink.ai/v1", customBase: true,
    suggestedModels: ["qwen/qwen3.7-flash:free"],
    status: { configured: true, persisted: true, enabled: false, baseUrl: "https://api.bazaarlink.ai/v1", keyCount: 1 },
  });
  const settings = { ...DEFAULT_AI_SETTINGS, preferredProvider: "custom", models: { ...DEFAULT_AI_SETTINGS.models, custom: "qwen/qwen3.7-flash:free" } };
  assert.equal(candidateChain(settings, [p]).length, 0, "OFF provider must not be selected");
  const enabled = { ...p, status: { ...p.status, enabled: true } };
  assert.equal(candidateChain(settings, [enabled])[0]?.providerId, "custom", "ON provider can be selected");
});

test("provider setup: unnamed key uses the key-vault bridge and is cleared from the UI", async () => {
  resetShim();
  const SECRET = "sk-live-THISISASECRETKEY1234";
  const calls: unknown[][] = [];
  let refreshed = 0;
  let rows: any[] = [];
  (win as any).electronAPI = {
    aiProviders: async () => ({ ok: true, data: { secureStorage: true, providers: [] } }),
    aiKeyVaultList: async () => ({ ok: true, data: { keys: rows } }),
    aiKeyVaultAdd: async (payload: any) => {
      calls.push([payload]);
      rows = [{ id: "key-1", name: "A1b2C3d4", providerId: "openai", baseUrl: "", createdAt: 1, persisted: true, usable: true, assignments: [] }];
      return { ok: true, data: { id: "key-1", persisted: true } };
    },
    aiUsage: async () => ({ ok: true, data: {} }),
    aiPolicy: async () => ({ ok: true, data: { mode: "FREE_ONLY", attested: [], dailyPageTarget: 40, reviewed: "test" } }),
  };
  const { host, unmount } = await mount(<AiProvider value={ctxStub({ refreshProviders: async () => { refreshed++; } })}><ProviderSetup /></AiProvider>);
  await tick();
  const input = host.querySelector('input[type="password"]') as HTMLInputElement;
  assert.ok(input, "key field is a password field"); assert.equal(input.getAttribute("autocomplete"), "new-password");
  const saveBtn = byText(host, "button", "Save key to vault")!;
  assert.equal(saveBtn.hasAttribute("disabled"), true, "cannot save an empty key");
  await typeInto(input, SECRET);
  await click(saveBtn);
  await tick(30);
  assert.deepEqual(calls, [[{ name: "", providerId: "openai", apiKey: SECRET, baseUrl: undefined }]]);
  assert.equal((host.querySelector('input[type="password"]') as HTMLInputElement).value, "", "key cleared from the form");
  assert.ok(!(host.innerHTML + doc.body.innerHTML).includes("THISISASECRETKEY"), "key is not anywhere in the DOM");
  assert.match(host.textContent || "", /API key encrypted and saved in the local vault/);
  assert.match(host.textContent || "", /A1b2C3d4/);
  assert.equal(refreshed >= 1, true);
  await unmount();
});

test("provider setup: rejected key shows a clear error and keeps nothing", async () => {
  resetShim();
  (win as any).electronAPI = {
    aiProviders: async () => ({ ok: true, data: { secureStorage: true, providers: [] } }),
    aiKeyVaultList: async () => ({ ok: true, data: { keys: [] } }),
    aiKeyVaultAdd: async () => ({ ok: false, error: { code: "bad_request", message: "That does not look like a valid API key." } }),
    aiUsage: async () => ({ ok: true, data: {} }),
    aiPolicy: async () => ({ ok: true, data: { mode: "FREE_ONLY", attested: [], dailyPageTarget: 40, reviewed: "test" } }),
  };
  const { host, unmount } = await mount(<AiProvider value={ctxStub()}><ProviderSetup /></AiProvider>);
  await tick();
  await typeInto(host.querySelector('input[type="password"]') as HTMLInputElement, "not-a-key-12345");
  await click(byText(host, "button", "Save key to vault")!); await tick(30);
  assert.match(host.textContent || "", /does not look like a valid API key/);
  assert.ok(host.querySelector('[role="alert"]'));
  await unmount();
});

test("provider setup: honest free-tier and subscription messaging", async () => {
  resetShim();
  (win as any).electronAPI = { aiProviders: async () => ({ ok: true, data: { secureStorage: true, providers: [] } }), aiKeyVaultList: async () => ({ ok: true, data: { keys: [] } }), aiUsage: async () => ({ ok: true, data: {} }), aiPolicy: async () => ({ ok: true, data: { mode: "FREE_ONLY", attested: [], dailyPageTarget: 40, reviewed: "test" } }) };
  const providers = [meta(), meta({ id: "gemini", name: "Google Gemini", freeTier: "possible", note: "may include a free tier" })];
  const { host, unmount } = await mount(<AiProvider value={ctxStub({ providers })}><ProviderSetup /></AiProvider>);
  await tick();
  const t = host.textContent || "";
  assert.match(t, /subscription.*is not API access/i);
  assert.match(t, /only approved zero-cost routes can generate/i);
  assert.ok(!/guaranteed free|unlimited|remaining quota/i.test(t));
  assert.match(t, /No free API tier verified/);
  assert.match(t, /Provider may offer a free tier/);
  await unmount();
});
