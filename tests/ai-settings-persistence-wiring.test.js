"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (relative) => fs.readFileSync(path.join(__dirname, "..", relative), "utf8");

test("AI settings writes are serialized and keyed maps merge into the latest durable snapshot", () => {
  const source = read("src/db/ai.ts");
  assert.match(source, /function queueSettingsWrite/);
  assert.match(source, /settingsWriteQueue\.then\(operation, operation\)/);
  assert.match(source, /export function updateAiSettings\(patch: AiSettingsPatch\)/);
  assert.match(source, /mergeSettingsRecord\(current\.models, patch\.models\)/);
  assert.match(source, /await persistAiSettingsNow\(next\)/);
});

test("provider model picker writes only the selected provider key", () => {
  const source = read("src/components/ai/ProviderSetup.tsx");
  assert.match(source, /ai\.updateSettings\(\{ models: \{ \[p\.id\]: m \} \}\)/);
  assert.doesNotMatch(source, /const nextModels\s*=\s*\{\s*\.\.\.ai\.settings\.models/);
});

test("active provider save writes a single model key instead of a stale full models map", () => {
  const source = read("src/components/ai/ActiveProviderHub.tsx");
  assert.match(source, /models:\s*\{\s*\[draftProviderId\]: draftModel\s*\}/);
  assert.doesNotMatch(source, /models:\s*\{\s*\.\.\.ai\.settings\.models/);
});

test("chat settings listener reloads the durable DB snapshot, not potentially stale event data", () => {
  const source = read("src/components/chat/ChatWorkspace.tsx");
  assert.match(source, /const onSettingsChanged = \(_ev: Event\) =>/);
  assert.match(source, /const s = await loadAiSettings\(\)/);
  assert.doesNotMatch(source, /detail\?\.model|detail\?\.preferredProvider/);
});

test("AI database transaction queue prevents overlapping transaction callbacks", () => {
  const source = read("src/db/aiDb.ts");
  assert.match(source, /let transactionQueue: Promise<unknown> = Promise\.resolve\(\)/);
  assert.match(source, /const task = transactionQueue\.then\(async \(\) =>/);
  assert.match(source, /AI database transaction callbacks must be synchronous/);
  assert.match(source, /db\.run\("ROLLBACK"\)/);
});

test("settings pages send leaf patches for nested preferences rather than stale snapshots", () => {
  const settings = read("src/components/ai/AiSettingsView.tsx");
  const templates = read("src/components/ai/TemplateManager.tsx");
  assert.match(settings, /ai\.updateSettings\(\{ quizDefaults: patch \}\)/);
  assert.match(settings, /providerAvailability: \{ \[providerId\]: enabled \}/);
  assert.match(settings, /persistence: \{ includeInProject: value \}/);
  assert.match(templates, /defaultTemplate: \{ \[kind\]: undefined \}/);
  assert.match(templates, /defaultTemplate: \{ \[kind\]: editing\.id \}/);
});


test("AI settings patch type allows partial nested defaults and persistence updates", () => {
  const types = read("src/ai/types.ts");
  assert.match(types, /export type AiSettingsPatch =/);
  assert.match(types, /lessonDefaults\?: Partial<LessonDefaults>/);
  assert.match(types, /quizDefaults\?: Omit<Partial<QuizDefaults>/);
  assert.match(types, /persistence\?: Omit<Partial<PersistenceSettings>/);
  assert.match(types, /difficultyDistribution\?: Partial<Record<Difficulty, number>>/);
});
