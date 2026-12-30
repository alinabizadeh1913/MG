"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("Player uses the fixed Adaptive Private Mentor audio prompt and follows the Lesson page selection", () => {
  const player = read("src/components/reader/TextToSpeechControl.tsx");
  const lesson = read("src/components/ai/LessonWorkspace.tsx");
  const quiz = read("src/components/ai/QuizWorkspace.tsx");
  assert.match(player, /PRIVATE_MENTOR_TEMPLATE_ID/);
  assert.match(player, /builtinById\(PRIVATE_MENTOR_TEMPLATE_ID\)/);
  assert.match(player, /renderTemplate\(baseTemplate\.body/);
  assert.match(player, /capturePageForBridge\(lease\.doc, filePath, page/);
  assert.match(player, /SOURCE_CONTENT\/extracted_text\.md/);
  assert.match(player, /SOURCE_CONTENT\/images\//);
  assert.match(player, /OUTPUT_CONTRACT\/audio_output_requirements\.json/);
  assert.match(player, /EXTERNAL_AI_INSTRUCTIONS\.md/);
  assert.match(player, /deliverable: multiPage \? "one_zip_archive_with_one_audio_file_per_selected_page" : "exactly_one_audio_file"/);
  assert.match(player, /lessonContextRef\.current\?\.filePath === filePath/);
  assert.match(player, /detail\?\.kind === "lesson"/);
  assert.match(player, /resolveAudioExportPages\(sourceSelection, currentPage, lease\.doc\.numPages\)/);
  assert.match(player, /language: \{ required: language, explanatoryNarrationCodeSwitching: false/);
  assert.match(player, /targetLanguageExamplesAllowedWhenTheyAreLessonContent: true/);
  assert.match(player, /targetLanguageExamplesMustRemainExact: true/);
  assert.match(player, /inferDisciplineAndAdaptTeachingMethod: true/);
  assert.match(player, /supportsAllAcademicAndPracticalSubjects: true/);
  assert.match(player, /Do NOT read the page, OCR text, headings, bullets, comments or paragraphs line by line/);
  assert.match(player, /Never read formulas, equations or symbolic expressions character by character/);
  assert.match(player, /Never read source code aloud/);
  assert.match(player, /Do not pronounce English identifiers or variable names/);
  assert.match(player, /formulasMustBeExplainedConceptuallyInSelectedLanguage: true/);
  assert.match(player, /noSymbolBySymbolFormulaReadout: true/);
  assert.match(player, /perPageDurationSeconds/);
  assert.doesNotMatch(player, /Read all operators, equations, quantities, units, subscripts, powers, roots and fractions in Persian/);
  assert.match(player, /one ZIP archive containing [^\n]+audio recordings, one for each selected PDF page/);
  assert.match(lesson, /kind: "lesson"/);
  assert.match(lesson, /resolvedPages: resolved\.pages/);
  assert.match(quiz, /kind: "quiz"/);
  assert.match(player, /gender: "male"/);
  assert.match(player, /Do not return a transcript, script/);
  assert.match(player, /aiBridgeSavePackage\(files, "player-audio"\)/);
  assert.doesNotMatch(player, /synthesizeSpeech|SpeechSynthesisUtterance/);
  assert.match(player, /navigator\.clipboard\?\.read/);
});

test("Player audio prompt adapts to different disciplines and preserves target-language examples", () => {
  const player = read("src/components/reader/TextToSpeechControl.tsx");
  const workflow = read("docs/PLAYER_AUDIO_WORKFLOW.md");
  for (const subject of [
    "Languages and linguistics", "Biology, medicine and life sciences", "Physics, chemistry and other natural sciences",
    "Computer science, operating systems and engineering", "History, civics and social sciences",
    "Geography and environmental studies", "Economics, business, accounting and law",
    "Literature, philosophy and the arts", "Laboratory, clinical or practical procedures", "Mixed or unfamiliar subjects",
  ]) assert.ok(player.includes(subject), `missing discipline guidance: ${subject}`);
  assert.match(player, /Do not assume every page is mathematics or programming/);
  assert.match(player, /Never omit the English example from an English lesson just because the explanatory voice is Persian/);
  assert.match(player, /This is required teaching content, not casual code-switching/);
  assert.match(player, /blanket bans on foreign-language examples when those exact examples are themselves the subject being taught/);
  assert.match(player, /exact target-language word, phrase or short example/);
  assert.match(workflow, /discipline-adaptive rather than mathematics\/programming-only/);
  assert.match(workflow, /language-learning examples are an explicit exception/);
});

test("Player audio import supports file chooser and same-letter Ctrl+Shift clipboard shortcut", () => {
  const player = read("src/components/reader/TextToSpeechControl.tsx");
  const shortcuts = read("src/providers/ShortcutProvider.tsx");
  const main = read("electron/main.js");
  const preload = read("electron/preload.js");
  const types = read("src/types/electron.d.ts");
  for (const [action, combo] of [["exportPlayerAudio", "ctrl+u"], ["importPlayerAudio", "ctrl+shift+u"]]) {
    assert.ok(shortcuts.includes(`${action}: "${combo}"`), `missing ${action} in shortcuts`);
    assert.ok(main.includes(`${action}: "${combo}"`), `missing ${action} in main process`);
  }
  assert.match(player, /useShortcut\("exportPlayerAudio"/);
  assert.match(player, /useShortcut\("importPlayerAudio"/);
  assert.match(player, /projectAudioImportFile/);
  assert.match(player, /projectAudioImportClipboard/);
  assert.match(preload, /projectAudioImportClipboard/);
  assert.match(types, /projectAudioImportFile/);
  assert.match(main, /readWindowsFileClipboard\(\)/);
});

test("project page audio is independent of the AI database and included in backup lifecycle", () => {
  const store = read("electron/projectAudioStore.js");
  const lifecycle = read("electron/dataLifecycle.js");
  const backup = read("electron/backup.js");
  const main = read("electron/main.js");
  assert.match(store, /path\.join\(userDataDir, "project-audio"\)/);
  assert.match(store, /createHash\("sha256"\)/);
  assert.match(store, /page-\$\{String\(page\)\.padStart\(4, "0"\)\}/);
  assert.match(store, /Only one voice track is allowed per page/);
  assert.match(lifecycle, /"project-audio"/);
  assert.match(backup, /"project-audio"/);
  assert.match(main, /projectAudioStore\.saveFromFile/);
  assert.match(store, /async function moveProject/);
  assert.match(main, /projectAudioStore\.moveProject/);
  assert.match(read("src/components/main/AppContent.tsx"), /projectAudioMove/);
});

test("Player has a dedicated audio-package IPC route to avoid stale generic type allow-lists", () => {
  const player = read("src/components/reader/TextToSpeechControl.tsx");
  const ipc = read("electron/ai/ipc.js");
  const preload = read("electron/preload.js");
  const types = read("src/types/electron.d.ts");
  assert.match(player, /aiBridgeSavePlayerAudioPackage\(files\)/);
  assert.match(ipc, /ai:bridge-save-player-audio-package[\s\S]*?saveBridgePackage\(files, "player-audio"\)/);
  assert.match(preload, /aiBridgeSavePlayerAudioPackage:\s*\(files\)\s*=>\s*ipcRenderer\.invoke\("ai:bridge-save-player-audio-package"/);
  assert.match(types, /aiBridgeSavePlayerAudioPackage:/);
});

test("Player supports browser-only page-audio storage and file import without violating the native ZIP-folder contract", () => {
  const player = read("src/components/reader/TextToSpeechControl.tsx");
  const browserStore = read("src/lib/projectAudioBrowserStore.ts");
  assert.match(player, /loadBrowserProjectAudio\(storageIdentity, currentPage\)/);
  assert.match(player, /getBrowserProjectAudioInfo\(storageIdentity, currentPage\)/);
  assert.match(player, /saveBrowserProjectAudio\(storageIdentity, currentPage, file\)/);
  assert.match(player, /browserAudioInputRef\.current\?\.click\(\)/);
  assert.match(player, /Player ZIP export requires the MARGYN desktop bridge/);
  assert.doesNotMatch(player, /downloadZip\(|downloadBrowserFallback/);
  assert.match(browserStore, /indexedDB\.open\(DB_NAME, DB_VERSION\)/);
  assert.match(browserStore, /mode === "add" && exists/);
  assert.match(browserStore, /store\.put\(record\)/);
  assert.match(browserStore, /Only one voice track is allowed per page/);
  assert.match(browserStore, /const \{ blob, id: _id, \.\.\.info \} = record/);
  assert.match(browserStore, /URL\.createObjectURL\(blob\)/);
  assert.match(browserStore, /URL\.createObjectURL\(blob\)/);
});


test("Player has themed speed choices and explicit, confirmed voice replace/delete operations", () => {
  const player = read("src/components/reader/TextToSpeechControl.tsx");
  const browserStore = read("src/lib/projectAudioBrowserStore.ts");
  const store = read("electron/projectAudioStore.js");
  const main = read("electron/main.js");
  const preload = read("electron/preload.js");
  const types = read("src/types/electron.d.ts");
  assert.match(player, /role="listbox" aria-label="Playback speed choices"/);
  assert.match(player, /aria-selected=\{selected\}/);
  assert.doesNotMatch(player, /<select[\s\S]*?aria-label="Playback speed"/);
  assert.match(player, /<ModalPortal active priority=\{30\}>/);
  assert.match(player, /aria-modal="true"/);
  assert.match(player, /Replace page voice\?/);
  assert.match(player, /Delete page voice\?/);
  assert.match(player, /confirmAudioAction/);
  assert.match(browserStore, /replaceBrowserProjectAudio/);
  assert.match(browserStore, /deleteBrowserProjectAudio/);
  assert.match(store, /async function replaceFromFile/);
  assert.match(store, /async function deletePageAudio/);
  for (const channel of ["project-audio:replace-file", "project-audio:replace-clipboard", "project-audio:delete"]) {
    assert.ok(main.includes(channel), `missing main IPC ${channel}`);
    assert.ok(preload.includes(channel), `missing preload IPC ${channel}`);
  }
  assert.match(types, /projectAudioReplaceFile/);
  assert.match(types, /projectAudioReplaceClipboard/);
  assert.match(types, /projectAudioDelete/);
});
