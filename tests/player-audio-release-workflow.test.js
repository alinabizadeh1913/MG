"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("Player export and import shortcuts are editable, persisted and use the expected defaults", () => {
  const shortcuts = read("src/providers/ShortcutProvider.tsx");
  const settings = read("src/components/SettingsView.tsx");
  const recorder = read("src/components/ShortcutInput.tsx");
  assert.match(shortcuts, /exportPlayerAudio: "ctrl\+u"/);
  assert.match(shortcuts, /importPlayerAudio: "ctrl\+shift\+u"/);
  assert.match(shortcuts, /"exportPlayerAudio", "importPlayerAudio"/);
  assert.match(shortcuts, /syncAiBridgeShortcuts\(updated\)/);
  assert.match(settings, /exportPlayerAudio: "Export Player Audio Lesson ZIP"/);
  assert.match(settings, /importPlayerAudio: "Import Player Audio from Clipboard"/);
  assert.match(settings, /ShortcutInput[\s\S]*?updateShortcut\(action, val\)/);
  assert.match(recorder, /margyn-shortcut-recording/);
  assert.match(shortcuts, /isShortcutRecordingRef\.current/);
  assert.match(shortcuts, /isPlayerAudioShortcut/);
});

test("Electron intercepts configured AI Bridge shortcuts before Chromium defaults", () => {
  const main = read("electron/main.js");
  const external = read("electron/externalAiBrowser.js");
  assert.match(main, /shortcutComboFromInput\(input\)/);
  assert.match(main, /Object\.values\(aiBridgeShortcuts\)\.includes\(bridgeCombo\)/);
  assert.match(main, /event\.preventDefault\(\)[\s\S]*?webContents\.send\("shortcut-triggered", bridgeCombo\)/);
  assert.match(main, /if \(input\.type === "keyDown" && !isRecordingShortcut\)/);
  assert.match(external, /const combo = shortcutComboFromInput\(input\)/);
  assert.match(external, /Object\.values\(bindings\)\.includes\(combo\)/);
});

test("Player ZIP is saved through the native AI Bridge beside Lesson and Quiz without a native save dialog", () => {
  const player = read("src/components/reader/TextToSpeechControl.tsx");
  const ipc = read("electron/ai/ipc.js");
  const preload = read("electron/preload.js");
  const types = read("src/types/electron.d.ts");
  assert.match(player, /aiBridgeSavePlayerAudioPackage\(files\)/);
  assert.match(player, /aiBridgeSavePackage\(files, "player-audio"\)/);
  assert.match(player, /useShortcut\("exportPlayerAudio",/);
  assert.match(player, /useShortcut\("importPlayerAudio",/);
  assert.match(player, /const api = window\.electronAPI;[\s\S]*?if \(typeof api\.aiBridgeSavePlayerAudioPackage === "function"\)/);
  assert.match(player, /Player ZIP export requires the MARGYN desktop bridge/);
  assert.match(player, /Start development with `npm run desktop`/);
  assert.doesNotMatch(player, /downloadBrowserFallback|downloadZip\(/);
  assert.match(ipc, /const packageDir = path\.join\(app\.getPath\("userData"\), "ai-bridge"\)/);
  assert.match(ipc, /const filePath = path\.join\(packageDir, `\$\{kind\}\.zip`\)/);
  assert.match(ipc, /ai:bridge-save-player-audio-package[\s\S]*?saveBridgePackage\(files, "player-audio"\)/);
  assert.match(preload, /aiBridgeSavePlayerAudioPackage:\s*\(files\) => ipcRenderer\.invoke\("ai:bridge-save-player-audio-package"/);
  assert.match(types, /aiBridgeSavePlayerAudioPackage:/);
  const saveBridgeBody = ipc.slice(ipc.indexOf("const saveBridgePackage = async"), ipc.indexOf('ipcMain.handle("ai:bridge-save-package"'));
  assert.ok(saveBridgeBody.length > 0, "Expected the shared bridge package writer");
  assert.doesNotMatch(saveBridgeBody, /showSaveDialog/);
});

test("Player import/export statuses use the shared AI Assistant footer on the currently selected tab", () => {
  const player = read("src/components/reader/TextToSpeechControl.tsx");
  const host = read("src/components/ai/AiPanelHost.tsx");
  const panel = read("src/components/ai/AiPanel.tsx");
  const external = read("src/components/ai/ExternalAiBrowser.tsx");
  assert.match(player, /margyn-ai-notify/);
  assert.match(player, /notifyAiAssistant\(successMessage, "ok"\)/);
  assert.match(player, /notifyAiAssistant\(errorMessage, "bad"\)/);
  assert.match(host, /window\.addEventListener\("margyn-ai-notify"/);
  assert.match(host, /toggle\(true\)/);
  assert.match(host, /pendingAiStatus=\{pendingAiStatus\}/);
  assert.match(panel, /pendingAiStatus/);
  assert.match(panel, /notify\(pendingAiStatus\.message, pendingAiStatus\.tone\)/);
  assert.match(panel, /data-ai-status-toast/);
  assert.match(external, /data-ai-status-toast/);
  assert.match(external, /toastReserve/);
  assert.match(external, /toastObserver = new MutationObserver\(updateBrowserLayout\)/);
  // Player notices do not request the Lesson or Quiz tab, preserving External AI.
  assert.match(host, /readCurrentAiTab\(\) !== "external"/);
});

test("Global Settings places Backup before About, About last, and uses the package version", () => {
  const settings = read("src/components/SettingsView.tsx");
  const appShell = read("src/components/AppShell.tsx");
  const help = read("src/components/HelpCenter.tsx");
  const pkg = JSON.parse(read("package.json"));
  const backupIndex = settings.indexOf('<BackupPanel scope="app" />');
  const aboutIndex = settings.indexOf("About MARGYN");
  const dangerIndex = settings.indexOf("Danger Zone");
  const dangerSection = settings.slice(settings.lastIndexOf("<section", dangerIndex), settings.indexOf("</section>", dangerIndex) + "</section>".length);
  assert.ok(backupIndex >= 0 && aboutIndex > backupIndex);
  const aboutSectionStart = settings.lastIndexOf("<section", aboutIndex);
  assert.equal(aboutSectionStart, settings.lastIndexOf("<section"), "About must be the final Settings section");
  assert.match(settings, /Version \{appPackage\.version\}/);
  assert.match(dangerSection, /grid-cols-\[minmax\(0,1fr\)_140px\]/);
  assert.match(dangerSection, /max-w-\[560px\]/);
  assert.match(dangerSection, /w-\[140px\] shrink-0/);
  assert.match(appShell, /v\{appPackage\.version\}/);
  assert.match(help, /v\{appPackage\.version\}/);
  assert.equal(pkg.version, "10.6.0");
});

test("Ctrl+U is no longer advertised as a text underline shortcut", () => {
  const toolbar = read("src/components/reader/Toolbar.tsx");
  assert.match(toolbar, /\["textUnderline", textUnderline, Underline, "Underline"\]/);
  assert.doesNotMatch(toolbar, /Underline\\nCtrl\+U/);
});
