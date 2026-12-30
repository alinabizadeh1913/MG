"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("AI Bridge export and import actions use editable, persisted keyboard shortcuts", () => {
  const host = read("src/components/ai/AiPanelHost.tsx");
  const shortcuts = read("src/providers/ShortcutProvider.tsx");
  const settings = read("src/components/SettingsView.tsx");
  for (const [action, combo] of [
    ["exportLesson", "ctrl+l"],
    ["exportQuiz", "ctrl+q"],
    ["importLesson", "ctrl+shift+l"],
    ["importQuiz", "ctrl+shift+q"],
  ]) {
    assert.ok(shortcuts.includes(`${action}: "${combo}"`), `missing default ${action}`);
    assert.ok(host.includes(`useShortcut("${action}"`), `missing host binding ${action}`);
    assert.ok(settings.includes(`${action}: "`), `missing settings label ${action}`);
  }
  assert.match(shortcuts, /setSetting\(\"shortcuts\", JSON\.stringify\(updated\)\)/);
  assert.match(shortcuts, /Object\.keys\(shortcuts\)[\s\S]*?\.some\(\(action\) => canonicalCombo\(shortcuts\[action\]\) === pressedString\)/);
  assert.match(host, /runBridgeAction\(\"export-lesson\", \"lesson\"\)/);
  assert.match(host, /runBridgeAction\(\"import-quiz\", \"quiz\"\)/);
});

test("Lesson and Quiz generation controls replace prompt preview with the matching ZIP clipboard action", () => {
  const lesson = read("src/components/ai/LessonWorkspace.tsx");
  const quiz = read("src/components/ai/QuizWorkspace.tsx");
  assert.match(lesson, /Export &amp; Copy/);
  assert.match(quiz, /Export &amp; Copy/);
  assert.match(lesson, /detail: \"export-lesson\"/);
  assert.match(quiz, /detail: \"export-quiz\"/);
  assert.doesNotMatch(lesson, /Final request preview|<Eye/);
  assert.doesNotMatch(quiz, /Final request preview|<Eye/);
});

test("AI Bridge export uses one PDF page capture, prewarmed clipboard and streamed ZIP persistence", () => {
  const controller = read("src/components/ai/AiBridgeController.tsx");
  const ipc = read("electron/ai/ipc.js");
  const preload = read("electron/preload.js");
  assert.match(controller, /capturePageForBridge\(lease\.doc/);
  assert.match(controller, /maxDim:\s*1400,\s*quality:\s*0\.78/);
  assert.match(controller, /single page is rendered at a time[\s\S]*?await capture\(\);/i);
  assert.match(controller, /aiBridgePrewarmClipboard/);
  assert.match(ipc, /writeBridgeZipFile\(files, tempPath\)/);
  assert.match(ipc, /copyFileReferenceToClipboard\(filePath\)/);
  assert.match(ipc, /if \(copied !== true\) throw new Error/);
  assert.match(preload, /aiBridgePrewarmClipboard:\s*\(\)\s*=>\s*ipcRenderer\.invoke\("ai:bridge-clipboard-prewarm"\)/);
});

test("AI Bridge import is compact and confirm-only; it never renders the clipboard response preview", () => {
  const controller = read("src/components/ai/AiBridgeController.tsx");
  const ui = read("src/components/ai/ui.tsx");
  assert.match(controller, /<Modal[\s\S]*?compact[\s\S]*?contained/);
  assert.match(controller, /Confirm import/);
  assert.match(controller, /closeImportPreview\(false\)/);
  assert.match(controller, /event\.key !== "Enter"[\s\S]*?closeImportPreview\(true\)/);
  assert.match(controller, /Press Enter to confirm import/);
  assert.match(controller, /resolveBridgeImportTarget\(currentPageAtInvocation, matchingSession\?\.pages\)/);
  assert.match(controller, /const targetFilePath = ai\.filePath/);
  assert.doesNotMatch(controller, /importPreview\.(?:content|text|preview|warnings)/);
  assert.match(ui, /compact \? "rounded-xl"/);
  assert.match(ui, /!compact && <Btn size="sm" onClick=\{onClose\}/);
});

test("AI Bridge imports commit to saved database and project export includes saved Lesson/Quiz data", () => {
  const controller = read("src/components/ai/AiBridgeController.tsx");
  const db = read("src/db/ai.ts");
  const project = read("src/components/main/AppContent.tsx");
  assert.match(controller, /"saved",\s*\{ durable: true \}/);
  assert.match(db, /if \(scope === "saved" && options\.durable === true\) await flushAiDb\(true\)/);
  assert.match(db, /const storedQuestions = qs\.map\(\(question\) => \(\{ \.\.\.question, id: aiId\("q"\) \}\)\)/);
  assert.match(project, /if \(aiSettings\.persistence\.includeInProject\)[\s\S]*?exportAiForFile\(activeFilePath/);
});

test("Electron packaging includes the reusable Windows clipboard worker", () => {
  const builder = read("electron-builder.yml");
  const main = read("electron/ai/ipc.js");
  const worker = read("electron/ai/windowsClipboard.js");
  assert.match(builder, /"electron\/\*\*\/\*"/);
  assert.match(main, /require\("\.\/windowsClipboard"\)/);
  assert.match(worker, /"-STA"/);
  assert.match(worker, /if \(worker && !worker\.exited\)/);
  assert.match(worker, /Clipboard\]::GetFileDropList\(\)/);
  assert.match(main, /shell\.openPath\(packageDir\)/);
  assert.match(main, /revealed,/);
});

test("Bridge actions reach a controller that stays mounted on the External AI tab", () => {
  const panel = read("src/components/ai/AiPanel.tsx");
  const host = read("src/components/ai/AiPanelHost.tsx");
  const controller = read("src/components/ai/AiBridgeController.tsx");
  assert.match(panel, /<AiBridgeController \/>\s*\{tab !== "external" && <>/);
  assert.match(host, /cancelable: true/);
  assert.doesNotMatch(host, /setTimeout\(\(\) => window\.dispatchEvent/);
  assert.match(controller, /event\.preventDefault\(\)/);
  assert.match(controller, /^let bridgeBusy = false;/m);
});
