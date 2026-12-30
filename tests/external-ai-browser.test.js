"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { EventEmitter } = require("node:events");
const { createExternalAiBrowser, isSafeExternalAiUrl, isAllowedExternalAiNavigation, shortcutComboFromInput, DEFAULT_PROVIDERS } = require("../electron/externalAiBrowser");

class FakeSession {
  constructor(partition) {
    this.partition = partition;
    this.clearedStorage = false;
    this.clearedCache = false;
    this.storageFlushes = 0;
    this.cookieFlushes = 0;
    this.cookies = {
      values: [], setCalls: [],
      get: async () => this.cookies.values,
      set: async (cookie) => { this.cookies.setCalls.push(cookie); this.cookies.values.push(cookie); },
      flushStore: async () => { this.cookieFlushes += 1; },
    };
    this.serviceWorkers = { getAllRunning: () => ({}) };
  }
  setPermissionRequestHandler(handler) { this.permissionRequestHandler = handler; }
  setPermissionCheckHandler(handler) { this.permissionCheckHandler = handler; }
  flushStorageData() { this.storageFlushes += 1; }
  async clearStorageData() { this.clearedStorage = true; }
  async clearCache() { this.clearedCache = true; }
}
class FakeWebContents extends EventEmitter {
  constructor() {
    super();
    this.destroyed = false;
    this.url = "";
    this.userAgent = "Mozilla/5.0 Chrome/123.0.0.0 Electron/44.4.3 Safari/537.36";
    this.zoomFactor = 1.25;
    this.back = false;
    this.forward = false;
    this.actions = [];
  }
  setWindowOpenHandler(handler) { this.windowOpenHandler = handler; }
  async loadURL(url) { this.url = url; return true; }
  getURL() { return this.url; }
  getUserAgent() { return this.userAgent; }
  setUserAgent(value) { this.userAgent = value; }
  setZoomFactor(value) { this.zoomFactor = value; }
  canGoBack() { return this.back; }
  canGoForward() { return this.forward; }
  goBack() { this.actions.push("back"); }
  goForward() { this.actions.push("forward"); }
  reload() { this.actions.push("reload"); }
  undo() { this.actions.push("undo"); }
  redo() { this.actions.push("redo"); }
  cut() { this.actions.push("cut"); }
  copy() { this.actions.push("copy"); }
  paste() { this.actions.push("paste"); }
  selectAll() { this.actions.push("select-all"); }
  isDestroyed() { return this.destroyed; }
  close() { this.destroyed = true; }
}
class FakeWebContentsView {
  constructor({ webPreferences }) {
    this.webPreferences = webPreferences;
    this.webContents = new FakeWebContents();
    this.visible = true;
    this.bounds = null;
  }
  setBackgroundColor(color) { this.background = color; }
  setVisible(value) { this.visible = value; }
  setBounds(bounds) { this.bounds = bounds; }
}
function fixture(existingRoot = null, { safeStorage = null } = {}) {
  const root = existingRoot || fs.mkdtempSync(path.join(os.tmpdir(), "margyn-external-ai-"));
  const sessions = new Map();
  const children = new Set();
  const win = {
    destroyed: false,
    webContents: { isDestroyed: () => false, sent: [], send(channel, payload) { this.sent.push({ channel, payload }); } },
    contentView: {
      addChildView(view) { children.add(view); },
      removeChildView(view) { children.delete(view); },
    },
    isDestroyed() { return this.destroyed; },
    getContentSize() { return [1200, 900]; },
  };
  const aiBridgeBindings = { current: { exportLesson: "ctrl+l", exportQuiz: "ctrl+q", importLesson: "ctrl+shift+l", importQuiz: "ctrl+shift+q", exportPlayerAudio: "ctrl+u", importPlayerAudio: "ctrl+shift+u" } };
  const dispatchedShortcuts = [];
  const clipboardWrites = [];
  const browser = createExternalAiBrowser({
    app: { getPath: () => root },
    WebContentsView: FakeWebContentsView,
    session: { fromPartition(partition) {
      if (!sessions.has(partition)) sessions.set(partition, new FakeSession(partition));
      return sessions.get(partition);
    } },
    fs, path, crypto,
    getMainWindow: () => win,
    safeStorage,
    getAiBridgeShortcuts: () => aiBridgeBindings.current,
    isShortcutRecording: () => false,
    dispatchShortcut: (combo) => dispatchedShortcuts.push(combo),
    clipboard: { writeText: (value) => clipboardWrites.push(value) },
  });
  // Most interaction fixtures represent the app after the splash has closed.
  // Separate tests explicitly exercise the pre-ready hidden state.
  browser.setAppSurfaceReady(true);
  return { root, sessions, children, win, browser, aiBridgeBindings, dispatchedShortcuts, clipboardWrites };
}

test("external AI catalogue includes the major first-party services", () => {
  const ids = DEFAULT_PROVIDERS.map((provider) => provider.id);
  for (const id of ["chatgpt", "grok", "claude", "gemini", "deepseek", "qwen", "copilot", "perplexity"]) {
    assert.ok(ids.includes(id), `missing ${id}`);
  }
  assert.ok(DEFAULT_PROVIDERS.every((provider) => provider.url.startsWith("https://") && provider.brand && provider.category));
  assert.ok(ids.includes("poe") && ids.includes("meta-ai") && ids.includes("kimi") && ids.includes("huggingchat"));
});

test("External AI catalogue is synchronised between renderer and Electron and includes verified international chat services", () => {
  const fs = require("node:fs");
  const renderer = fs.readFileSync(require("node:path").join(__dirname, "../src/components/ai/ExternalAiBrowser.tsx"), "utf8");
  const rendererIds = [...renderer.matchAll(/\{ id: "([^"]+)"/g)].map((match) => match[1]);
  const electronIds = DEFAULT_PROVIDERS.map((provider) => provider.id);
  assert.deepEqual([...rendererIds].sort(), [...electronIds].sort(), "renderer and Electron provider lists must stay identical");
  assert.equal(new Set(electronIds).size, electronIds.length, "provider IDs must be unique");
  for (const id of ["pi", "dola", "z-ai", "minimax", "longcat", "duck-ai", "kagi", "deepai", "lmarena", "openrouter", "venice", "hix", "monica", "sider", "genspark", "character-ai", "replika", "nomi", "kindroid", "polybuzz", "chathub", "merlin", "chatllm", "ai-dungeon"]) {
    assert.ok(electronIds.includes(id), `missing international chatbot ${id}`);
    const provider = DEFAULT_PROVIDERS.find((item) => item.id === id);
    assert.ok(provider && isAllowedExternalAiNavigation(provider.url, id), `${id} must permit its own HTTPS origin`);
  }
});

test("external AI navigation only accepts safe public HTTPS URLs", () => {
  assert.equal(isSafeExternalAiUrl("https://chatgpt.com/"), true);
  assert.equal(isSafeExternalAiUrl("https://accounts.google.com/"), true);
  assert.equal(isSafeExternalAiUrl("http://chatgpt.com/"), false);
  assert.equal(isSafeExternalAiUrl("file:///etc/passwd"), false);
  assert.equal(isSafeExternalAiUrl("javascript:alert(1)"), false);
  assert.equal(isSafeExternalAiUrl("https://localhost/"), false);
  assert.equal(isSafeExternalAiUrl("https://127.0.0.1/"), false);
  assert.equal(isSafeExternalAiUrl("https://192.168.1.10/"), false);
  assert.equal(isSafeExternalAiUrl("https://[::1]/"), false);
  assert.equal(isSafeExternalAiUrl("https://[fc00::1]/"), false);
  assert.equal(isSafeExternalAiUrl("https://[::ffff:192.168.1.2]/"), false);
  assert.equal(isSafeExternalAiUrl("https://user:pass@example.com/"), false);
});


test("external AI navigation is restricted to the selected provider and known identity providers", () => {
  assert.equal(isAllowedExternalAiNavigation("https://chatgpt.com/", "chatgpt"), true);
  assert.equal(isAllowedExternalAiNavigation("https://auth.openai.com/authorize", "chatgpt"), true);
  assert.equal(isAllowedExternalAiNavigation("https://accounts.google.com/", "chatgpt"), true);
  assert.equal(isAllowedExternalAiNavigation("https://login.microsoftonline.com/", "copilot"), true);
  assert.equal(isAllowedExternalAiNavigation("https://auth.anthropic.com/", "claude"), true);
  assert.equal(isAllowedExternalAiNavigation("https://chat.deepseek.com/", "deepseek"), true);
  assert.equal(isAllowedExternalAiNavigation("https://chat.qwen.ai/", "qwen"), true);
  assert.equal(isAllowedExternalAiNavigation("https://chatgpt.com.attacker.example/", "chatgpt"), false);
  assert.equal(isAllowedExternalAiNavigation("https://attacker.example/", "chatgpt"), false);
  assert.equal(isAllowedExternalAiNavigation("https://chatgpt.com/", "unknown-provider"), false);
  assert.equal(isAllowedExternalAiNavigation("http://chatgpt.com/", "chatgpt"), false);
});

test("remote AI sessions deny privileged permissions and scope sanitized clipboard writes to trusted origins", () => {
  const f = fixture();
  const profile = f.browser.createAccount({ name: "Secure" });
  f.browser.openTab({ tabId: "ext_secure_12345678", providerId: "chatgpt", accountId: profile.id });
  const ses = f.sessions.get(`persist:margyn-external-ai-${profile.id}`);
  const request = (permission, requestingUrl) => new Promise((resolve) => {
    ses.permissionRequestHandler({ getURL: () => requestingUrl }, permission, resolve, { requestingUrl });
  });
  assert.equal(ses.permissionCheckHandler({ getURL: () => "https://chatgpt.com/" }, "clipboard-sanitized-write", "https://chatgpt.com"), true);
  assert.equal(ses.permissionCheckHandler({ getURL: () => "https://attacker.example/" }, "clipboard-sanitized-write", "https://attacker.example"), false);
  return Promise.all([
    request("clipboard-sanitized-write", "https://chatgpt.com/"),
    request("media", "https://chatgpt.com/"),
    request("geolocation", "https://chatgpt.com/"),
    request("clipboard-sanitized-write", "https://attacker.example/"),
  ]).then((results) => {
    assert.deepEqual(results, [true, false, false, false]);
    const view = Array.from(f.children)[0];
    assert.equal(view.webPreferences.nodeIntegration, false);
    assert.equal(view.webPreferences.contextIsolation, true);
    assert.equal(view.webPreferences.sandbox, true);
    assert.equal(view.webPreferences.webSecurity, true);
    assert.equal(view.webPreferences.devTools, false);
    assert.equal("preload" in view.webPreferences, false);
    fs.rmSync(f.root, { recursive: true, force: true });
  });
});

test("separate External AI accounts receive independent persistent browser sessions", async () => {
  const f = fixture();
  const personal = f.browser.createAccount({ name: "Personal" });
  const work = f.browser.createAccount({ name: "Work" });
  assert.notEqual(personal.id, work.id);
  assert.equal(f.browser.listAccounts().length, 2);

  f.browser.openTab({ tabId: "ext_personal_123456", providerId: "chatgpt", accountId: personal.id });
  f.browser.openTab({ tabId: "ext_work_1234567", providerId: "chatgpt", accountId: work.id });
  const views = Array.from(f.children);
  assert.equal(views.length, 2);
  assert.notEqual(views[0].webPreferences.session, views[1].webPreferences.session);
  assert.notEqual(views[0].webPreferences.session.partition, views[1].webPreferences.session.partition);
  assert.ok(views.every((view) => view.webPreferences.session.partition.startsWith("persist:margyn-external-ai-")));
  assert.ok(views.every((view) => view.webPreferences.nodeIntegration === false && view.webPreferences.contextIsolation === true && view.webPreferences.sandbox === true));
  fs.rmSync(f.root, { recursive: true, force: true });
});



test("user-configured AI Bridge accelerators are intercepted while the embedded site has focus", () => {
  const f = fixture();
  const profile = f.browser.createAccount({ name: "Keyboard" });
  f.browser.openTab({ tabId: "ext_keyboard_123456", providerId: "chatgpt", accountId: profile.id });
  const view = Array.from(f.children)[0];
  let prevented = false;
  view.webContents.emit("before-input-event", { preventDefault() { prevented = true; } }, {
    type: "keyDown", key: "l", code: "KeyL", control: true,
  });
  assert.equal(prevented, true);
  assert.deepEqual(f.dispatchedShortcuts, ["ctrl+l"]);

  f.aiBridgeBindings.current = { exportLesson: "alt+shift+j", exportQuiz: "ctrl+q", importLesson: "ctrl+shift+l", importQuiz: "ctrl+shift+q" };
  prevented = false;
  view.webContents.emit("before-input-event", { preventDefault() { prevented = true; } }, {
    type: "keyDown", key: "j", code: "KeyJ", alt: true, shift: true,
  });
  assert.equal(prevented, true);
  assert.deepEqual(f.dispatchedShortcuts, ["ctrl+l", "alt+shift+j"]);

  prevented = false;
  view.webContents.emit("before-input-event", { preventDefault() { prevented = true; } }, {
    type: "keyDown", key: "x", code: "KeyX", control: true,
  });
  assert.equal(prevented, false);
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("tab close and application shutdown flush persistent account storage and cookies", async () => {
  const f = fixture();
  const profile = f.browser.createAccount({ name: "Persistent" });
  f.browser.openTab({ tabId: "ext_persist_123456", providerId: "chatgpt", accountId: profile.id });
  const ses = Array.from(f.children)[0].webPreferences.session;

  assert.equal(f.browser.closeTab("ext_persist_123456"), true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ses.storageFlushes, 1);
  assert.equal(ses.cookieFlushes, 1);

  await f.browser.flushAllSessions();
  assert.equal(ses.storageFlushes, 2);
  assert.equal(ses.cookieFlushes, 2);
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("session flush failures are returned to the caller instead of being hidden by allSettled", async () => {
  const f = fixture();
  const first = f.browser.createAccount({ name: "Flush failure" });
  const second = f.browser.createAccount({ name: "Flush success" });
  f.browser.openTab({ tabId: "ext_flush_fail_123", providerId: "chatgpt", accountId: first.id });
  f.browser.openTab({ tabId: "ext_flush_ok_123", providerId: "claude", accountId: second.id });
  const failedSession = f.sessions.get(`persist:margyn-external-ai-${first.id}`);
  failedSession.flushStorageData = () => { throw new Error("simulated storage backend failure"); };
  await assert.rejects(f.browser.flushAllSessions(), (error) => {
    assert.equal(error.code, "SESSION_FLUSH_FAILED");
    assert.equal(error.failures.length, 1);
    assert.equal(error.failures[0].accountId, first.id);
    assert.match(error.message, /simulated storage backend failure/);
    return true;
  });
  assert.equal(f.sessions.get(`persist:margyn-external-ai-${second.id}`).storageFlushes, 1);
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("CHIPS vault entries are retained instead of downgraded through Electron 44 cookies.set", async () => {
  const safeStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "os_crypt",
    encryptString: (value) => Buffer.from(String(value), "utf8"),
    decryptString: (value) => Buffer.from(value).toString("utf8"),
  };
  const f = fixture(null, { safeStorage });
  const account = f.browser.createAccount({ name: "Partitioned cookie" });
  const cookie = {
    domain: ".example.com", name: "__Host-session", value: "opaque", path: "/",
    secure: true, httpOnly: true, sameSite: "no_restriction", session: true,
    partitionKey: { topLevelSite: "https://top-level.example", hasCrossSiteAncestor: false },
  };
  const vaultDir = path.join(f.root, "external-ai-session-cookies");
  fs.mkdirSync(vaultDir, { recursive: true });
  fs.writeFileSync(path.join(vaultDir, `${account.id}.restore`), safeStorage.encryptString(JSON.stringify([cookie])));
  f.browser.openTab({ tabId: "ext_chips_cookie_123", providerId: "chatgpt", accountId: account.id });
  await f.browser.snapshotForBackup();
  const ses = f.sessions.get(`persist:margyn-external-ai-${account.id}`);
  assert.equal(ses.cookies.setCalls.length, 0, "partitioned cookie is not downgraded to an unpartitioned cookie");
  assert.equal(fs.existsSync(path.join(vaultDir, `${account.id}.restore`)), true, "unsupported partitioned-cookie restore data is retained");
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("backup waits for Service Workers to become idle after closing page renderers", async () => {
  const f = fixture();
  const account = f.browser.createAccount({ name: "Worker idle" });
  f.browser.openTab({ tabId: "ext_worker_idle_123", providerId: "chatgpt", accountId: account.id });
  const ses = f.sessions.get(`persist:margyn-external-ai-${account.id}`);
  let calls = 0;
  ses.serviceWorkers.getAllRunning = () => (++calls < 3 ? { 1: { scope: "https://chatgpt.com/" } } : {});
  await f.browser.snapshotForBackup();
  assert.ok(calls >= 3);
  assert.equal(f.browser.getOpenTabCount(), 0);
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("backup refuses to proceed while a Service Worker remains active", async () => {
  const f = fixture();
  const account = f.browser.createAccount({ name: "Worker active" });
  f.browser.openTab({ tabId: "ext_worker_active_123", providerId: "chatgpt", accountId: account.id });
  const ses = f.sessions.get(`persist:margyn-external-ai-${account.id}`);
  ses.serviceWorkers.getAllRunning = () => ({ 1: { scope: "https://chatgpt.com/" } });
  await assert.rejects(f.browser.closeAllTabsAndWait({ serviceWorkerTimeoutMs: 0 }), /Service Workers.*still active/);
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("native browser views stay hidden until the main application surface is ready", () => {
  const f = fixture();
  f.browser.setAppSurfaceReady(false);
  const account = f.browser.createAccount({ name: "Startup guard" });
  f.browser.openTab({ tabId: "ext_startup_guard_123", providerId: "chatgpt", accountId: account.id });
  const view = Array.from(f.children)[0];
  f.browser.setLayout({ tabId: "ext_startup_guard_123", visible: true, bounds: { x: 20, y: 30, width: 800, height: 600 } });
  assert.equal(view.visible, false);
  f.browser.setAppSurfaceReady(true);
  assert.equal(view.visible, true);
  assert.deepEqual(view.bounds, { x: 20, y: 30, width: 800, height: 600 });
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("layout bounds are clamped to the MARGYN content view and only the active tab is visible", () => {
  const f = fixture();
  const first = f.browser.createAccount({ name: "Personal" });
  const second = f.browser.createAccount({ name: "Work" });
  f.browser.openTab({ tabId: "ext_claude_123456", providerId: "claude", accountId: first.id });
  f.browser.openTab({ tabId: "ext_gemini_123456", providerId: "gemini", accountId: second.id });
  const views = Array.from(f.children);
  f.browser.setLayout({ tabId: "ext_gemini_123456", visible: true, bounds: { x: 100, y: 120, width: 5000, height: 5000 } });
  assert.equal(views[0].visible, false);
  assert.equal(views[1].visible, true);
  assert.deepEqual(views[1].bounds, { x: 100, y: 120, width: 1100, height: 780 });
  f.browser.setLayout({ tabId: null, visible: false, bounds: null });
  assert.ok(views.every((view) => view.visible === false));
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("native browser view yields to the branded renderer loading state and returns after load", () => {
  const f = fixture();
  const profile = f.browser.createAccount({ name: "Personal" });
  f.browser.openTab({ tabId: "ext_chatgpt_123456", providerId: "chatgpt", accountId: profile.id });
  const view = Array.from(f.children)[0];
  f.browser.setLayout({ tabId: "ext_chatgpt_123456", visible: true, bounds: { x: 120, y: 80, width: 700, height: 600 } });
  assert.equal(view.visible, true);
  view.webContents.emit("did-start-navigation", {}, "https://chatgpt.com/", false, true);
  assert.equal(view.visible, false);
  view.webContents.emit("did-finish-load");
  assert.equal(view.visible, true);
  assert.deepEqual(view.bounds, { x: 120, y: 80, width: 700, height: 600 });
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("embedded AI pages use a browser-like user agent without changing Chromium version or security", () => {
  const f = fixture();
  const account = f.browser.createAccount({ name: "Browser presentation" });
  f.browser.openTab({ tabId: "ext_browser_style_123", providerId: "chatgpt", accountId: account.id });
  const view = Array.from(f.children)[0];
  assert.match(view.webContents.userAgent, /Chrome\/123\.0\.0\.0/);
  assert.doesNotMatch(view.webContents.userAgent, /Electron\//);
  assert.equal(view.webContents.zoomFactor, 1);
  assert.equal(view.background, "#ffffff", "transparent page areas should use a browser-like white canvas default");
  assert.equal(view.webPreferences.webSecurity, true);
  assert.equal(view.webPreferences.contextIsolation, true);
  assert.equal(view.webPreferences.sandbox, true);
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("website right-click opens a MARGYN-controlled native-layer handoff and restores the page on dismissal", () => {
  const f = fixture();
  const account = f.browser.createAccount({ name: "Context menu" });
  f.browser.openTab({ tabId: "ext_context_menu_123", providerId: "chatgpt", accountId: account.id });
  const view = Array.from(f.children)[0];
  f.browser.setLayout({ tabId: "ext_context_menu_123", visible: true, bounds: { x: 90, y: 120, width: 900, height: 650 } });
  view.webContents.back = true;
  view.webContents.forward = true;
  let prevented = false;
  view.webContents.emit("context-menu", { preventDefault() { prevented = true; } }, {
    x: 25, y: 40, selectionText: "selected phrase", linkURL: "https://chatgpt.com/c/abc", isEditable: false, mediaType: "none",
  });
  assert.equal(prevented, true);
  assert.equal(view.visible, false, "native page must yield to the renderer-owned MARGYN menu");
  const event = f.win.webContents.sent.find((message) => message.channel === "external-ai:event" && message.payload.type === "context-menu");
  assert.ok(event);
  assert.equal(event.payload.x, 115);
  assert.equal(event.payload.y, 160);
  assert.equal(event.payload.selectionText, "selected phrase");
  assert.equal(event.payload.canGoBack, true);
  assert.equal(event.payload.canGoForward, true);

  // Layout updates while the context menu is open must not reveal the native page.
  f.browser.setLayout({ tabId: "ext_context_menu_123", visible: true, bounds: { x: 90, y: 120, width: 900, height: 650 } });
  assert.equal(view.visible, false);
  assert.equal(f.browser.contextAction({ tabId: "ext_context_menu_123", action: "back" }), true);
  assert.equal(f.browser.contextAction({ tabId: "ext_context_menu_123", action: "forward" }), true);
  assert.equal(f.browser.contextAction({ tabId: "ext_context_menu_123", action: "reload" }), true);
  assert.equal(f.browser.contextAction({ tabId: "ext_context_menu_123", action: "copy-selection", selectedText: "selected phrase" }), true);
  assert.deepEqual(view.webContents.actions, ["back", "forward", "reload"]);
  assert.deepEqual(f.clipboardWrites, ["selected phrase"]);
  assert.equal(f.browser.dismissContextMenu("ext_context_menu_123"), true);
  assert.equal(view.visible, true);
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("duplicate-tab URL lookup returns only provider-approved HTTPS locations", () => {
  const f = fixture();
  const account = f.browser.createAccount({ name: "Duplicate current URL" });
  f.browser.openTab({ tabId: "ext_duplicate_source_123", providerId: "chatgpt", accountId: account.id });
  const source = Array.from(f.children)[0];
  source.webContents.url = "https://chatgpt.com/c/abc?model=gpt";
  assert.equal(f.browser.getTabUrl("ext_duplicate_source_123"), "https://chatgpt.com/c/abc?model=gpt");
  assert.equal(f.browser.openTab({ tabId: "ext_duplicate_copy_123", providerId: "chatgpt", accountId: account.id, url: f.browser.getTabUrl("ext_duplicate_source_123") }).ok, true);
  const views = Array.from(f.children);
  assert.equal(views[1].webContents.url, "https://chatgpt.com/c/abc?model=gpt");
  assert.throws(() => f.browser.openTab({ tabId: "ext_duplicate_bad_url_123", providerId: "chatgpt", accountId: account.id, url: "https://attacker.example/" }), /not allowed/);
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("deleting one account erases only its session and closes only its tabs", async () => {
  const f = fixture();
  const personal = f.browser.createAccount({ name: "Personal" });
  const work = f.browser.createAccount({ name: "Work" });
  f.browser.openTab({ tabId: "ext_deepseek_personal", providerId: "deepseek", accountId: personal.id });
  f.browser.openTab({ tabId: "ext_deepseek_work_123", providerId: "deepseek", accountId: work.id });
  await f.browser.deleteAccount(personal.id);
  assert.deepEqual(f.browser.listAccounts().map((account) => account.id), [work.id]);
  assert.equal(f.browser.getOpenTabCount(), 1);
  assert.equal(f.children.size, 1);
  const personalSession = f.sessions.get(`persist:margyn-external-ai-${personal.id}`);
  const workSession = f.sessions.get(`persist:margyn-external-ai-${work.id}`);
  assert.equal(personalSession.clearedStorage, true);
  assert.equal(personalSession.clearedCache, true);
  assert.equal(workSession.clearedStorage, false);
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("reset removes all External AI accounts and closes every embedded view", async () => {
  const f = fixture();
  const one = f.browser.createAccount({ name: "Personal" });
  const two = f.browser.createAccount({ name: "Work" });
  f.browser.openTab({ tabId: "ext_grok_profile_123", providerId: "grok", accountId: one.id });
  f.browser.openTab({ tabId: "ext_qwen_profile_123", providerId: "qwen", accountId: two.id });
  const result = await f.browser.resetAllAccounts();
  assert.deepEqual(result, { ok: true, clearedAccounts: 2 });
  assert.equal(f.browser.listAccounts().length, 0);
  assert.equal(f.browser.getOpenTabCount(), 0);
  assert.equal(f.children.size, 0);
  assert.ok(Array.from(f.sessions.values()).every((session) => session.clearedStorage && session.clearedCache));
  assert.ok(f.win.webContents.sent.some((message) => message.channel === "external-ai:event" && message.payload.type === "reset"));
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("one External AI account shares exactly one persistent browser session across different AI websites", async () => {
  const f = fixture();
  const account = f.browser.createAccount({ name: "Multi-site workspace" });
  f.browser.openTab({ tabId: "ext_account_chatgpt_123", providerId: "chatgpt", accountId: account.id });
  f.browser.openTab({ tabId: "ext_account_grok_123456", providerId: "grok", accountId: account.id });
  f.browser.openTab({ tabId: "ext_account_claude_1234", providerId: "claude", accountId: account.id });
  f.browser.openTab({ tabId: "ext_account_grok_second_12", providerId: "grok", accountId: account.id });
  const views = Array.from(f.children);
  assert.equal(views.length, 4);
  assert.equal(new Set(views.map((view) => view.webPreferences.session)).size, 1);
  assert.equal(new Set(views.map((view) => view.webPreferences.session.partition)).size, 1);
  assert.equal(views[0].webPreferences.session.partition, `persist:margyn-external-ai-${account.id}`);
  assert.deepEqual(views.map((view) => view.webPreferences.session.partition), Array(4).fill(`persist:margyn-external-ai-${account.id}`));
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("different External AI accounts use isolated sessions while provider tabs within each account share a session", async () => {
  const f = fixture();
  const first = f.browser.createAccount({ name: "Gmail identity" });
  const second = f.browser.createAccount({ name: "Outlook identity" });
  f.browser.openTab({ tabId: "ext_gmail_chatgpt_123", providerId: "chatgpt", accountId: first.id });
  f.browser.openTab({ tabId: "ext_gmail_grok_123456", providerId: "grok", accountId: first.id });
  f.browser.openTab({ tabId: "ext_outlook_chatgpt_123", providerId: "chatgpt", accountId: second.id });
  const views = Array.from(f.children);
  assert.equal(views[0].webPreferences.session, views[1].webPreferences.session);
  assert.notEqual(views[0].webPreferences.session, views[2].webPreferences.session);
  assert.notEqual(views[0].webPreferences.session.partition, views[2].webPreferences.session.partition);
  assert.equal(f.browser.getTabOwnership("ext_gmail_grok_123456").accountId, first.id);
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("account storage clearing closes only its active WebContents and preserves account/tab metadata", async () => {
  const f = fixture();
  const first = f.browser.createAccount({ name: "Clear me" });
  const second = f.browser.createAccount({ name: "Keep me" });
  f.browser.saveAccountTabs(first.id, { tabs: [{ id: "ext_clear_account_123", providerId: "chatgpt", title: "ChatGPT" }], activeTabId: "ext_clear_account_123" });
  f.browser.openTab({ tabId: "ext_clear_account_123", providerId: "chatgpt", accountId: first.id });
  f.browser.openTab({ tabId: "ext_keep_account_1234", providerId: "grok", accountId: second.id });
  const secondSession = f.sessions.get(`persist:margyn-external-ai-${second.id}`);
  const result = await f.browser.clearAccountStorage(first.id);
  assert.equal(result.ok, true);
  assert.equal(result.closedTabs, 1);
  assert.equal(f.sessions.get(`persist:margyn-external-ai-${first.id}`).clearedStorage, true);
  assert.equal(f.sessions.get(`persist:margyn-external-ai-${first.id}`).clearedCache, true);
  assert.equal(secondSession.clearedStorage, false);
  assert.equal(secondSession.clearedCache, false);
  assert.equal(f.browser.getOpenTabCount(), 1);
  assert.equal(f.browser.listAccounts().find((account) => account.id === first.id).tabs.length, 1);
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("legacy provider profiles migrate to separate External AI accounts without changing their persistent partitions", async () => {
  const f = fixture();
  const legacyId = "a".repeat(32);
  fs.writeFileSync(path.join(f.root, "external-ai-profiles.json"), JSON.stringify({ schema: 1, profiles: [{ id: legacyId, providerId: "grok", name: "Legacy Grok", createdAt: 123, updatedAt: 124 }] }));
  const account = f.browser.listAccounts()[0];
  assert.equal(account.id, legacyId);
  assert.equal(account.name, "Legacy Grok");
  f.browser.openTab({ tabId: "ext_legacy_grok_123", providerId: "grok", accountId: account.id });
  assert.equal(Array.from(f.children)[0].webPreferences.session.partition, `persist:margyn-external-ai-${legacyId}`);
  fs.rmSync(f.root, { recursive: true, force: true });
});


test("account rename preserves the immutable ID, stored tabs, and partition identity", () => {
  const f = fixture();
  const account = f.browser.createAccount({ name: "Before rename" });
  f.browser.saveAccountTabs(account.id, { tabs: [{ id: "ext_rename_tab_1234", providerId: "grok", title: "Grok" }], activeTabId: "ext_rename_tab_1234" });
  const renamed = f.browser.renameAccount(account.id, "After rename");
  assert.equal(renamed.id, account.id);
  assert.equal(renamed.name, "After rename");
  assert.equal(renamed.tabs[0].id, "ext_rename_tab_1234");
  f.browser.openTab({ tabId: "ext_rename_tab_1234", providerId: "grok", accountId: renamed.id });
  assert.equal(Array.from(f.children)[0].webPreferences.session.partition, `persist:margyn-external-ai-${account.id}`);
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("new-tab browser shortcuts are blocked inside embedded AI website tabs", () => {
  const f = fixture();
  const account = f.browser.createAccount({ name: "Shortcut guard" });
  f.browser.openTab({ tabId: "ext_shortcut_guard_123", providerId: "chatgpt", accountId: account.id });
  const view = Array.from(f.children)[0];
  let prevented = false;
  view.webContents.emit("before-input-event", { preventDefault() { prevented = true; } }, { type: "keyDown", key: "t", code: "KeyT", control: true });
  assert.equal(prevented, true);
  fs.rmSync(f.root, { recursive: true, force: true });
});


test("account switching preserves background WebContents and prevents stale layouts from exposing another account", () => {
  const f = fixture();
  const first = f.browser.createAccount({ name: "First workspace" });
  f.browser.openTab({ tabId: "ext_first_workspace_123", providerId: "chatgpt", accountId: first.id });
  const firstView = Array.from(f.children)[0];
  f.browser.setLayout({ tabId: "ext_first_workspace_123", bounds: { x: 10, y: 20, width: 900, height: 700 }, visible: true });
  assert.equal(firstView.visible, true);
  const second = f.browser.createAccount({ name: "Second workspace" });
  f.browser.openTab({ tabId: "ext_second_workspace_12", providerId: "grok", accountId: second.id });
  const secondView = Array.from(f.children).find((view) => view.webPreferences.session.partition === `persist:margyn-external-ai-${second.id}`);
  f.browser.setLayout({ tabId: "ext_second_workspace_12", bounds: { x: 10, y: 20, width: 900, height: 700 }, visible: true });
  assert.equal(firstView.visible, false);
  assert.equal(secondView.visible, true);
  // A delayed renderer layout message from the old account cannot show its view.
  f.browser.setLayout({ tabId: "ext_first_workspace_123", bounds: { x: 10, y: 20, width: 900, height: 700 }, visible: true });
  assert.equal(firstView.visible, false);
  f.browser.setActiveAccount(first.id);
  f.browser.setLayout({ tabId: "ext_first_workspace_123", bounds: { x: 10, y: 20, width: 900, height: 700 }, visible: true });
  assert.equal(firstView.visible, true);
  assert.equal(f.children.size, 2);
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("account names are validated and duplicate labels cannot create ambiguous account selectors", () => {
  const f = fixture();
  f.browser.createAccount({ name: "Work" });
  assert.throws(() => f.browser.createAccount({ name: " work " }), /already exists/i);
  const second = f.browser.createAccount({ name: "Personal" });
  assert.throws(() => f.browser.renameAccount(second.id, "WORK"), /already exists/i);
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("account metadata and tab selection survive a main-process restart", () => {
  const firstRun = fixture();
  const account = firstRun.browser.createAccount({ name: "Persistent identity" });
  firstRun.browser.saveAccountTabs(account.id, { tabs: [{ id: "ext_persistent_tab_123", providerId: "claude", title: "Claude" }], activeTabId: "ext_persistent_tab_123" });
  const root = firstRun.root;
  const secondRun = fixture(root);
  const restored = secondRun.browser.listAccounts().find((entry) => entry.id === account.id);
  assert.equal(restored.name, "Persistent identity");
  assert.equal(restored.activeTabId, "ext_persistent_tab_123");
  assert.equal(secondRun.browser.getActiveAccountId(), account.id);
  secondRun.browser.openTab({ tabId: restored.activeTabId, providerId: "claude", accountId: restored.id });
  assert.equal(Array.from(secondRun.children)[0].webPreferences.session.partition, `persist:margyn-external-ai-${account.id}`);
  fs.rmSync(root, { recursive: true, force: true });
});


test("OAuth popup windows are allow-listed and share the originating account partition without app privileges", () => {
  const f = fixture();
  const account = f.browser.createAccount({ name: "Popup identity" });
  f.browser.openTab({ tabId: "ext_popup_identity_123", providerId: "chatgpt", accountId: account.id });
  const view = Array.from(f.children)[0];
  const allowed = view.webContents.windowOpenHandler({ url: "https://accounts.google.com/" });
  assert.equal(allowed.action, "allow");
  assert.equal(allowed.overrideBrowserWindowOptions.webPreferences.partition, `persist:margyn-external-ai-${account.id}`);
  assert.equal(allowed.overrideBrowserWindowOptions.webPreferences.nodeIntegration, false);
  assert.equal(allowed.overrideBrowserWindowOptions.webPreferences.contextIsolation, true);
  assert.equal(allowed.overrideBrowserWindowOptions.webPreferences.sandbox, true);
  assert.equal("preload" in allowed.overrideBrowserWindowOptions.webPreferences, false);
  assert.equal(view.webContents.windowOpenHandler({ url: "https://attacker.example/" }).action, "deny");
  const childContents = new FakeWebContents();
  const childWindow = Object.assign(new EventEmitter(), { webContents: childContents, close() { this.closed = true; }, isDestroyed() { return !!this.closed; } });
  view.webContents.emit("did-create-window", childWindow, { url: "https://accounts.google.com/" });
  assert.equal(childContents.windowOpenHandler({ url: "https://login.microsoftonline.com/" }).action, "allow");
  assert.equal(childContents.windowOpenHandler({ url: "https://attacker.example/" }).action, "deny");
  const nestedContents = new FakeWebContents();
  const nestedWindow = Object.assign(new EventEmitter(), { webContents: nestedContents, close() { this.closed = true; }, isDestroyed() { return !!this.closed; } });
  childContents.emit("did-create-window", nestedWindow, { url: "https://login.microsoftonline.com/" });
  assert.equal(nestedContents.windowOpenHandler({ url: "https://attacker.example/" }).action, "deny");
  f.browser.closeTab("ext_popup_identity_123");
  assert.equal(childWindow.closed, true);
  assert.equal(nestedWindow.closed, true);
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("account storage clearing waits for an in-flight tab-close cookie flush before deleting storage", async () => {
  const f = fixture();
  const account = f.browser.createAccount({ name: "Flush race" });
  f.browser.openTab({ tabId: "ext_flush_race_1234", providerId: "chatgpt", accountId: account.id });
  const ses = Array.from(f.children)[0].webPreferences.session;
  let releaseFlush;
  let flushStarted = false;
  let holdFirstFlush = true;
  ses.cookies.flushStore = () => {
    if (!holdFirstFlush) return Promise.resolve();
    holdFirstFlush = false;
    return new Promise((resolve) => { flushStarted = true; releaseFlush = resolve; });
  };
  f.browser.closeTab("ext_flush_race_1234");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(flushStarted, true);
  const clearing = f.browser.clearAccountStorage(account.id);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ses.clearedStorage, false);
  releaseFlush();
  await clearing;
  assert.equal(ses.clearedStorage, true);
  fs.rmSync(f.root, { recursive: true, force: true });
});

test("corrupt account metadata falls back to the last atomic backup and rewrites a valid store", () => {
  const firstRun = fixture();
  const account = firstRun.browser.createAccount({ name: "Recoverable workspace" });
  firstRun.browser.saveAccountTabs(account.id, { tabs: [{ id: "ext_recover_tab_123", providerId: "grok", title: "Grok" }], activeTabId: "ext_recover_tab_123" });
  firstRun.browser.saveAccountTabs(account.id, { tabs: [{ id: "ext_recover_tab_123", providerId: "grok", title: "Grok" }, { id: "ext_recover_tab_456", providerId: "claude", title: "Claude" }], activeTabId: "ext_recover_tab_456" });
  fs.writeFileSync(path.join(firstRun.root, "external-ai-accounts.json"), "{ definitely invalid");
  const secondRun = fixture(firstRun.root);
  const restored = secondRun.browser.listAccounts().find((entry) => entry.id === account.id);
  assert.equal(restored.name, "Recoverable workspace");
  assert.equal(restored.tabs.length, 1);
  assert.equal(restored.tabs[0].id, "ext_recover_tab_123");
  assert.doesNotThrow(() => JSON.parse(fs.readFileSync(path.join(firstRun.root, "external-ai-accounts.json"), "utf8")));
  fs.rmSync(firstRun.root, { recursive: true, force: true });
});

function openOne(name = "Acc", tabId = "ext_reg_12345678") {
  const f = fixture();
  const account = f.browser.createAccount({ name });
  f.browser.openTab({ tabId, providerId: "chatgpt", accountId: account.id });
  const view = Array.from(f.children)[0];
  f.browser.setLayout({ tabId, visible: true, bounds: { x: 0, y: 0, width: 600, height: 500 } });
  return { ...f, account, view, wc: view.webContents };
}
const rm = (f) => fs.rmSync(f.root, { recursive: true, force: true });

test("close-all is account-scoped, keeps storage and the other account's pages", async () => {
  const f = fixture();
  const a = f.browser.createAccount({ name: "A" });
  const b = f.browser.createAccount({ name: "B" });
  for (const [account, tabId] of [[a, "ext_a_tab_0001"], [b, "ext_b_tab_0001"]]) {
    f.browser.saveAccountTabs(account.id, { tabs: [{ id: tabId, providerId: "claude", title: "Claude" }], activeTabId: tabId });
    f.browser.openTab({ tabId, providerId: "claude", accountId: account.id });
  }
  const [viewA, viewB] = Array.from(f.children);
  assert.deepEqual(f.browser.listAccounts().map((x) => x.liveTabCount), [1, 1]);
  const result = f.browser.closeAccountTabs(a.id);
  assert.deepEqual(result.tabIds, ["ext_a_tab_0001"]);
  assert.equal(viewA.webContents.destroyed, true);
  assert.equal(viewB.webContents.destroyed, false);
  const [savedA, savedB] = f.browser.listAccounts();
  assert.deepEqual([savedA.tabs.length, savedA.liveTabCount, savedB.tabs.length], [0, 0, 1]);
  await new Promise((resolve) => setImmediate(resolve));
  for (const ses of f.sessions.values()) assert.equal(ses.clearedStorage || ses.clearedCache, false);
  assert.deepEqual(f.browser.closeAccountTabs(a.id).tabIds, [], "repeat and zero-tab calls are harmless");
  assert.throws(() => f.browser.closeAccountTabs("0".repeat(32)), /no longer exists/);
  assert.throws(() => f.browser.closeAccountTabs(undefined), /no longer exists/);
  rm(f);
});

test("sub-frame and in-page navigations never cover a loaded website", () => {
  const f = openOne();
  f.wc.emit("did-start-loading");
  f.wc.emit("did-start-navigation", {}, "https://challenges.example/", false, false);
  f.wc.emit("did-start-navigation", {}, "https://chatgpt.com/c/1", true, true);
  f.wc.emit("did-stop-loading");
  assert.equal(f.view.visible, true);
  rm(f);
});

test("a failed page stays hidden behind the explanation, even after Chromium finishes its error page", () => {
  const f = openOne();
  f.wc.emit("did-start-navigation", {}, "https://chatgpt.com/", false, true);
  f.wc.emit("did-fail-load", {}, -130, "ERR_PROXY_CONNECTION_FAILED", "https://chatgpt.com/", true);
  f.wc.emit("did-finish-load");
  f.wc.emit("did-stop-loading");
  assert.equal(f.view.visible, false);
  const events = f.win.webContents.sent.map((entry) => entry.payload);
  assert.match(events.find((e) => e.type === "error").message, /proxy/i);
  assert.ok(!events.some((e) => e.type === "loaded"));
  rm(f);
});

test("redirect guard applies to the top frame only", () => {
  const f = openOne();
  let blocked = 0;
  const event = () => ({ preventDefault() { blocked += 1; } });
  f.wc.emit("will-redirect", event(), "https://widget.example.net/", false, false);
  assert.equal(blocked, 0);
  f.wc.emit("will-redirect", event(), "https://evil.example.net/", false, true);
  assert.equal(blocked, 1);
  rm(f);
});

test("Bridge shortcuts use physical letter codes across English, Persian, and Arabic layouts", () => {
  const cases = [
    { key: "u", code: "KeyU", control: true, shift: true },
    { key: "ط", code: "KeyU", control: true, shift: true },
    { key: "ع", code: "KeyU", control: true, shift: true },
    { key: "U", code: "KeyU", modifiers: ["control", "shift"] },
  ];
  for (const input of cases) assert.equal(shortcutComboFromInput({ type: "keyDown", ...input }), "ctrl+shift+u");
  for (const letter of ["L", "Q", "U"]) {
    assert.equal(shortcutComboFromInput({ type: "keyDown", key: "ط", code: `Key${letter}`, control: true }), `ctrl+${letter.toLowerCase()}`);
    assert.equal(shortcutComboFromInput({ type: "keyDown", key: "ط", code: `Key${letter}`, control: true, shift: true }), `ctrl+shift+${letter.toLowerCase()}`);
  }
  assert.equal(shortcutComboFromInput({ type: "keyDown", key: "Delete", code: "NumpadDecimal", control: true }), "ctrl+delete");
});

test("left and right Ctrl/Shift modifier states resolve to the same shortcut", () => {
  // Electron reports the aggregate modifier flags for the final key event;
  // the side used to press Ctrl/Shift must not change the resolved command.
  const leftSide = { type: "keyDown", key: "ط", code: "KeyU", control: true, shift: true };
  const rightSide = { type: "keyDown", key: "ط", code: "KeyU", modifiers: ["control", "shift"] };
  assert.equal(shortcutComboFromInput(leftSide), "ctrl+shift+u");
  assert.equal(shortcutComboFromInput(rightSide), "ctrl+shift+u");
});

test("physical punctuation and numpad shortcuts are layout independent", () => {
  const cases = [
    [{ key: "،", code: "Comma", control: true }, "ctrl+comma"],
    [{ key: "؟", code: "Slash", control: true, shift: true }, "ctrl+shift+slash"],
    [{ key: "؛", code: "Semicolon", control: true }, "ctrl+semicolon"],
    [{ key: "\\", code: "Backslash", control: true }, "ctrl+backslash"],
    [{ key: "*", code: "NumpadMultiply", control: true }, "ctrl+multiply"],
    [{ key: "÷", code: "NumpadDivide", control: true }, "ctrl+divide"],
  ];
  for (const [input, expected] of cases) {
    assert.equal(shortcutComboFromInput({ type: "keyDown", ...input }), expected);
  }
});

test("Player Ctrl+U and Ctrl+Shift+U work from a Persian layout in the native External AI view", () => {
  const f = openOne();
  const prevented = [];
  const press = (input) => f.wc.emit("before-input-event", { preventDefault() { prevented.push(input.code); } }, { type: "keyDown", ...input });
  // Left and right modifiers collapse to the same Ctrl/Shift state in Electron.
  press({ key: "ط", code: "KeyU", control: true });
  press({ key: "ط", code: "KeyU", control: true, shift: true, modifiers: ["control", "shift"] });
  assert.deepEqual(f.dispatchedShortcuts, ["ctrl+u", "ctrl+shift+u"]);
  assert.deepEqual(prevented, ["KeyU", "KeyU"]);
  rm(f);
});

test("Bridge shortcuts do not auto-repeat", () => {
  const f = openOne();
  const press = (extra) => f.wc.emit("before-input-event", { preventDefault() {} }, { type: "keyDown", key: "م", code: "KeyL", control: true, ...extra });
  press({});
  press({ isAutoRepeat: true });
  assert.deepEqual(f.dispatchedShortcuts, ["ctrl+l"]);
  rm(f);
});

test("a damaged account store is preserved instead of being overwritten", () => {
  const f = fixture();
  const file = path.join(f.root, "external-ai-accounts.json");
  fs.writeFileSync(file, "{ truncated");
  fs.writeFileSync(`${file}.bak`, "also damaged");
  assert.deepEqual(f.browser.listAccounts(), []);
  const kept = fs.readdirSync(f.root).filter((name) => name.includes(".corrupt-")).map((name) => fs.readFileSync(path.join(f.root, name), "utf8")).sort();
  assert.deepEqual(kept, ["also damaged", "{ truncated"]);
  rm(f);
});

test("an unreadable account store aborts without writing anything", () => {
  const f = fixture();
  const file = path.join(f.root, "external-ai-accounts.json");
  fs.mkdirSync(file); // exists, but reading it fails
  assert.throws(() => f.browser.listAccounts(), /Nothing was changed/);
  assert.ok(fs.statSync(file).isDirectory());
  rm(f);
});
