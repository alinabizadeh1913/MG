import test from "node:test";
import assert from "node:assert/strict";
// eslint-disable-next-line @typescript-eslint/no-var-requires
const initSqlJs = require("sql.js");
import { setAiDbStorage, resetAiDb, flushAiDb, aiDbStatus, queryAll, tx, run, exportAiDbBytes, SCHEMA_VERSION, type AiDbStorage } from "../src/db/aiDb";
import * as ai from "../src/db/ai";
import { CATEGORIES, DEFAULT_PERSISTENCE, autoSaves, canSave, effectiveMode, normalizePersistence, scopeForNew } from "../src/ai/persistence";
import type { QuizQuestion } from "../src/ai/types";
import { pageResultGroupId } from "../src/ai/pageGroups";
import { DEFAULT_AI_SETTINGS } from "../src/ai/types";

function memStorage() {
  const m = {
    bytes: null as Uint8Array | null, saves: 0, failNext: false, backups: 0, latest: null as Uint8Array | null,
    load: async () => ({ bytes: m.bytes, recovered: "none" as const }),
    save: async (b: Uint8Array) => { if (m.failNext) { m.failNext = false; throw new Error("disk full"); } m.bytes = new Uint8Array(b); m.saves++; },
    latestBackup: async () => m.latest,
    backup: async () => { m.backups++; return "backup-path"; },
  };
  return m satisfies AiDbStorage & Record<string, unknown>;
}
async function env() { const mem = memStorage(); setAiDbStorage(mem); await ai.clearTemporary(); return mem; }
/** simulate quitting and relaunching MARGYN: flush to disk, drop temp + in-memory handles */
async function restart() { await flushAiDb(true); await ai.clearTemporary(); resetAiDb(); }
const q = (id: string, over: Partial<QuizQuestion> = {}): QuizQuestion => ({ id, type: "multiple_choice", format: "mcq", difficulty: "hard", prompt: `Prompt ${id} about mitochondria`, choices: ["a", "b", "c", "d"], correct: [2], explanation: "because", sourcePages: [3], evidence: "ev", flags: ["unverified"], ...over });
const lesson = (over: any = {}) => ({ kind: "lesson" as const, title: "L", filePath: "bio.pdf", fileName: "bio.pdf", pages: [3, 4], provider: "gemini", model: "m", settings: { s: 1 }, content: "## Chloroplast lesson", meta: { t: 1 }, groupId: null, ...over });

test("local memory cleanup removes saved and temporary notes without touching chats", async () => {
  await env();
  const savedChat = await ai.createChat({ title: "Keep chat" }, "saved");
  await ai.addMemory("saved note", "saved");
  await ai.addMemory("temporary note", "temp");
  assert.equal((await ai.listMemory()).length, 2);
  const deleted = await ai.clearMemory();
  assert.equal(deleted, 2);
  assert.deepEqual(await ai.listMemory(), []);
  assert.equal((await ai.getConversation(savedChat.id))?.title, "Keep chat");
});

test("conversation context cleanup removes messages and summaries but preserves chat titles", async () => {
  await env();
  const saved = await ai.createChat({ title: "Retain this title", context: { selectedPage: 4 } }, "saved");
  const temporary = await ai.createChat({ title: "Temporary title", context: { selectedPage: 7 } }, "temp");
  await ai.addMessage(saved.id, "user", "secret source context");
  await ai.addMessage(saved.id, "assistant", "prior reply");
  await ai.addMessage(temporary.id, "user", "temporary context");
  await ai.setConversationSummary(saved.id, "rolling summary", 2);
  const before = await ai.counts();
  assert.ok(before.context.saved + before.context.temp >= 1);
  const result = await ai.clearConversationContext();
  assert.equal(result.conversations, 2);
  assert.equal(result.messages, 3);
  assert.deepEqual(await ai.getRecentMessages(saved.id), []);
  assert.deepEqual(await ai.getRecentMessages(temporary.id), []);
  const savedAfter = await ai.getConversation(saved.id);
  const tempAfter = await ai.getConversation(temporary.id);
  assert.equal(savedAfter?.title, "Retain this title");
  assert.equal(tempAfter?.title, "Temporary title");
  assert.equal(savedAfter?.summary, "");
  assert.deepEqual(savedAfter?.context, {});
  const after = await ai.counts();
  assert.equal(after.context.saved + after.context.temp, 0);
});

test("local AI library cleanup removes Lessons, Quizzes, questions, attempts and result chats only", async () => {
  await env();
  const libraryLesson = await ai.createResult(lesson({ title: "Library lesson" }), "saved");
  const libraryQuiz = await ai.createResult(lesson({ kind: "quiz", title: "Library quiz", content: null }), "temp");
  await ai.addQuestions(libraryQuiz.id, [q("library-q")]);
  await ai.saveAttempt({ id: "library-attempt", resultId: libraryQuiz.id, answers: {}, marked: [], score: 100, correct: 1, total: 1, durationMs: 1, startedAt: 1, finishedAt: 2 }, "temp");
  await ai.getOrCreateConversation(libraryLesson.id, "bio.pdf");
  const ordinaryChat = await ai.createChat({ title: "Keep ordinary chat" }, "saved");
  await ai.addMessage(ordinaryChat.id, "user", "keep this message");

  const result = await ai.clearLocalLibrary();
  assert.equal(result.results, 2);
  assert.equal(result.questions, 1);
  assert.equal(result.attempts, 1);
  assert.equal(result.conversations, 1);
  assert.equal(await ai.getResult(libraryLesson.id), null);
  assert.equal(await ai.getResult(libraryQuiz.id), null);
  assert.deepEqual(await ai.getQuestions(libraryQuiz.id), []);
  assert.deepEqual(await ai.listAttempts(libraryQuiz.id), []);
  assert.equal((await ai.getConversation(ordinaryChat.id))?.title, "Keep ordinary chat");
  assert.equal((await ai.getRecentMessages(ordinaryChat.id)).length, 1);
});

/* ----------------------------- persistence policy ----------------------------- */
test("policy: default SAVE_ALL keeps generated workspace records durable; modes behave", () => {
  const p = DEFAULT_PERSISTENCE;
  assert.equal(p.defaultMode, "SAVE_ALL");
  for (const c of CATEGORIES) { assert.equal(scopeForNew(p, c.id), "saved"); assert.equal(canSave(p, c.id), true); }
  const all = { ...p, defaultMode: "SAVE_ALL" as const };
  assert.equal(scopeForNew(all, "lessons"), "saved"); assert.equal(autoSaves(all, "lessons"), true);
  const mixed = { ...p, overrides: { lessons: "SAVE_ALL" as const, memory: "TEMPORARY" as const } };
  assert.equal(effectiveMode(mixed, "lessons"), "SAVE_ALL"); assert.equal(effectiveMode(mixed, "quizzes"), "SAVE_ALL", "quiz retention is always durable");
  assert.equal(canSave(mixed, "memory"), false); assert.equal(scopeForNew(mixed, "memory"), "temp");
  assert.equal(p.memoryEnabled, false, "persistent memory is opt-in");
});
test("policy: untrusted input is normalised, never widened", () => {
  const n = normalizePersistence({ defaultMode: "EVERYTHING", overrides: { lessons: "SAVE_ALL", bogus: "SAVE_ALL", quizzes: "nope" }, memoryEnabled: "yes" });
  assert.equal(n.defaultMode, "SAVE_ALL"); assert.deepEqual(n.overrides, { conversations: "SAVE_ALL", lessons: "SAVE_ALL", quizzes: "SAVE_ALL", quizResults: "SAVE_ALL" }); assert.equal(n.memoryEnabled, false); assert.equal(n.includeInProject, true);
  assert.deepEqual(normalizePersistence(null), DEFAULT_PERSISTENCE);
});

/* --------------------------- independent database --------------------------- */
test("ai db: own schema, version stamped, core db is not involved", async () => {
  const mem = await env();
  const rows = await queryAll("saved", "SELECT name FROM sqlite_master WHERE type='table'");
  const names = rows.map((r) => r.name);
  for (const t of ["ai_kv", "ai_templates", "ai_results", "ai_questions", "ai_attempts", "ai_conversations", "ai_messages", "ai_memory", "ai_usage"]) assert.ok(names.includes(t), t);
  assert.ok((await queryAll("saved", "PRAGMA table_info(ai_results)")).some((column) => column.name === "anchor_page"), "AI results have a dedicated owner-page column");
  assert.ok((await queryAll("saved", "SELECT name FROM sqlite_master WHERE type='index'")).some((row) => row.name === "idx_ai_results_page"), "page ownership is indexed");
  assert.ok(!names.includes("notes") && !names.includes("sessions"), "no core tables here");
  assert.equal((await queryAll("saved", "PRAGMA user_version"))[0].user_version, SCHEMA_VERSION);
  assert.ok(mem.saves >= 1, "fresh database is written immediately");
});
test("ai db: saved data survives a restart; temporary data does not", async () => {
  await env();
  const saved = await ai.createResult(lesson({ title: "keep me" }), "saved");
  const temp = await ai.createResult(lesson({ title: "forget me" }), "temp");
  await ai.addQuestions(temp.id, [q("t1")]);
  assert.equal((await ai.listResults()).length, 2);
  assert.equal((await ai.getResult(temp.id))!.scope, "temp");
  await restart();
  const after = await ai.listResults();
  assert.deepEqual(after.map((r) => r.title), ["keep me"]);
  assert.equal(await ai.getResult(temp.id), null); assert.ok(await ai.getResult(saved.id));
});

test("Saved library page scope: only the owning slider page shows each result, not every source page", async () => {
  await env();
  const owner3 = await ai.createResult(lesson({ title: "Pages 3–4", pages: [3, 4], meta: { anchorPage: 3 } }), "saved");
  await ai.createResult(lesson({ title: "Page 4 only", pages: [4], meta: { anchorPage: 4 } }), "saved");
  assert.equal(owner3.anchorPage, 3);
  assert.equal((await queryAll("saved", "SELECT anchor_page FROM ai_results WHERE id = ?", [owner3.id]))[0].anchor_page, 3);
  await ai.createResult(lesson({ title: "Other document", filePath: "chem.pdf", pages: [3] }), "saved");
  await ai.createResult(lesson({ title: "Anchor-only legacy", pages: [], meta: { anchorPage: 8 } }), "saved");
  await ai.createResult(lesson({ title: "Legacy without anchor", pages: [5, 6], meta: {} }), "saved");
  assert.deepEqual((await ai.listResults({ filePath: "bio.pdf", pageNumber: 3 })).map((r) => r.title).sort(), ["Pages 3–4"]);
  assert.deepEqual((await ai.listResults({ filePath: "bio.pdf", pageNumber: 4 })).map((r) => r.title).sort(), ["Page 4 only", "Pages 3–4"].sort());
  assert.deepEqual((await ai.listResults({ filePath: "bio.pdf", pageNumber: 8 })).map((r) => r.title), ["Anchor-only legacy"]);
  assert.deepEqual((await ai.listResults({ filePath: "bio.pdf", pageNumber: 5 })).map((r) => r.title), ["Legacy without anchor"]);
  assert.deepEqual((await ai.listResults({ filePath: "bio.pdf", pageNumber: 6 })).map((r) => r.title), [], "a legacy result is assigned to one owner page, not its entire source range");
  assert.equal((await ai.listResults({ pageNumber: 3 })).length, 0, "page queries without a document path cannot expose global results");
});

test("Saved page cleanup atomically deletes both Lessons and Quizzes from only the requested page and document", async () => {
  await env();
  const page3Lesson = await ai.createResult(lesson({ title: "Page 3 lesson", meta: { anchorPage: 3 }, pages: [3, 4] }), "saved");
  const page3Quiz = await ai.createResult(lesson({ kind: "quiz", title: "Page 3 quiz", meta: { anchorPage: 3 }, pages: [3], content: null }), "temp");
  await ai.addQuestions(page3Quiz.id, [q("page3-q")]);
  await ai.saveAttempt({ id: "page3-attempt", resultId: page3Quiz.id, answers: {}, marked: [], score: 100, correct: 1, total: 1, durationMs: 1, startedAt: 1, finishedAt: 2 }, "temp");

  const page4Lesson = await ai.createResult(lesson({ title: "Page 4 lesson", meta: { anchorPage: 4 }, pages: [3, 4] }), "saved");
  const page3OtherDocument = await ai.createResult(lesson({ title: "Other document page 3", filePath: "chem.pdf", pages: [3], meta: { anchorPage: 3 } }), "saved");
  const legacyPage3 = await ai.createResult(lesson({ title: "Legacy page 3", pages: [3, 5], meta: {} }), "saved");
  // Exercise the legacy fallback where anchor_page is still NULL.
  await run("saved", "UPDATE ai_results SET anchor_page = NULL WHERE id = ?", [legacyPage3.id]);

  const deleted = await ai.deleteResultsForPage("bio.pdf", 3);
  assert.deepEqual(new Set(deleted), new Set([page3Lesson.id, page3Quiz.id, legacyPage3.id]));
  assert.equal(await ai.getResult(page3Lesson.id), null);
  assert.equal(await ai.getResult(page3Quiz.id), null);
  assert.equal(await ai.getResult(legacyPage3.id), null);
  assert.equal((await ai.getQuestions(page3Quiz.id)).length, 0, "Quiz questions are removed with their parent");
  assert.equal((await ai.listAttempts(page3Quiz.id)).length, 0, "Quiz attempts are removed with their parent");
  assert.ok(await ai.getResult(page4Lesson.id), "another page in the same document is untouched");
  assert.ok(await ai.getResult(page3OtherDocument.id), "the same page number in another document is untouched");
  assert.deepEqual((await ai.listResults({ filePath: "bio.pdf", pageNumber: 4 })).map((row) => row.id), [page4Lesson.id]);
});

test("page groups: stable for the same kind/document/page set and isolated otherwise", () => {
  const first = pageResultGroupId("lesson", "bio.pdf", [4, 3, 4]);
  assert.equal(first, pageResultGroupId("lesson", "bio.pdf", [3, 4]));
  assert.notEqual(first, pageResultGroupId("quiz", "bio.pdf", [3, 4]));
  assert.notEqual(first, pageResultGroupId("lesson", "chem.pdf", [3, 4]));
  assert.notEqual(first, pageResultGroupId("lesson", "bio.pdf", [4]));
  assert.equal(pageResultGroupId("lesson", null, [3]), null);
});

test("multiple quiz generations remain separate cards under one page group", async () => {
  await env();
  const groupId = pageResultGroupId("quiz", "bio.pdf", [3])!;
  const first = await ai.createResult(lesson({ kind: "quiz", title: "Quiz 1", pages: [3], groupId, content: null }), "saved");
  const second = await ai.createResult(lesson({ kind: "quiz", title: "Quiz 2", pages: [3], groupId, content: null }), "saved");
  await ai.addQuestions(first.id, [q("first-question")]);
  await ai.addQuestions(second.id, [q("second-question-a"), q("second-question-b")]);
  const rows = await ai.listResults({ filePath: "bio.pdf", pageNumber: 3, kind: "quiz" });
  assert.equal(rows.length, 2);
  assert.ok(rows.every((row) => row.groupId === groupId));
  assert.deepEqual(rows.map((row) => row.questionCount).sort(), [1, 2]);
  assert.equal((await ai.getQuestions(first.id)).length, 1);
  assert.equal((await ai.getQuestions(second.id)).length, 2);
});

test("ai db: temporary items never reach the file bytes", async () => {
  const mem = await env();
  await queryAll("saved", "SELECT 1");     // open the saved database so a file exists
  await ai.createResult(lesson({ content: "TOP-SECRET-TEMP-CONTENT" }), "temp");
  await ai.addMemory("temporary memory zzz", "temp");
  await flushAiDb(true);
  assert.ok(!Buffer.from(mem.bytes!).toString("latin1").includes("TOP-SECRET-TEMP-CONTENT"));
  assert.ok(!Buffer.from(mem.bytes!).toString("latin1").includes("temporary memory zzz"));
});
test("promote: Save moves a lesson/quiz with questions, attempts and conversation to disk", async () => {
  await env();
  const r = await ai.createResult(lesson({ kind: "quiz", content: null }), "temp");
  await ai.addQuestions(r.id, [q("p1"), q("p2")]);
  await ai.saveAttempt({ id: "pa", resultId: r.id, answers: { p1: [2] }, marked: [], score: 50, correct: 1, total: 2, durationMs: 9, startedAt: 1, finishedAt: 2 }, "temp");
  const conv = await ai.getOrCreateConversation(r.id, "bio.pdf");
  assert.equal(conv.scope, "temp");
  await ai.addMessage(conv.id, "user", "why?"); await ai.addMessage(conv.id, "assistant", "because");
  assert.equal(await ai.promoteToSaved(r.id), true);
  assert.equal((await ai.getResult(r.id))!.scope, "saved");
  await restart();
  assert.equal((await ai.getQuestions(r.id)).length, 2);
  assert.equal((await ai.listAttempts(r.id)).length, 1);
  const c2 = await ai.getOrCreateConversation(r.id, "bio.pdf");
  assert.deepEqual((await ai.getRecentMessages(c2.id)).map((m) => m.content), ["why?", "because"]);
  assert.equal((await queryAll("temp", "SELECT COUNT(*) AS n FROM ai_results"))[0].n, 0);
  assert.equal(await ai.promoteToSaved("nope"), false);
});
test("quiz retention: quiz and attempt history can be saved independently", async () => {
  await env();
  const result = await ai.createResult(lesson({ kind: "quiz", content: null }), "saved");
  await ai.saveAttempt({ id: "temporary-attempt", resultId: result.id, answers: { q1: [1] }, marked: [], score: 75, scorePenalty: 66.67, correct: 3, total: 4, durationMs: 1000, startedAt: 1, finishedAt: 2 }, "temp");
  let summary = await ai.listResults({ kind: "quiz" });
  assert.equal(summary[0].tempAttemptCount, 1);
  assert.equal(await ai.promoteAttemptsToSaved(result.id), 1);
  summary = await ai.listResults({ kind: "quiz" });
  assert.equal(summary[0].tempAttemptCount, 0);
  await restart();
  assert.equal((await ai.listAttempts(result.id)).length, 1);
});
test("quiz retention: saving a quiz can leave attempts temporary when that category is Temporary", async () => {
  await env();
  const result = await ai.createResult(lesson({ kind: "quiz", content: null }), "temp");
  await ai.addQuestions(result.id, [q("retain-q")]);
  await ai.saveAttempt({ id: "keep-attempt-temp", resultId: result.id, answers: { "retain-q": [2] }, marked: [], score: 100, scorePenalty: 100, correct: 1, total: 1, durationMs: 1000, startedAt: 1, finishedAt: 2 }, "temp");
  assert.equal(await ai.promoteToSaved(result.id, { includeAttempts: false }), true);
  assert.equal((await ai.getResult(result.id))?.scope, "saved");
  assert.equal((await ai.listAttempts(result.id)).length, 1, "attempt remains in temp scope and is visible in this session");
  assert.equal((await ai.listResults({ kind: "quiz" }))[0].tempAttemptCount, 1);
  await restart();
  assert.equal((await ai.getResult(result.id))?.scope, "saved");
  assert.equal((await ai.listAttempts(result.id)).length, 0, "temporary attempt is dropped on restart");
});

test("migration: an older database is upgraded in place, data kept, safety backup taken", async () => {
  const mem = await env();
  const SQL = await initSqlJs();
  const old = new SQL.Database();
  old.run("CREATE TABLE ai_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)");
  old.run("INSERT INTO ai_kv VALUES ('old.key','old value',1)");
  old.run("PRAGMA user_version = 0");
  mem.bytes = old.export();
  resetAiDb();
  const rows = await queryAll("saved", "SELECT value FROM ai_kv WHERE key='old.key'");
  assert.equal(rows[0].value, "old value");
  assert.equal((await queryAll("saved", "PRAGMA user_version"))[0].user_version, SCHEMA_VERSION);
  assert.equal(aiDbStatus.migratedFrom, 0); assert.ok(mem.backups >= 1, "backup before migrating");
  await ai.createResult(lesson(), "saved");   // new tables usable
});
test("migration: a database from a NEWER MARGYN is refused, not damaged", async () => {
  const mem = await env();
  const SQL = await initSqlJs();
  const d = new SQL.Database(); d.run("CREATE TABLE x(a)"); d.run("PRAGMA user_version = 99");
  const newerDatabaseBytes = d.export();
  if (!newerDatabaseBytes) {
    throw new Error("sql.js did not export the newer database fixture.");
  }
  mem.bytes = new Uint8Array(newerDatabaseBytes);
  const before = Buffer.from(newerDatabaseBytes).toString("hex");
  mem.saves = 0;
  resetAiDb();
  await assert.rejects(queryAll("saved", "SELECT 1"), /newer MARGYN/);
  assert.equal(mem.saves, 0); assert.equal(Buffer.from(mem.bytes!).toString("hex"), before);
});
test("recovery: damaged file -> newest backup; no backup -> fresh start (never a crash)", async () => {
  const mem = await env();
  await ai.createResult(lesson({ title: "from backup" }), "saved");
  await flushAiDb(true);
  mem.latest = new Uint8Array(mem.bytes!);
  mem.bytes = new Uint8Array(Buffer.from("SQLite format 3\0" + "x".repeat(400), "binary"));   // looks like SQLite, is garbage
  resetAiDb();
  assert.deepEqual((await ai.listResults()).map((r) => r.title), ["from backup"]);
  assert.equal(aiDbStatus.recovered, "backup");
  await restart();
  assert.deepEqual((await ai.listResults()).map((r) => r.title), ["from backup"], "the recovered snapshot is written back as the new primary database");
  mem.latest = null; mem.bytes = new Uint8Array(Buffer.from("SQLite format 3\0" + "y".repeat(400), "binary"));
  resetAiDb();
  assert.deepEqual(await ai.listResults(), []); assert.equal(aiDbStatus.recovered, "fresh");
});
test("save failures are reported, keep the data dirty, and the next flush succeeds", async () => {
  const mem = await env();
  await ai.createResult(lesson({ title: "survive" }), "saved");
  mem.failNext = true;
  await assert.rejects(flushAiDb(true), /disk full/, "a forced save must not report success when the disk write fails");
  assert.equal(aiDbStatus.lastSaveError, "disk full");
  await flushAiDb(true);
  assert.equal(aiDbStatus.lastSaveError, null);
  await restart();
  assert.deepEqual((await ai.listResults()).map((r) => r.title), ["survive"]);
});
test("transactions are all-or-nothing", async () => {
  await env();
  await assert.rejects(tx("saved", (db) => {
    db.run("INSERT INTO ai_kv VALUES ('a','1',1)");
    db.run("INSERT INTO ai_kv VALUES ('b','2',1)");
    throw new Error("boom");
  }), /boom/);
  assert.equal((await queryAll("saved", "SELECT COUNT(*) AS n FROM ai_kv"))[0].n, 0);
});

/* ------------------------------ settings & data ------------------------------ */
test("ai db: concurrent transactions are isolated; one rollback cannot erase another caller's commit", async () => {
  await env();
  const first = tx("saved", (db) => {
    db.run("INSERT INTO ai_kv VALUES ('tx.first','one',1)");
    throw new Error("first transaction abort");
  });
  const second = tx("saved", (db) => {
    db.run("INSERT INTO ai_kv VALUES ('tx.second','two',2)");
  });
  const results = await Promise.allSettled([first, second]);
  assert.equal(results[0].status, "rejected");
  assert.equal(results[1].status, "fulfilled");
  assert.deepEqual(
    (await queryAll("saved", "SELECT key FROM ai_kv WHERE key LIKE 'tx.%' ORDER BY key")).map((row) => row.key),
    ["tx.second"],
  );
});

test("settings: AI settings and workspace defaults always persist independently of generated-content retention", async () => {
  await env();
  assert.equal((await ai.loadAiSettings()).persistence.defaultMode, "SAVE_ALL");
  assert.equal((await ai.loadAiSettings()).sendPageImages, false, "PDF page images are disabled by default");
  assert.equal(DEFAULT_AI_SETTINGS.sendPageImages, false, "fresh installs default to text-only source context");
  const s = {
    ...DEFAULT_AI_SETTINGS,
    sendPageImages: true,
    preferredProvider: "gemini",
    providerAvailability: { gemini: true, custom: false },
    billingMode: "PAID_ENABLED" as const,
    lessonDefaults: { teachingStyle: "university", depth: "research", studentName: "" },
    quizDefaults: { ...DEFAULT_AI_SETTINGS.quizDefaults, questionCount: 6, difficultyDistribution: { easy: 0, normal: 0, hard: 1, very_hard: 3, expert: 2 }, language: "English", showAnswers: "immediately" as const, includeExplanations: false },
    persistence: normalizePersistence({ overrides: { preferences: "TEMPORARY" }, memoryEnabled: true }),
  };
  await ai.saveAiSettings(s);
  assert.equal((await ai.loadAiSettings()).preferredProvider, "gemini");
  assert.equal((await queryAll("saved", "SELECT COUNT(*) AS n FROM ai_kv WHERE key='ai.settings'"))[0].n, 1, "AI workspace settings are always durable");
  await restart();
  const back = await ai.loadAiSettings();
  assert.equal(back.preferredProvider, "gemini", "AI preferences survive restart even when content retention is Temporary");
  assert.equal(back.sendPageImages, true, "the global PDF page-image preference survives restart");
  assert.deepEqual(back.providerAvailability, { gemini: true, custom: false });
  assert.equal(back.billingMode, "PAID_ENABLED");
  assert.equal(back.quizDefaults.questionCount, 6);
  assert.deepEqual(back.quizDefaults.difficultyDistribution, { easy: 0, normal: 0, hard: 1, very_hard: 3, expert: 2 });
  assert.equal(back.quizDefaults.language, "English");
  assert.equal(back.quizDefaults.showAnswers, "immediately");
  assert.equal(back.quizDefaults.includeExplanations, false);
  assert.equal(back.lessonDefaults.depth, "research");
  assert.equal(back.persistence.memoryEnabled, true); assert.equal(back.persistence.overrides.preferences, "TEMPORARY", "the content-retention policy itself persists");
  await ai.saveAiSettings({ ...back, persistence: DEFAULT_PERSISTENCE, preferredProvider: "openai" });
  await restart();
  assert.equal((await ai.loadAiSettings()).preferredProvider, "openai");
});
test("settings: concurrent partial updates preserve every provider model and unrelated preferences across restart", async () => {
  await env();
  await Promise.all([
    ai.updateAiSettings({ models: { openai: "gpt-test-model" } }),
    ai.updateAiSettings({ models: { gemini: "gemini-test-model" } }),
    ai.updateAiSettings({ preferredProvider: "openai" }),
    ai.updateAiSettings({ providerAvailability: { openai: true } }),
    ai.updateAiSettings({ chatTextDir: "rtl" }),
  ]);
  const before = await ai.loadAiSettings();
  assert.equal(before.preferredProvider, "openai");
  assert.deepEqual(before.models, { openai: "gpt-test-model", gemini: "gemini-test-model" });
  assert.deepEqual(before.providerAvailability, { openai: true });
  assert.equal(before.chatTextDir, "rtl");
  await restart();
  const after = await ai.loadAiSettings();
  assert.equal(after.preferredProvider, "openai");
  assert.deepEqual(after.models, { openai: "gpt-test-model", gemini: "gemini-test-model" });
  assert.deepEqual(after.providerAvailability, { openai: true });
  assert.equal(after.chatTextDir, "rtl");
});

test("settings: concurrent keyed model updates do not overwrite each other", async () => {
  await env();
  await ai.updateAiSettings({ models: { openai: "old-openai", gemini: "old-gemini" } });
  await Promise.all([
    ai.updateAiSettings({ models: { openai: "new-openai" } }),
    ai.updateAiSettings({ models: { deepseek: "new-deepseek" } }),
  ]);
  assert.deepEqual((await ai.loadAiSettings()).models, {
    openai: "new-openai", gemini: "old-gemini", deepseek: "new-deepseek",
  });
});

test("chat: create, list (pinned first), search messages, rename, edit/regenerate support, clear, delete", async () => {
  await env();
  const a = await ai.createChat({ title: "Alpha" }, "saved"), b = await ai.createChat({ title: "Beta" }, "temp");
  await ai.addMessage(a.id, "user", "how do I debug segfaults?"); await ai.addMessage(a.id, "assistant", "use gdb");
  await ai.addMessage(b.id, "user", "poem about autumn");
  assert.deepEqual((await ai.listChats()).map((c) => c.title), ["Beta", "Alpha"]);
  await ai.updateChat(a.id, { pinned: true });
  assert.deepEqual((await ai.listChats()).map((c) => c.title), ["Alpha", "Beta"]);
  assert.deepEqual((await ai.listChats({ q: "segfault" })).map((c) => c.title), ["Alpha"]);
  assert.deepEqual((await ai.listChats({ q: "100%_" })).map((c) => c.title), [], "wildcards escaped");
  await ai.updateChat(b.id, { title: "Renamed" });
  assert.equal((await ai.getConversation(b.id))!.title, "Renamed");
  const msgs = await ai.getRecentMessages(a.id);
  await ai.deleteMessagesFrom(a.id, msgs[1].seq);            // regenerate: drop the last answer
  assert.deepEqual((await ai.getRecentMessages(a.id)).map((m) => m.content), ["how do I debug segfaults?"]);
  await ai.updateMessage(msgs[0].id, "edited question");
  assert.equal((await ai.getRecentMessages(a.id))[0].content, "edited question");
  await ai.clearChat(a.id);
  assert.equal((await ai.getRecentMessages(a.id)).length, 0); assert.ok(await ai.getConversation(a.id));
  await ai.deleteChat(b.id);
  assert.equal(await ai.getConversation(b.id), null);
});
test("summaries: kept in memory only when the Summaries category is Temporary", async () => {
  const mem = await env();
  const c = await ai.createChat({ title: "S" }, "saved");
  await ai.setConversationSummary(c.id, "VOLATILE-SUMMARY-TEXT", 7, false);
  assert.equal((await ai.getConversation(c.id))!.summary, "VOLATILE-SUMMARY-TEXT");
  await flushAiDb(true);
  assert.ok(!Buffer.from(mem.bytes!).toString("latin1").includes("VOLATILE-SUMMARY-TEXT"));
  await ai.setConversationSummary(c.id, "DURABLE-SUMMARY", 9, true);
  await restart();
  assert.equal((await ai.getConversation(c.id))!.summary, "DURABLE-SUMMARY");
});
test("memory: explicit items only, editable, deletable, scoped", async () => {
  await env();
  assert.deepEqual(await ai.listMemory(), []);
  const m1 = await ai.addMemory("I prefer answers in Persian", "saved"), m2 = await ai.addMemory("session only fact", "temp");
  assert.equal((await ai.listMemory()).length, 2);
  await ai.updateMemory(m1.id, "I prefer short answers");
  assert.equal((await ai.listMemory()).find((x) => x.id === m1.id)!.text, "I prefer short answers");
  await restart();
  assert.deepEqual((await ai.listMemory()).map((x) => x.text), ["I prefer short answers"]);
  await ai.deleteMemory(m1.id);
  assert.equal((await ai.listMemory()).length, 0); void m2;
});
test("usage counters accumulate per day/provider/model", async () => {
  await env();
  await ai.recordUsage("saved", "gemini", "m", 100, 50); await ai.recordUsage("saved", "gemini", "m", 10, 5); await ai.recordUsage("temp", "gemini", "m", 1, 1);
  const u = await ai.listUsage(1);
  assert.equal(u.length, 1); assert.deepEqual([u[0].requests, u[0].inputTokens, u[0].outputTokens], [3, 111, 56]);
});
test("templates: scoped, editable, deletable", async () => {
  await env();
  const t = await ai.saveTemplate({ id: "", kind: "lesson", name: "Mine", description: "d", category: "c", body: "Teach {{page_content}}" }, "temp");
  await ai.saveTemplate({ ...t, name: "Renamed" }, "saved");           // update stays where it lives
  assert.equal((await ai.listTemplates("lesson"))[0].name, "Renamed");
  assert.equal((await queryAll("saved", "SELECT COUNT(*) AS n FROM ai_templates"))[0].n, 0);
  await ai.deleteTemplate(t.id);
  assert.equal((await ai.listTemplates("lesson")).length, 0);
});

test("local template cleanup removes saved and temporary custom prompts only", async () => {
  await env();
  await ai.saveTemplate({ id: "", kind: "lesson", name: "Saved custom", description: "d", category: "c", body: "Saved body" }, "saved");
  await ai.saveTemplate({ id: "", kind: "quiz", name: "Temporary custom", description: "d", category: "c", body: "Temporary body" }, "temp");
  assert.equal((await ai.listTemplates("lesson")).length + (await ai.listTemplates("quiz")).length, 2);
  const before = await ai.counts();
  assert.equal(before.templates.saved + before.templates.temp, 2);
  assert.equal(await ai.clearLocalTemplates(), 2);
  assert.deepEqual(await ai.listTemplates("lesson"), []);
  assert.deepEqual(await ai.listTemplates("quiz"), []);
  const after = await ai.counts();
  assert.equal(after.templates.saved + after.templates.temp, 0);
});

test("local usage cleanup clears MARGYN counters without changing provider or chat data", async () => {
  await env();
  const chat = await ai.createChat({ title: "Keep chat" }, "saved");
  await ai.addMessage(chat.id, "user", "Keep this conversation");
  await ai.recordUsage("saved", "openai", "gpt-test", 120, 45);
  await ai.recordUsage("temp", "gemini", "gemini-test", 20, 10);
  const before = await ai.counts();
  assert.equal(before.usage.saved + before.usage.temp, 2);
  assert.equal(await ai.clearLocalUsage(), 2);
  assert.deepEqual(await ai.listUsage(365), []);
  const after = await ai.counts();
  assert.equal(after.usage.saved + after.usage.temp, 0);
  assert.equal((await ai.getRecentMessages(chat.id)).length, 1);
  assert.equal((await ai.getConversation(chat.id))?.title, "Keep chat");
});
test("results: versions never overwrite, edit, search, delete cascades", async () => {
  await env();
  const a = await ai.createResult(lesson({ title: "Photosynthesis", groupId: "g" }), "saved");
  await ai.createResult(lesson({ title: "Photosynthesis v2", content: "ribosomes text", groupId: "g" }), "saved");
  assert.equal((await ai.listResults({ filePath: "bio.pdf", kind: "lesson" })).length, 2);
  assert.ok(!("content" in (await ai.listResults())[0]), "list does not load bodies");
  await ai.updateResult(a.id, { title: "Renamed", content: "## Edited" });
  assert.equal((await ai.getResult(a.id))!.content, "## Edited");
  assert.equal((await ai.listResults({ q: "ribosomes" })).length, 1);
  const quiz = await ai.createResult(lesson({ kind: "quiz", content: null }), "saved");
  await ai.addQuestions(quiz.id, [q("a"), q("b", { format: "tf", type: "true_false", tf: false, choices: undefined, correct: undefined })]);
  await ai.saveAttempt({ id: "x1", resultId: quiz.id, answers: {}, marked: [], score: 80, correct: 4, total: 5, durationMs: 1, startedAt: 1, finishedAt: 2 }, "saved");
  await ai.saveAttempt({ id: "x2", resultId: quiz.id, answers: {}, marked: [], score: 100, correct: 5, total: 5, durationMs: 1, startedAt: 3, finishedAt: 4 }, "temp");
  const s = (await ai.listResults({ kind: "quiz" }))[0];
  assert.deepEqual([s.questionCount, s.attemptCount, s.bestScore], [2, 2, 100]);
  assert.equal((await ai.getUnfinishedAttempt(quiz.id)), null);
  await ai.deleteResult(quiz.id);
  assert.equal((await queryAll("saved", "SELECT COUNT(*) AS n FROM ai_questions"))[0].n, 0);
  assert.equal((await queryAll("temp", "SELECT COUNT(*) AS n FROM ai_attempts"))[0].n, 0);
});
test("project export includes SAVED data only; import is idempotent and re-homes to the new path", async () => {
  await env();
  const r = await ai.createResult(lesson({ kind: "quiz", content: null, filePath: "x.pdf" }), "saved");
  await ai.addQuestions(r.id, [q("e1")]);
  await ai.saveAttempt({ id: "ea", resultId: r.id, answers: { e1: [2] }, marked: [], score: 100, correct: 1, total: 1, durationMs: 1, startedAt: 1, finishedAt: 2 }, "saved");
  const conv = await ai.getOrCreateConversation(r.id, "x.pdf"); await ai.addMessage(conv.id, "user", "hi");
  const projectPath = "original/project.margyn";
  const projectChat = await ai.createChat({ title: "Project discussion", filePath: "x.pdf", workspace: ai.chatWorkspaceId(projectPath) }, "saved");
  await ai.addMessage(projectChat.id, "user", "Keep this project chat too");
  await ai.createResult(lesson({ title: "TEMP ONE", filePath: "x.pdf" }), "temp");
  const exp = JSON.parse(JSON.stringify(await ai.exportAiForFile("x.pdf", projectPath)));
  assert.equal(exp.results.length, 1, "temporary lesson is not exported");
  assert.equal(exp.chats.length, 1, "project chat is included with its project");
  await ai.clearAllSaved();
  const destinationProject = "moved/project.margyn";
  assert.equal(await ai.importAiForFile(exp, "moved/x.pdf", destinationProject), 2);
  assert.equal(await ai.importAiForFile(exp, "moved/x.pdf", destinationProject), 0);
  const list = await ai.listResults({ filePath: "moved/x.pdf" });
  assert.deepEqual([list.length, list[0].questionCount, list[0].attemptCount], [1, 1, 1]);
  const importedChats = await ai.listChats({ workspace: ai.chatWorkspaceId(destinationProject) });
  assert.equal(importedChats.length, 1);
  assert.equal(importedChats[0].filePath, "moved/x.pdf", "chat is re-homed to the destination document");
  assert.equal((await ai.getRecentMessages(importedChats[0].id))[0].content, "Keep this project chat too");
  assert.equal(await ai.importAiForFile(null, "x"), 0); assert.equal(await ai.importAiForFile({ results: [{ bogus: true } as any] }, "x"), 0);
});
test("repeated identical external Lesson and Quiz imports remain separate, durable, and project-exportable", async () => {
  const mem = await env();
  const importedLesson = {
    ...lesson({
      title: "Imported Lesson · page 3",
      filePath: "bio.pdf",
      fileName: "bio.pdf",
      pages: [3],
      provider: null,
      model: null,
      content: "# Identical imported lesson\n\nThe same clipboard content may be imported more than once.",
      meta: { externalImport: true, anchorPage: 3, sourcePages: [3] },
    }),
  };
  const lessonOne = await ai.createResult(importedLesson, "saved", { durable: true });
  const savedAfterFirstLesson = mem.saves;
  const lessonTwo = await ai.createResult(importedLesson, "saved", { durable: true });
  assert.ok(mem.saves > savedAfterFirstLesson, "each saved Lesson resolves only after a disk persistence flush");
  assert.notEqual(lessonOne.id, lessonTwo.id, "each identical Lesson import receives its own result id");

  const importedQuiz = {
    ...lesson({
      kind: "quiz" as const,
      title: "Identical imported Quiz",
      filePath: "bio.pdf",
      fileName: "bio.pdf",
      pages: [3],
      provider: null,
      model: null,
      content: null,
      meta: { externalImport: true, anchorPage: 3, sourcePages: [3] },
    }),
  };
  // Reuse the same parser-supplied question ID to simulate two rapid imports.
  const quizOne = await ai.createResultWithQuestions(importedQuiz, [q("same-parser-id")], "saved", { durable: true });
  const savedAfterFirstQuiz = mem.saves;
  const quizTwo = await ai.createResultWithQuestions(importedQuiz, [q("same-parser-id")], "saved", { durable: true });
  assert.ok(mem.saves > savedAfterFirstQuiz, "each saved Quiz and its questions resolve only after a disk persistence flush");
  assert.notEqual(quizOne.id, quizTwo.id, "each identical Quiz import receives its own result id");
  const questionsOne = await ai.getQuestions(quizOne.id);
  const questionsTwo = await ai.getQuestions(quizTwo.id);
  assert.equal(questionsOne.length, 1);
  assert.equal(questionsTwo.length, 1);
  assert.notEqual(questionsOne[0].id, questionsTwo[0].id, "question rows are re-keyed at insertion time");

  const savedLessons = await ai.listResults({ filePath: "bio.pdf", kind: "lesson", pageNumber: 3 });
  const savedQuizzes = await ai.listResults({ filePath: "bio.pdf", kind: "quiz", pageNumber: 3 });
  assert.equal(savedLessons.length, 2);
  assert.equal(savedQuizzes.length, 2);
  assert.ok([...savedLessons, ...savedQuizzes].every((item) => item.scope === "saved"));

  const projectExport = await ai.exportAiForFile("bio.pdf", "projects/biology.margyn");
  assert.equal(projectExport.results.length, 4, "all imported versions for this document are embedded in project export");
  assert.equal(projectExport.results.filter((item) => item.kind === "lesson").length, 2);
  assert.equal(projectExport.results.filter((item) => item.kind === "quiz").length, 2);
});

test("data controls: counts, export everything, clear saved vs clear temporary are independent", async () => {
  await env();
  await ai.createResult(lesson(), "saved"); await ai.createResult(lesson(), "temp"); await ai.createChat({ title: "c" }, "saved");
  const c = await ai.counts();
  assert.deepEqual([c.results.saved, c.results.temp, c.conversations.saved], [1, 1, 1]);
  const all: any = await ai.exportAllSaved();
  assert.equal(all.format, "margyn-ai-export"); assert.equal(all.results.length, 1);
  assert.ok(!JSON.stringify(all).match(/api[_-]?key|sk-/i), "no credentials exist in the export");
  await ai.clearTemporary();
  assert.equal((await ai.counts()).results.temp, 0); assert.equal((await ai.counts()).results.saved, 1);
  await ai.createResult(lesson(), "temp");
  await ai.clearAllSaved();
  assert.equal((await ai.counts()).results.saved, 0); assert.equal((await ai.counts()).results.temp, 1);
  void exportAiDbBytes;
});

test("copying one saved project into two destinations rekeys every AI row, preserves full chat history, and stays idempotent per destination", async () => {
  await env();
  const sourceProject = "source/course.margyn";
  const sourcePdf = "source/course.pdf";

  const lessonResult = await ai.createResult(lesson({
    id: "source-lesson-id",
    title: "Project lesson",
    filePath: sourcePdf,
    groupId: "source-shared-group",
  }), "saved");
  const quizResult = await ai.createResult(lesson({
    id: "source-quiz-id",
    kind: "quiz",
    title: "Project quiz",
    content: null,
    filePath: sourcePdf,
    groupId: "source-shared-group",
  }), "saved");
  await ai.addQuestions(quizResult.id, [q("source-question-id")]);
  await ai.saveAttempt({
    id: "source-attempt-id",
    resultId: quizResult.id,
    answers: { "source-question-id": [2] },
    marked: ["source-question-id"],
    score: 100,
    correct: 1,
    total: 1,
    durationMs: 1200,
    startedAt: 10,
    finishedAt: 20,
  }, "saved");
  const followup = await ai.getOrCreateConversation(quizResult.id, sourcePdf);
  await ai.addMessage(followup.id, "user", "Explain question one.");
  await ai.addMessage(followup.id, "assistant", "Here is the explanation.");

  const projectChat = await ai.createChat({
    title: "Long project discussion",
    filePath: sourcePdf,
    workspace: ai.chatWorkspaceId(sourceProject),
  }, "saved");
  await tx("saved", (db) => {
    for (let index = 1; index <= 501; index += 1) {
      db.run(
        "INSERT INTO ai_messages (id,conversation_id,seq,role,content,provider,model,meta,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
        [`source-long-message-${index}`, projectChat.id, index, index % 2 ? "user" : "assistant", `Full project history message ${index}`, null, null, "{}", index],
      );
    }
  });

  const exported = JSON.parse(JSON.stringify(await ai.exportAiForFile(sourcePdf, sourceProject)));
  assert.equal(exported.results.length, 2);
  assert.equal(exported.chats.length, 1);
  assert.equal(exported.chats[0].messages.length, 501, "project export must not truncate history at 500 messages");

  const targetOneProject = "copies/course-one.margyn";
  const targetTwoProject = "copies/course-two.margyn";
  const targetOnePdf = "copies/course-one.pdf";
  const targetTwoPdf = "copies/course-two.pdf";

  assert.equal(await ai.importAiForFile(exported, targetOnePdf, targetOneProject), 3);
  assert.equal(await ai.importAiForFile(exported, targetOnePdf, targetOneProject), 0, "same project re-import must be idempotent");
  assert.equal(await ai.importAiForFile(exported, targetTwoPdf, targetTwoProject), 3, "a second copy must import independent rows while the source remains present");

  const sourceResults = await ai.listResults({ filePath: sourcePdf });
  const oneResults = await ai.listResults({ filePath: targetOnePdf });
  const twoResults = await ai.listResults({ filePath: targetTwoPdf });
  assert.equal(sourceResults.length, 2);
  assert.equal(oneResults.length, 2);
  assert.equal(twoResults.length, 2);
  assert.notDeepEqual(oneResults.map((row) => row.id).sort(), sourceResults.map((row) => row.id).sort());
  assert.notDeepEqual(twoResults.map((row) => row.id).sort(), oneResults.map((row) => row.id).sort());

  const quizOne = oneResults.find((row) => row.kind === "quiz")!;
  const quizTwo = twoResults.find((row) => row.kind === "quiz")!;
  const lessonOne = oneResults.find((row) => row.kind === "lesson")!;
  const lessonTwo = twoResults.find((row) => row.kind === "lesson")!;
  assert.equal(lessonOne.groupId, quizOne.groupId, "related records retain their shared group inside one project copy");
  assert.equal(lessonTwo.groupId, quizTwo.groupId, "related records retain their shared group inside the second copy");
  assert.notEqual(lessonOne.groupId, lessonTwo.groupId, "groups from separate project copies stay independent");
  const followupOne = await ai.getOrCreateConversation(quizOne.id, targetOnePdf);
  const followupTwo = await ai.getOrCreateConversation(quizTwo.id, targetTwoPdf);
  assert.notEqual(followupOne.id, followupTwo.id, "result follow-up threads have independent identities");
  const followupMessagesOne = await ai.getRecentMessages(followupOne.id);
  const followupMessagesTwo = await ai.getRecentMessages(followupTwo.id);
  assert.deepEqual(followupMessagesOne.map((message) => message.content), ["Explain question one.", "Here is the explanation."]);
  assert.deepEqual(followupMessagesTwo.map((message) => message.content), ["Explain question one.", "Here is the explanation."]);
  assert.notEqual(followupMessagesOne[0].id, followupMessagesTwo[0].id, "follow-up message ids are also re-keyed per project");
  const questionsOne = await ai.getQuestions(quizOne.id);
  const questionsTwo = await ai.getQuestions(quizTwo.id);
  assert.equal(questionsOne.length, 1);
  assert.equal(questionsTwo.length, 1);
  assert.notEqual(questionsOne[0].id, questionsTwo[0].id);
  const attemptsOne = await ai.listAttempts(quizOne.id);
  const attemptsTwo = await ai.listAttempts(quizTwo.id);
  assert.equal(attemptsOne.length, 1);
  assert.equal(attemptsTwo.length, 1);
  assert.notEqual(attemptsOne[0].id, attemptsTwo[0].id);
  assert.deepEqual(Object.keys(attemptsOne[0].answers), [questionsOne[0].id]);
  assert.deepEqual(attemptsOne[0].marked, [questionsOne[0].id]);
  assert.deepEqual(Object.keys(attemptsTwo[0].answers), [questionsTwo[0].id]);
  assert.deepEqual(attemptsTwo[0].marked, [questionsTwo[0].id]);

  const chatOne = await ai.listChats({ workspace: ai.chatWorkspaceId(targetOneProject) });
  const chatTwo = await ai.listChats({ workspace: ai.chatWorkspaceId(targetTwoProject) });
  assert.equal(chatOne.length, 1);
  assert.equal(chatTwo.length, 1);
  assert.notEqual(chatOne[0].id, chatTwo[0].id);
  assert.equal((await ai.listChats()).length, 0, "project chats must never leak into the global workspace");
  const chatOneCount = await queryAll("saved", "SELECT COUNT(*) AS n FROM ai_messages WHERE conversation_id = ?", [chatOne[0].id]);
  const chatTwoCount = await queryAll("saved", "SELECT COUNT(*) AS n FROM ai_messages WHERE conversation_id = ?", [chatTwo[0].id]);
  assert.equal(chatOneCount[0].n, 501);
  assert.equal(chatTwoCount[0].n, 501);

  const sourceLesson = await ai.getResult(lessonResult.id);
  const sourceQuestion = await ai.getQuestions(quizResult.id);
  assert.equal(sourceLesson?.filePath, sourcePdf);
  assert.equal(sourceQuestion[0].id, "source-question-id", "copy imports must not mutate source question ids");
  assert.equal((await ai.getRecentMessages(followup.id)).length, 2, "source follow-up stays intact");
});
