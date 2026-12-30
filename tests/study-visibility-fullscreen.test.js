"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("Study Protection is global, defaults off, and is placed before Backup & Restore", () => {
  const settings = read("src/components/SettingsView.tsx");
  const panel = read("src/components/StudyVisibilitySettings.tsx");
  const guard = read("src/lib/studyVisibilityGuard.ts");
  const db = read("src/db/index.ts");
  assert.ok(settings.indexOf("<StudyVisibilitySettings />") < settings.indexOf('<BackupPanel scope="app" />'));
  assert.match(panel, /getSetting\(STUDY_VISIBILITY_ENABLED_KEY\)/);
  assert.match(panel, /setSetting\(STUDY_VISIBILITY_ENABLED_KEY, "false"\)/);
  assert.match(panel, /verifyStudyVisibilityPassword\(currentPassword, record\)/);
  assert.match(panel, /There is no password recovery option/);
  // closeDialog accepts an optional boolean force flag; React click handlers
  // must invoke it through a zero-argument wrapper instead of receiving MouseEvent.
  assert.doesNotMatch(panel, /onClick=\{closeDialog\}/);
  assert.equal((panel.match(/onClick=\{\(\) => closeDialog\(\)\}/g) || []).length, 2);
  // Web Crypto receives a concrete ArrayBuffer for the PBKDF2 salt, not a
  // potentially SharedArrayBuffer-backed Uint8Array.
  assert.match(guard, /const saltBuffer = new ArrayBuffer\(salt\.byteLength\)/);
  assert.match(guard, /salt: saltBuffer/);
  assert.match(guard, /new Uint8Array\(saltBuffer\)\.set\(salt\)/);
  assert.match(guard, /pbkdf2-sha256/);
  assert.match(guard, /PBKDF2/);
  assert.match(guard, /SHA-256/);
  assert.match(guard, /\[A-Z\]/);
  assert.match(guard, /\[a-z\]/);
  assert.match(guard, /\[0-9\]/);
  assert.match(db, /export async function getSetting\(key: string\)/);
});

test("Page Visibility expanded/minimized state persists per tab and page in the core SQLite settings table", () => {
  const viewer = read("src/components/reader/PdfViewer.tsx");
  const database = read("src/db/index.ts");
  assert.match(viewer, /import \{ getSetting, setSetting \} from "@\/db"/);
  assert.match(viewer, /studyVisibility\.stripState\.v2:/);
  assert.match(viewer, /filePath\?\.trim\(\) \|\| pdfFingerprint/);
  assert.match(viewer, /encodeURIComponent\(studyStripTabIdentity\)/);
  assert.match(viewer, /:\$\{currentPage\}/);
  const appReader = read("src/components/main/AppReader.tsx");
  assert.match(appReader, /tabId=\{tab\.id\}/);
  assert.match(appReader, /tabId=\{activeTabId \|\| undefined\}/);
  assert.match(viewer, /getSetting\(studyStripStateKey\)/);
  assert.match(viewer, /value === "minimized" \|\| value === "true"/);
  assert.match(viewer, /setSetting\(key, minimized \? "minimized" : "expanded"\)/);
  assert.match(viewer, /studyStripStateLoadedKey === studyStripStateKey/);
  assert.match(viewer, /setStudyStripMinimizedPersisted\(true\)/);
  assert.match(viewer, /setStudyStripMinimizedPersisted\(false\)/);
  assert.match(database, /CREATE TABLE IF NOT EXISTS settings/);
  assert.match(database, /export async function getSetting/);
  assert.match(database, /export async function setSetting/);
  // The key intentionally includes currentPage and stable tab identity, so
  // page-level preferences remain isolated within and across PDF tabs.
});

test("Reader only shows page numbers and five-neighbor thumbnails after password-protected opt-in", () => {
  const viewer = read("src/components/reader/PdfViewer.tsx");
  assert.match(viewer, /getSetting\(STUDY_VISIBILITY_ENABLED_KEY\)/);
  assert.match(viewer, /studyVisibilityEnabled && loadedDoc && paneFocused/);
  assert.match(viewer, /!studyVisibilityEnabled \|\| !loadedDoc \|\| !paneFocused/);
  assert.match(viewer, /currentPage \+ index - 2/);
  assert.match(viewer, /Array\.from\(\{ length: 5 \}/);
  assert.match(viewer, /Page \{currentPage\}.*of \{loadedDoc\.doc\.numPages\}/);
  assert.match(viewer, /navigateFromStudyStrip/);
  assert.match(viewer, /isActive \|\| isNavigationLocked/);
  assert.match(viewer, /while \(cache\.size > 9\)/);
});

test("External AI fullscreen expands the mounted panel without reparenting the browser", () => {
  const external = read("src/components/ai/ExternalAiBrowser.tsx");
  const panel = read("src/components/ai/AiPanel.tsx");
  const appContent = read("src/components/main/AppContent.tsx");
  const styles = read("src/styles/globals.css");
  assert.doesNotMatch(external, /createPortal|fullscreenPortalHost/);
  assert.match(panel, /mg-ai-fullscreen !fixed !inset-x-0 !bottom-0 !top-\[var\(--titlebar-height\)\] !z-\[1900\]/);
  assert.match(appContent, /mg-workspace-column/);
  assert.match(styles, /\.mg-workspace-column:has\(\.mg-ai-fullscreen\)/);
  assert.match(external, /onExternalAiEscape/);
  assert.match(external, /Exit fullscreen \(Esc\)/);
  assert.ok(external.indexOf("aria-label=\"Account actions\"") < external.indexOf("Enter External AI fullscreen"));
});

test("F11 is handled by Electron main and by a focused native External AI WebContentsView", () => {
  const main = read("electron/main.js");
  const browser = read("electron/externalAiBrowser.js");
  const preload = read("electron/preload.js");
  const types = read("src/types/electron.d.ts");
  assert.match(main, /input\.key === "F11" \|\| input\.code === "F11"/);
  assert.match(main, /mainWindow\.setFullScreen\(!mainWindow\.isFullScreen\(\)\)/);
  assert.match(browser, /input\.key === 'F11' \|\| input\.code === 'F11'/);
  assert.match(browser, /win\.setFullScreen\(!win\.isFullScreen\(\)\)/);
  assert.match(browser, /send\('external-ai-escape'\)/);
  assert.match(preload, /onExternalAiEscape/);
  assert.match(types, /onExternalAiEscape:/);
});

test("Release package and lockfile use the same new version", () => {
  const pkg = JSON.parse(read("package.json"));
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(pkg.version, "10.6.0");
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[""].version, pkg.version);
});
