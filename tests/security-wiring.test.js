"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), path = require("path");
const read = (f) => fs.readFileSync(path.resolve(__dirname, "..", f), "utf8");

test("AI IPC channels use the same sender check as the rest of the app", () => {
  assert.match(read("electron/main.js"), /registerAiIpc\(\{[^}]*ipcMain: \{ handle: handleIpc, on: onIpc \}/);
});
test("Electron isolation flags and permission allow-list stay in place", () => {
  const main = read("electron/main.js");
  for (const flag of ["nodeIntegration: false", "contextIsolation: true", "sandbox: true", "webSecurity: true", "webviewTag: false", "setPermissionRequestHandler", "setPermissionCheckHandler"])
    assert.ok(main.includes(flag), flag);
});
test("stored note HTML is sanitized before it reaches innerHTML", () => {
  const note = read("src/components/main/NoteModal.tsx");
  assert.match(note, /sanitizeNoteHtml\(stored\)/);
  assert.equal((note.match(/innerHTML = (?!html \|\| ""|"")/g) || []).length, 0);
});
test("Delete on original PDF text never masks the page", () => {
  assert.match(read("src/components/reader/useInkCanvas.ts"), /removeTextSelection\(textSelection!, \{ maskSource: false \}\)/);
});
test("PDF text runs keep their characters when moved into screen space", () => {
  assert.match(read("src/components/reader/PdfDrawingLayer.tsx"), /runs: l\.runs\.map\(\(r\) => \(\{\s*(\/\/[^\n]*\n\s*)?\.\.\.r,/);
});


test("embedded AI navigation is origin-allowlisted and remote sessions deny privileged permissions", () => {
  const browser = read("electron/externalAiBrowser.js");
  assert.match(browser, /isAllowedExternalAiNavigation\(url, provider\.id\)/);
  assert.match(browser, /TRUSTED_AUTH_DOMAIN_ROOTS/);
  assert.match(browser, /callback\(permission === 'clipboard-sanitized-write' && isAllowedAnyExternalAiNavigation/);
  assert.match(browser, /permission === 'clipboard-sanitized-write' && isAllowedAnyExternalAiNavigation/);
  assert.match(browser, /wc\.on\('will-attach-webview'/);
  assert.match(browser, /nodeIntegration: false/);
  assert.match(browser, /contextIsolation: true/);
  assert.match(browser, /sandbox: true/);
  assert.match(browser, /webSecurity: true/);
  assert.match(browser, /devTools: false/);
});


test("AI Bridge shortcut changes are stored in the main process and mirrored to embedded WebContentsViews", () => {
  const main = read("electron/main.js");
  const preload = read("electron/preload.js");
  const types = read("src/types/electron.d.ts");
  const provider = read("src/providers/ShortcutProvider.tsx");
  assert.match(main, /handleIpc\("ai-bridge:set-shortcuts"/);
  assert.match(main, /dispatchShortcut: \(combo\)/);
  assert.match(preload, /setAiBridgeShortcuts: \(shortcuts\) => ipcRenderer\.invoke\("ai-bridge:set-shortcuts"/);
  assert.match(types, /setAiBridgeShortcuts: \(shortcuts:/);
  assert.match(provider, /syncAiBridgeShortcuts\(validShortcuts\)/);
  assert.match(provider, /syncAiBridgeShortcuts\(updated\)/);
  assert.match(read("electron/externalAiBrowser.js"), /wc\.on\('before-input-event'/);
});
