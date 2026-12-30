// Resource diagnostics for the AI subsystem. Run: node --expose-gc scripts/ai-bench.js
// Measures main-process engine + renderer-side logic in plain Node (NOT Electron's UI/GPU).
const path = require("path");
const fs = require("fs");
const root = path.join(__dirname, "..");
const mb = (b) => (b / 1048576).toFixed(1);
const gc = () => { if (global.gc) { global.gc(); global.gc(); } };
const out = [];
const log = (k, v) => { out.push([k, v]); console.log(k.padEnd(52), v); };

(async () => {
  if (!global.gc) console.warn("Run with --expose-gc for meaningful memory numbers.\n");
  // 1) load cost of the main-process AI modules (lazy: nothing runs until the first AI call)
  gc(); const m0 = process.memoryUsage().heapUsed; const t0 = process.hrtime.bigint();
  const { createEngine } = require(path.join(root, "electron/ai/engine"));
  require(path.join(root, "electron/ai/keystore")); require(path.join(root, "electron/ai/ipc"));
  const loadMs = Number(process.hrtime.bigint() - t0) / 1e6; gc();
  log("main-process AI modules: load time", loadMs.toFixed(1) + " ms");
  log("main-process AI modules: heap retained after load", mb(process.memoryUsage().heapUsed - m0) + " MB");
  const sz = (f) => fs.statSync(path.join(root, f)).size;
  log("main-process AI source size (engine+providers+errors+keystore+ipc)", ((sz("electron/ai/engine.js") + sz("electron/ai/providers.js") + sz("electron/ai/errors.js") + sz("electron/ai/keystore.js") + sz("electron/ai/ipc.js")) / 1024).toFixed(1) + " KB");

  // 2) memory + CPU across repeated, large streamed generations (mock network)
  const enc = new TextEncoder();
  const respKB = 200, runs = 150;
  const chunk = enc.encode(`data: {"choices":[{"delta":{"content":"${"lorem ipsum ".repeat(85)}"}}]}\n\n`); // ~1 KB
  const mkResp = () => new Response(new ReadableStream({ start(c) { for (let i = 0; i < respKB; i++) c.enqueue(chunk); c.enqueue(enc.encode('data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":50000}}\n\ndata: [DONE]\n\n')); c.close(); } }), { status: 200 });
  const engine = createEngine({ getCredentials: () => ({ key: "sk-benchmarkkey-123456" }), fetchImpl: async () => mkResp(), sleepImpl: async () => {} });
  const req = { system: "s", messages: [{ role: "user", text: "x".repeat(20000) }], stream: true };
  gc(); const base = process.memoryUsage(); const cpu0 = process.cpuUsage(); const tt = process.hrtime.bigint();
  let peak = 0, delivered = 0;
  for (let i = 0; i < runs; i++) {
    const r = await engine.generate({ providerId: "openai", model: "gpt-4o", request: req, onChunk: (d) => { delivered += d.length; } });
    if (r.text.length < respKB * 900) throw new Error("short response");
    if (i % 10 === 0) peak = Math.max(peak, process.memoryUsage().heapUsed);
  }
  const wall = Number(process.hrtime.bigint() - tt) / 1e6; const cpu = process.cpuUsage(cpu0);
  gc(); const after = process.memoryUsage();
  log(`engine: ${runs} streamed generations x ~${respKB} KB`, `${(wall / runs).toFixed(1)} ms wall, ${((cpu.user + cpu.system) / 1000 / runs).toFixed(1)} ms CPU each`);
  log("engine: peak heap while generating", mb(peak) + " MB");
  log("engine: heap growth after all runs + GC (leak check)", mb(after.heapUsed - base.heapUsed) + " MB");
  log("engine: RSS growth after all runs + GC", mb(after.rss - base.rss) + " MB");
  void delivered;
  // plateau check: if memory were leaking per generation, later batches would keep growing
  const snaps = [];
  for (let b = 0; b < 4; b++) {
    for (let i = 0; i < 100; i++) await engine.generate({ providerId: "openai", model: "gpt-4o", request: req, onChunk: () => {} });
    gc(); const u = process.memoryUsage(); snaps.push(`${mb(u.heapUsed)}/${mb(u.rss)}`);
  }
  log("engine: heap/RSS MB after each further batch of 100 runs", snaps.join("  →  "));

  // 3) renderer-side logic, bundled with esbuild
  const esbuild = require("esbuild");
  const entry = path.join(root, ".bench-entry.ts");
  fs.writeFileSync(entry, `
    import { parseMarkdown } from "./src/ai/markdown";
    import { validateQuiz } from "./src/ai/quizSchema";
    import { estimateTokens, planChunks, planContext } from "./src/ai/context";
    import { planQuiz } from "./src/ai/promptBuilder";
    export { parseMarkdown, validateQuiz, estimateTokens, planChunks, planContext, planQuiz };
  `);
  const bundle = path.join(root, ".bench-bundle.js");
  esbuild.buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", outfile: bundle, logLevel: "error" });
  const m = require(bundle);
  const time = (label, fn, n = 20) => { fn(); const t = process.hrtime.bigint(); for (let i = 0; i < n; i++) fn(); log(label, (Number(process.hrtime.bigint() - t) / 1e6 / n).toFixed(2) + " ms"); };
  const lesson = Array.from({ length: 400 }, (_, i) => `## Section ${i}\n\nSome **bold** text with $x^2$ math and \`code\`.\n\n- a\n- b\n\n| h | h |\n|---|---|\n| 1 | 2 |\n`).join("\n");
  const lessonKB = (lesson.length / 1024).toFixed(0);
  time(`renderer: parse ${lessonKB} KB lesson markdown`, () => m.parseMarkdown(lesson));
  const big = "word ".repeat(250000);
  time("renderer: estimate tokens of 1.2 MB text", () => m.estimateTokens(big));
  const pages = Array.from({ length: 400 }, (_, i) => ({ page: i + 1, text: "lorem ipsum dolor ".repeat(300) }));
  time("renderer: plan chunks for a 400-page document", () => m.planChunks(pages, 20000), 5);
  const cfg = { total: 40, distribution: { easy: 10, normal: 10, hard: 10, very_hard: 5, expert: 5 }, types: ["multiple_choice"], analyticalFormat: "mcq", choicesCount: 4, allowMultiple: false, includeExplanations: true, showAnswers: "after_submit", language: "", examStyle: "", focus: "" };
  const plan = m.planQuiz(cfg);
  const qs = JSON.stringify({ questions: plan.map((s, i) => ({ slot: s.slot, type: s.type, format: "mcq", difficulty: s.difficulty, question: `Distinct question number ${i} about topic alpha${i} beta${i * 3}`, choices: ["a" + i, "b" + i, "c" + i, "d" + i], correctIndex: i % 4, explanation: "because of reasons " + i, sourcePages: [1], evidence: null })) });
  time("renderer: validate a 40-question quiz", () => m.validateQuiz(qs, plan, cfg, "src"));
  const turns = Array.from({ length: 500 }, (_, i) => ({ seq: i + 1, role: i % 2 ? "user" : "assistant", content: "turn text ".repeat(100) }));
  time("renderer: plan context over 500 stored turns", () => m.planContext({ system: "s", firstUser: { role: "user", text: "src ".repeat(2000) }, turns, question: "q", budget: { contextTokens: 32000, maxOutputTokens: 3000 } }));
  // bundle footprint of the pure logic (UI components are code-split and load on first open)
  const min = esbuild.buildSync({ entryPoints: [entry], bundle: true, platform: "browser", format: "esm", minify: true, write: false, logLevel: "error" });
  log("renderer: minified AI logic (templates/prompts/quiz/context/markdown)", (min.outputFiles[0].text.length / 1024).toFixed(1) + " KB");
  const uiBytes = fs.readdirSync(path.join(root, "src/components/ai")).reduce((a, f) => a + fs.statSync(path.join(root, "src/components/ai", f)).size, 0);
  log("renderer: AI UI source (lazy-loaded chunk, before minify)", (uiBytes / 1024).toFixed(0) + " KB");
  fs.rmSync(entry, { force: true }); fs.rmSync(bundle, { force: true });
  console.log("\nNOT measured here (needs the packaged app): Electron idle RAM, CPU while reading a PDF, startup time, UI frame rate.");
})().catch((e) => { console.error(e); process.exit(1); });
