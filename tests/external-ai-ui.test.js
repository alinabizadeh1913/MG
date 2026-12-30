"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

const panel = read("src/components/ai/AiPanel.tsx");
const browserUi = read("src/components/ai/ExternalAiBrowser.tsx");
const main = read("electron/main.js");
const preload = read("electron/preload.js");
const types = read("src/types/electron.d.ts");
const reset = read("electron/dataLifecycle.js");

test("External AI tab sits immediately before Settings in the AI Assistant tab strip", () => {
  const external = panel.indexOf('{ id: "external", label: "External AI"');
  const settings = panel.indexOf('{ id: "settings", label: "Settings"');
  assert.ok(external >= 0 && settings > external);
  assert.equal(panel.indexOf('{ id:', external + 8), settings);
  assert.match(panel, /<ExternalAiBrowser active=\{open && tab === "external"\} \/>/);
});

test("External AI has account-scoped tabs, Home navigation, and no plus-tab creation inside website tabs", () => {
  for (const feature of ["External AI workspace", "Home", "Add account", "Rename account", "Delete account", "externalAiSaveAccountTabs", "onDragStart", "onDrop", "Close other tabs", "Close tabs to the right", "Close all tabs"]) {
    assert.ok(browserUi.includes(feature), `missing account workspace feature: ${feature}`);
  }
  assert.match(browserUi, /placeholder="Find an AI website…"/);
  assert.doesNotMatch(browserUi, /externalAiCreateProfile|externalAiListProfiles/);
  assert.match(browserUi, /item\.profileId/); // one-time migration preserves legacy account partition IDs
  assert.doesNotMatch(browserUi, /placeholder="(?:https?:\/\/|Enter URL|Search or enter address)/i);
  assert.match(browserUi, /<button[^>]*onClick=\{goHome\}/);
});

test("Native browser bridge is connected from renderer to secure main-process IPC", () => {
  for (const channel of ["providers", "list-accounts", "get-active-account", "create-account", "rename-account", "delete-account", "set-active-account", "save-account-tabs", "clear-account-storage", "open-tab", "set-layout", "close-tab", "close-all-tabs"]) {
    assert.ok(main.includes(`external-ai:${channel}`), `main missing ${channel}`);
    assert.ok(preload.includes(`external-ai:${channel}`), `preload missing ${channel}`);
  }
  assert.match(main, /WebContentsView/);
  assert.match(main, /session/);
  assert.match(types, /externalAiOpenTab/);
  assert.match(types, /onExternalAiEvent/);
});

test("External AI account metadata is removed by Reset Data", () => {
  assert.match(reset, /"external-ai-profiles\.json"/);
  assert.match(reset, /"external-ai-accounts\.json"/);
  assert.match(reset, /external-ai-profiles\\\.json/);
  assert.match(main, /await externalAiBrowser\.resetAllAccounts\(\)/);
  assert.match(browserUi, /event\.type === "reset"/);
  assert.match(browserUi, /openedTabIdsRef\.current\.clear\(\)/);
});

test("External AI UI uses app theme variables and provider logos locally", () => {
  assert.match(browserUi, /<BrandIcon providerId=\{provider\.brand\}/);
  assert.match(browserUi, /var\(--mg-accent\)/);
  assert.match(browserUi, /var\(--mg-surface\)/);
  assert.match(browserUi, /var\(--mg-bg\)/);
});

test("website right-click uses the MARGYN context menu, supports editing and duplicates the current route", () => {
  const browserMain = read("electron/externalAiBrowser.js");
  assert.match(browserMain, /wc\.on\('context-menu'[\s\S]*?event\.preventDefault\(\)/);
  assert.match(browserMain, /entry\.contextMenuOpen = true/);
  assert.match(browserMain, /function dismissContextMenu/);
  assert.match(browserMain, /function contextAction/);
  assert.match(browserMain, /case 'copy-selection'/);
  assert.match(browserMain, /case 'copy-link'/);
  assert.match(browserMain, /case 'paste'/);
  assert.match(browserMain, /function getTabUrl/);
  assert.match(browserMain, /isAllowedExternalAiNavigation\(requestedUrl, provider\.id\)/);
  assert.match(browserUi, /openMenu\([\s\S]*?Duplicate tab/);
  assert.match(browserUi, /Copy link address/);
  assert.match(browserUi, /Open link in new tab/);
  assert.match(browserUi, /const linkedTab: BrowserTab = \{ id: makeTabId\(\), providerId: tab\.providerId, title: "Linked page", url \}/);
  assert.match(browserUi, /Undo/);
  assert.match(browserUi, /externalAiGetTabUrl/);
  assert.match(main, /external-ai:get-tab-url/);
  assert.match(preload, /externalAiGetTabUrl/);
  assert.match(types, /externalAiGetTabUrl/);
});

test("embedded AI sites use Chromium's own browser version while removing the Electron product token", () => {
  const browserMain = read("electron/externalAiBrowser.js");
  assert.match(browserMain, /function applyBrowserLikeDefaults/);
  assert.ok(browserMain.includes('current.replace(/\\s+Electron\\/[\\d.]+/gi, "").trim()'), "must remove Electron token without spoofing Chromium version");
  assert.match(browserMain, /setZoomFactor\?\.\(1\)/);
  assert.match(browserMain, /webSecurity: true/);
  assert.match(browserMain, /sandbox: true/);
});


test("Persistent AI login data is verified before bounded application shutdown", () => {
  const browserMain = read("electron/externalAiBrowser.js");
  assert.match(browserMain, /flushStorageData/);
  assert.match(browserMain, /cookies\?\.flushStore/);
  assert.match(browserMain, /function flushAllSessions\(\)/);
  assert.match(browserMain, /Promise\.allSettled/);
  assert.match(browserMain, /SESSION_FLUSH_FAILED/);
  assert.match(browserMain, /function closeAllTabsAndWait/);
  assert.match(browserMain, /getAllRunning/);
  assert.match(main, /externalAiBrowser\.flushAllSessions\(\)/);
  assert.match(main, /SESSION_SHUTDOWN_FLUSH_TIMEOUT_MS = 15000/);
  assert.match(main, /closeAllTabsAndWait/);
  assert.match(main, /Keep MARGYN open/);
  assert.doesNotMatch(main, /setTimeout\(finishQuit, 700\)/);
  const quitStart = main.indexOf('externalAiBrowser.closeAllTabsAndWait');
  const closeBeforeFlush = quitStart;
  const flushAfterClose = main.indexOf('externalAiBrowser.flushAllSessions()', quitStart);
  assert.ok(closeBeforeFlush >= 0 && flushAfterClose > closeBeforeFlush, 'shutdown verifies page and worker closure before flushing sessions');
  const restartStart = main.indexOf('handleIpc("backup:restart"');
  const restartEnd = main.indexOf('handleIpc("external-ai:providers"', restartStart);
  const restartHandler = main.slice(restartStart, restartEnd);
  assert.match(restartHandler, /hardQuit\(\{ relaunch: true \}\)/);
  assert.doesNotMatch(restartHandler, /setTimeout|app\.exit\(0\)/);
});


test("External AI reserves a native-view gutter and renders a themed loading surface", () => {
  assert.match(browserUi, /start-3 end-0/);
  const loading = read("src/components/ai/ExternalAiLoading.tsx");
  assert.match(browserUi, /<ExternalAiLoading/);
  assert.match(loading, /Opening \{name\}/);
  assert.match(loading, /margynLogo\.src/);
  assert.match(read("src/styles/globals.css"), /\.mg-ext-load \{[^}]*var\(--mg-bg\)/);
  const panel = read("src/components/ai/AiPanel.tsx");
  assert.match(panel, /onPointerCancel=\{onUp\}/);
  assert.match(panel, /setPointerCapture\(e\.pointerId\)/);
});


test("External AI fullscreen expands in place and keeps the native page mounted and aligned", () => {
  const appContent = read("src/components/main/AppContent.tsx");
  const styles = read("src/styles/globals.css");
  // Reparenting/remounting the browser subtree can invalidate the DOM rect used
  // to position Electron's native WebContentsView, so fullscreen must stay in place.
  assert.doesNotMatch(browserUi, /createPortal|fullscreenPortalHost/);
  assert.match(browserUi, /if \(!active\) setExternalFullscreen\(false\)/);
  assert.match(browserUi, /getBoundingClientRect\(\)/);
  assert.match(browserUi, /externalAiSetLayout\(/);
  assert.match(panel, /mg-ai-fullscreen !fixed !inset-x-0 !bottom-0 !top-\[var\(--titlebar-height\)\] !z-\[1900\] !h-auto !w-auto !max-w-none/);
  assert.match(panel, /externalFullscreen \? undefined : \{ width, maxWidth: "50%" \}/);
  assert.match(panel, /externalFullscreen && "hidden"/); // hide Lesson/Quiz/etc. strip
  assert.match(browserUi, /relative z-20 flex h-11 min-h-\[44px\]/); // keep External AI Home/Accounts/site tabs
  assert.match(appContent, /mg-workspace-column relative z-\[1000\]/);
  assert.match(styles, /\.mg-workspace-column:has\(\.mg-ai-fullscreen\) \{ z-index: 1200; \}/);
});

test("External AI Settings exposes independent account storage clearing", () => {
  const settings = read("src/components/ai/AiSettingsView.tsx");
  assert.match(settings, /External AI account storage/);
  assert.match(settings, /externalAiClearAccountStorage/);
  assert.match(settings, /Clear cookies & storage/);
  assert.match(settings, /const CLEAR_STORAGE_PHRASE = "CLEAR STORAGE"/);
  assert.match(settings, /setPendingClear\(account\)/);
  assert.match(settings, /<AiModalLayer onClose=/);
  assert.match(settings, /role="dialog" aria-modal="true"/);
  assert.match(settings, /clearTyped !== CLEAR_STORAGE_PHRASE/);
});

test("External AI account session is account-owned, not provider-owned", () => {
  const browser = read("electron/externalAiBrowser.js");
  assert.match(browser, /persist:margyn-external-ai-\$\{String\(accountId\)\.toLowerCase\(\)\}/);
  assert.match(browser, /const resolvedAccountId = String\(accountId \|\| ''\)/);
  assert.doesNotMatch(browser, /profileId/);
  assert.match(browser, /sessionsByAccount/);
  assert.match(browser, /entry\.accountId === account\.id/);
  assert.match(browser, /clearStorageData\(\)/);
});
