const {
  app,
  BrowserWindow,
  WebContentsView,
  session,
  protocol,
  net,
  ipcMain,
  dialog,
  Menu,
  safeStorage,
  shell,
  clipboard,
  screen,
} = require("electron");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { pathToFileURL } = require("url");
const { createManagedLibrary } = require("./localLibrary");
const { createCoreDbStore } = require("./coreDbStore");
const { createDataLifecycle } = require("./dataLifecycle");
const { createProjectFileStore } = require("./projectFileStore");
const { createProjectAudioStore } = require("./projectAudioStore");
const { readWindowsFileClipboard } = require("./projectAudioClipboard");
const { createProjectAudioProtocolHandler } = require("./projectAudioProtocol");
const { createPdfFileStore } = require("./pdfFileStore");
const { createProjectKeyStore } = require("./projectKeyStore");
const { createExternalAiBrowser, shortcutComboFromInput } = require("./externalAiBrowser");
const { isDevelopmentRuntime } = require("./runtimeMode");
const backup = require("./backup");
const { getMainWindowSize } = require("./windowConfig");

// PERF: GPU raster / zero-copy keeps canvas + compositing off the CPU; the
// disabled features remove background services this app never uses.
app.commandLine.appendSwitch("enable-gpu-rasterization");
app.commandLine.appendSwitch("enable-zero-copy");
app.commandLine.appendSwitch(
  "disable-features",
  // CalculateNativeWinOcclusion: Windows occlusion polling thread (pure
  // overhead for a single-window app that has no animations while idle).
  "HardwareMediaKeyHandling,MediaSessionService,Translate,AutofillServerCommunication,OptimizationHints,CalculateNativeWinOcclusion",
);
app.commandLine.appendSwitch("disable-renderer-accessibility");

let mainWindow = null;
let forceQuit = false;
let hardQuitInProgress = false;
let isRecordingShortcut = false;
const DEFAULT_AI_BRIDGE_SHORTCUTS = Object.freeze({
  exportLesson: "ctrl+l",
  exportQuiz: "ctrl+q",
  importLesson: "ctrl+shift+l",
  importQuiz: "ctrl+shift+q",
  exportPlayerAudio: "ctrl+u",
  importPlayerAudio: "ctrl+shift+u",
});
let aiBridgeShortcuts = { ...DEFAULT_AI_BRIDGE_SHORTCUTS };

// ---- Close pipeline state --------------------------------------------------
// closeRequestPending: a close request was already sent to the renderer and the
//   renderer is (potentially) showing a "save changes?" modal. Further clicks on
//   the X button / Alt+F4 / before-quit must not stack more requests.
// closeAckTimer: watchdog. The renderer must acknowledge a close request almost
//   instantly; if it doesn't (frozen, still loading, listener missing, crashed)
//   we quit by force so the app can NEVER get stuck unable to close.
let closeRequestPending = false;
let closeAckTimer = null;
const CLOSE_ACK_TIMEOUT_MS = 1500;
const SESSION_SHUTDOWN_FLUSH_TIMEOUT_MS = 15000;

// ✅ Tracks whether the CURRENT renderer has registered its IPC listeners.
// Reset to false whenever the window closes, so a newly-created window's
// `renderer-ready` is honored correctly.
let isRendererReady = false;

// ✅ Array (not single string) so multiple concurrent file-open requests
// are never dropped. Two `second-instance` events firing in quick
// succession would otherwise overwrite each other.
let pendingFiles = [];

/**
 * Enqueue a file path, ignoring duplicates.
 * Duplicates can occur on macOS where both `open-file` and `process.argv`
 * may carry the same launch file.
 */
function enqueueFile(filePath) {
  if (!filePath || typeof filePath !== "string") return;
  if (!fs.existsSync(filePath)) return;
  if (pendingFiles.includes(filePath)) return;
  pendingFiles.push(filePath);
}

/**
 * Safely send a file to the renderer. Returns `false` if the renderer
 * isn't ready or the webContents isn't usable, in which case the caller
 * should keep the file in the queue.
 */
function dispatchFileToRenderer(filePath) {
  if (!filePath) return false;
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  if (!mainWindow.webContents || mainWindow.webContents.isDestroyed())
    return false;

  try {
    const extension = path.extname(filePath).toLowerCase();
    if (extension === ".margyn") {
      mainWindow.webContents.send("open-margyn-file", filePath);
    } else if (extension === ".pdf") {
      mainWindow.webContents.send("open-pdf-file", filePath);
    } else {
      return false;
    }
    return true;
  } catch (e) {
    console.error("dispatchFileToRenderer failed:", e);
    return false;
  }
}

/**
 * Drain the pending queue. Stops if dispatch fails (e.g., window destroyed
 * between events); the next `renderer-ready` will retry.
 */
function flushPendingFiles() {
  if (!isRendererReady) return;
  if (!mainWindow || mainWindow.isDestroyed()) return;

  let guard = 0;
  while (pendingFiles.length > 0 && guard < 100) {
    guard++;
    const file = pendingFiles[0];
    if (dispatchFileToRenderer(file)) {
      pendingFiles.shift();
    } else {
      break;
    }
  }
}

const isDev = isDevelopmentRuntime(app, process.env);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const devUrl = (() => {
  const requested = process.env.ELECTRON_START_URL || "http://127.0.0.1:3000";
  try {
    const parsed = new URL(requested);
    if (parsed.protocol !== "http:" || !LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "")) || parsed.username || parsed.password) {
      throw new Error("Development URL must use HTTP on a loopback host.");
    }
    return parsed.href;
  } catch (error) {
    console.error("Ignoring unsafe ELECTRON_START_URL; using the local development server.", error);
    return "http://127.0.0.1:3000/";
  }
})();
const devOrigin = new URL(devUrl).origin;

function isTrustedAppUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (isDev) return u.origin === devOrigin && u.protocol === "http:" && LOOPBACK_HOSTS.has(u.hostname.toLowerCase().replace(/^\[|\]$/g, ""));
    return u.protocol === "app:" && u.hostname === "bundle";
  } catch { return false; }
}

function isTrustedRenderer(event) {
  const wc = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
  if (!wc || wc.isDestroyed() || !event || event.sender !== wc) return false;
  if (event.senderFrame && wc.mainFrame && event.senderFrame !== wc.mainFrame) return false;
  const senderUrl = event.senderFrame && event.senderFrame.url ? event.senderFrame.url : wc.getURL();
  return isTrustedAppUrl(senderUrl);
}

function handleIpc(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedRenderer(event)) throw new Error("Blocked IPC request from an untrusted renderer.");
    return handler(event, ...args);
  });
}

function onIpc(channel, handler) {
  ipcMain.on(channel, (event, ...args) => {
    if (!isTrustedRenderer(event)) return;
    return handler(event, ...args);
  });
}

function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  // IPv6 prefixes apply to IPv6 literals only, not to names such as "fdroid.org".
  if (host.includes(":") && (host === "::" || host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:"))) return true;
  const octets = host.split(".").map(Number);
  if (octets.length === 4 && octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a, b] = octets;
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  return false;
}

function isSafeExternalUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return (u.protocol === "http:" || u.protocol === "https:") &&
      !u.username && !u.password && !isPrivateOrLocalHost(u.hostname);
  } catch { return false; }
}

if (isDev) {
  app.setPath("userData", path.join(app.getPath("appData"), "margyn-dev"));
}

// Opt-in measurement: set MARGYN_PERF_LOG=1 to append CPU/RAM metrics for
// each process (including the GPU process) plus native-view timing hooks.
// This records GPU-process CPU/RAM, not GPU-engine utilisation. Off by default.
if (process.env.MARGYN_PERF_LOG === "1") {
  app.whenReady().then(() => {
    const userData = app.getPath("userData");
    const file = path.join(userData, "perf-log.csv");
    const gpuFile = path.join(userData, "perf-gpu-log.csv");
    if (!fs.existsSync(file)) fs.writeFileSync(file, "time,pid,type,cpuPercent,workingSetKB,liveAiTabs\n");
    if (!fs.existsSync(gpuFile)) fs.writeFileSync(gpuFile, "time,gpuProcessCpuPercent,gpuProcessWorkingSetKB,liveAiTabs\n");
    setInterval(() => {
      const time = new Date().toISOString();
      const tabs = externalAiBrowser.getOpenTabCount();
      const metrics = app.getAppMetrics();
      const gpu = metrics.filter((metric) => String(metric.type).toLowerCase().includes("gpu"));
      const gpuCpu = gpu.reduce((sum, metric) => sum + (Number(metric.cpu?.percentCPUUsage) || 0), 0);
      const gpuMemory = gpu.reduce((sum, metric) => sum + (Number(metric.memory?.workingSetSize) || 0), 0);
      const rows = metrics.map((metric) => `${time},${metric.pid},${metric.type},${Number(metric.cpu?.percentCPUUsage || 0).toFixed(2)},${Number(metric.memory?.workingSetSize || 0)},${tabs}\n`);
      fs.appendFile(file, rows.join(""), () => {});
      fs.appendFile(gpuFile, `${time},${gpuCpu.toFixed(2)},${gpuMemory},${tabs}\n`, () => {});
    }, 5000).unref?.();
  });
}

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  // A restored backup is swapped in here, before anything opens the old data.
  try {
    backup.applyPendingRestore({ userDataDir: app.getPath("userData"), sessionDataDir: app.getPath("sessionData") });
  } catch (error) {
    console.error("Backup restore failed:", error);
    dialog.showErrorBox("MARGYN could not restore the backup", `Your previous data was kept. ${error.message}`);
  }
  /**
   * ✅ FIX: Previously this early-returned when `mainWindow` was null,
   * silently dropping the file (happens on macOS after all windows are
   * closed, or during the brief startup window before createWindow).
   * Now: recreate the window if needed, and queue files until the
   * renderer signals readiness.
   */
  app.on("second-instance", (event, commandLine) => {
    const files = commandLine.filter(
      (arg) =>
        arg &&
        typeof arg === "string" &&
        [".margyn", ".pdf"].includes(path.extname(arg).toLowerCase()) &&
        fs.existsSync(arg),
    );

    // Bring the window forward, or recreate it if there is none
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    } else if (app.isReady() && BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }

    if (files.length === 0) return;

    if (isRendererReady && mainWindow && !mainWindow.isDestroyed()) {
      for (const file of files) {
        if (!dispatchFileToRenderer(file)) enqueueFile(file);
      }
    } else {
      for (const file of files) enqueueFile(file);
    }
  });
}

/**
 * ✅ NEW: macOS `open-file` handler.
 * On macOS the OS delivers file-open requests through this event, NOT
 * through `second-instance`. It can fire before `app.whenReady()`, which
 * is exactly when we need the queue.
 */
app.on("open-file", (event, filePath) => {
  event.preventDefault();
  if (!filePath || !fs.existsSync(filePath)) return;

  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  } else if (app.isReady() && BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }

  if (isRendererReady && mainWindow && !mainWindow.isDestroyed()) {
    if (!dispatchFileToRenderer(filePath)) enqueueFile(filePath);
  } else {
    enqueueFile(filePath);
  }
});

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
  {
    scheme: "margyn-audio",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

const getUserDataPath = () => app.getPath("userData");
const getDbPath = () => path.join(getUserDataPath(), "margyn.db");
const getPdfPath = () =>
  path.join(getUserDataPath(), "active_document.pdf");
const getLibraryPath = () => path.join(getUserDataPath(), "library");
const coreDbStore = createCoreDbStore({ userDataDir: getUserDataPath() });
const dataLifecycle = createDataLifecycle({ userDataDir: getUserDataPath() });
const projectFileStore = createProjectFileStore();
const projectAudioStore = createProjectAudioStore({ userDataDir: getUserDataPath() });
const projectAudioPlaybackTokens = new Map();
const PROJECT_AUDIO_PLAYBACK_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
function issueProjectAudioPlaybackToken(projectPath, page) {
  const now = Date.now();
  for (const [token, entry] of projectAudioPlaybackTokens) {
    if (entry.expiresAt <= now) projectAudioPlaybackTokens.delete(token);
  }
  while (projectAudioPlaybackTokens.size >= 256) {
    const oldest = projectAudioPlaybackTokens.keys().next().value;
    if (!oldest) break;
    projectAudioPlaybackTokens.delete(oldest);
  }
  const token = crypto.randomBytes(32).toString("hex");
  projectAudioPlaybackTokens.set(token, { projectPath, page, expiresAt: now + PROJECT_AUDIO_PLAYBACK_TOKEN_TTL_MS });
  return token;
}
function resolveProjectAudioPlaybackToken(token) {
  const entry = projectAudioPlaybackTokens.get(token);
  if (!entry || entry.expiresAt <= Date.now()) {
    projectAudioPlaybackTokens.delete(token);
    return null;
  }
  return entry;
}
const pdfFileStore = createPdfFileStore();
const managedLibrary = createManagedLibrary({ fs, path, getLibraryPath });
const projectKeyStore = createProjectKeyStore({ userDataDir: getUserDataPath(), safeStorage });
const externalAiBrowser = createExternalAiBrowser({
  app, WebContentsView, session, fs, path, crypto,
  getMainWindow: () => mainWindow,
  clipboard,
  safeStorage,
  getAiBridgeShortcuts: () => aiBridgeShortcuts,
  isShortcutRecording: () => isRecordingShortcut,
  dispatchShortcut: (combo) => {
    const wc = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
    if (wc && !wc.isDestroyed()) wc.send("shortcut-triggered", combo);
  },
  onPerformanceEvent: (metric) => {
    if (process.env.MARGYN_PERF_LOG !== "1") return;
    const file = path.join(app.getPath("userData"), "perf-events.csv");
    if (!fs.existsSync(file)) fs.writeFileSync(file, "time,event,tabId,providerId,elapsedMs,mainProcessApplyMs\n");
    const value = (input) => `"${String(input ?? "").replace(/"/g, '""')}"`;
    const row = [metric.at, metric.event, metric.tabId, metric.providerId, metric.elapsedMs, metric.mainProcessApplyMs].map(value).join(",");
    fs.appendFile(file, `${row}\n`, () => {});
  },
});
const getLastDirPath = () => path.join(app.getPath("userData"), "last_dir.txt");

if (!fs.existsSync(getLibraryPath())) {
  try {
    fs.mkdirSync(getLibraryPath(), { recursive: true });
  } catch (e) {}
}

const getLastDir = () => {
  try {
    const p = getLastDirPath();
    if (fs.existsSync(p)) return fs.readFileSync(p, "utf-8");
  } catch (e) {}
  return app.getPath("documents");
};

const setLastDir = (dir) => {
  try {
    fs.writeFileSync(getLastDirPath(), dir);
  } catch (e) {}
};

/**
 * ✅ FIX (P0): Crypto key regeneration destroys old data.
 *
 * OLD BEHAVIOR:
 *   - safeStorage fails to decrypt (keychain reset / OS migration / password change)
 *   - We generated a brand-new key AND overwrote the old file
 *   - ALL previously exported .margyn projects became permanently unrecoverable
 *
 * NEW BEHAVIOR:
 *   - On decrypt failure we PRESERVE the old encrypted key as `.legacy-<ts>`
 *   - We then generate a new key for future use
 *   - The original key stays on disk, so if the user restores their keychain,
 *     their old .margyn projects remain recoverable
 */
// AI subsystem: handlers are cheap to register; the engine, adapters and
// keystore do no work until the first AI call.
let aiServices = null;
try {
  aiServices = require("./ai/ipc").registerAiIpc({
    // Same sender/frame check as every other channel.
    ipcMain: { handle: handleIpc, on: onIpc },
    app,
    BrowserWindow,
    safeStorage,
    net,
    shell,
    dialog,
    clipboard,
    getWindow: () => mainWindow,
  });
} catch (e) {
  console.error("AI subsystem failed to initialise:", e);
}

// External AI browser: isolated persistent session per named account profile.
handleIpc("project-audio:info", async (_event, payload) => {
  return projectAudioStore.info(payload?.projectPath, Number(payload?.page));
});
handleIpc("project-audio:playback-source", async (_event, payload) => {
  const projectPath = payload?.projectPath;
  const page = Number(payload?.page);
  const audio = await projectAudioStore.getPlaybackFile(projectPath, page);
  if (!audio) return null;
  const token = issueProjectAudioPlaybackToken(projectPath, page);
  return {
    exists: true,
    projectId: audio.projectId,
    page: audio.page,
    fileName: audio.fileName,
    extension: audio.extension,
    mime: audio.mime,
    bytes: audio.bytes,
    modifiedAt: audio.modifiedAt,
    url: `margyn-audio://play/${token}`,
  };
});
handleIpc("project-audio:load", async (_event, payload) => {
  const result = await projectAudioStore.load(payload?.projectPath, Number(payload?.page));
  if (!result) return null;
  return { ...result, data: result.data };
});
handleIpc("project-audio:move-project", async (_event, payload) => {
  return projectAudioStore.moveProject(payload?.fromProjectPath, payload?.toProjectPath);
});
handleIpc("project-audio:import-file", async (_event, payload) => {
  const projectPath = payload?.projectPath;
  const page = Number(payload?.page);
  if (typeof projectPath !== "string" || !projectPath.trim()) throw new Error("Open a PDF/project before importing page audio.");
  if ((await projectAudioStore.info(projectPath, page)).exists) throw new Error(`Page ${page} already has an imported audio file. Only one voice track is allowed per page.`);
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: `Import audio for page ${page}`,
    defaultPath: getLastDir(),
    properties: ["openFile"],
    filters: [{ name: "Audio files", extensions: ["mp3", "m4a", "mp4", "aac", "wav", "ogg", "opus", "flac", "webm"] }],
  });
  if (canceled || !filePaths?.length) return { canceled: true };
  const sourcePath = filePaths[0];
  setLastDir(path.dirname(sourcePath));
  const saved = await projectAudioStore.saveFromFile(projectPath, page, sourcePath);
  return { canceled: false, ...saved };
});
handleIpc("project-audio:import-clipboard", async (_event, payload) => {
  const projectPath = payload?.projectPath;
  const page = Number(payload?.page);
  if (typeof projectPath !== "string" || !projectPath.trim()) throw new Error("Open a PDF/project before importing page audio.");
  const paths = await readWindowsFileClipboard();
  if (paths.length !== 1) throw new Error(`Copy exactly one audio file to the clipboard. ${paths.length} files were found.`);
  const saved = await projectAudioStore.saveFromFile(projectPath, page, paths[0]);
  return { ...saved, sourceName: path.basename(paths[0]) };
});
handleIpc("project-audio:replace-file", async (_event, payload) => {
  const projectPath = payload?.projectPath;
  const page = Number(payload?.page);
  if (typeof projectPath !== "string" || !projectPath.trim()) throw new Error("Open a PDF/project before replacing page audio.");
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: `Replace audio for page ${page}`,
    defaultPath: getLastDir(),
    properties: ["openFile"],
    filters: [{ name: "Audio files", extensions: ["mp3", "m4a", "mp4", "aac", "wav", "ogg", "opus", "flac", "webm"] }],
  });
  if (canceled || !filePaths?.length) return { canceled: true };
  const sourcePath = filePaths[0];
  setLastDir(path.dirname(sourcePath));
  const saved = await projectAudioStore.replaceFromFile(projectPath, page, sourcePath);
  return { canceled: false, ...saved };
});
handleIpc("project-audio:replace-clipboard", async (_event, payload) => {
  const projectPath = payload?.projectPath;
  const page = Number(payload?.page);
  if (typeof projectPath !== "string" || !projectPath.trim()) throw new Error("Open a PDF/project before replacing page audio.");
  const paths = await readWindowsFileClipboard();
  if (paths.length !== 1) throw new Error(`Copy exactly one audio file to the clipboard. ${paths.length} files were found.`);
  const saved = await projectAudioStore.replaceFromFile(projectPath, page, paths[0]);
  return { ...saved, sourceName: path.basename(paths[0]) };
});
handleIpc("project-audio:delete", async (_event, payload) => {
  const projectPath = payload?.projectPath;
  const page = Number(payload?.page);
  if (typeof projectPath !== "string" || !projectPath.trim()) throw new Error("Open a PDF/project before deleting page audio.");
  return projectAudioStore.deletePageAudio(projectPath, page);
});

handleIpc("ai-bridge:set-shortcuts", async (_event, payload) => {
  const actions = Object.keys(DEFAULT_AI_BRIDGE_SHORTCUTS);
  const next = {};
  for (const action of actions) {
    const combo = String(payload?.[action] || DEFAULT_AI_BRIDGE_SHORTCUTS[action]).toLowerCase().trim();
    if (!/^(?:(?:ctrl|alt|shift)\+){0,3}[a-z0-9]+$/.test(combo)) {
      throw new Error(`Invalid AI Bridge shortcut for ${action}.`);
    }
    if (Object.values(next).includes(combo)) throw new Error("AI Bridge shortcuts cannot overlap.");
    next[action] = combo;
  }
  aiBridgeShortcuts = next;
  return { ok: true, shortcuts: { ...aiBridgeShortcuts } };
});

let backupBusy = false;
async function runBackupTask(task) {
  if (backupBusy) return { ok: false, error: "A backup operation is already running." };
  backupBusy = true;
  try { return await task(); }
  catch (error) {
    console.error("Backup operation failed:", error);
    return { ok: false, error: error?.message || "The backup operation failed." };
  } finally { backupBusy = false; }
}
handleIpc("backup:export", async (_event, payload) => runBackupTask(async () => {
  const passphrase = String(payload?.passphrase || "");
  const unencrypted = payload?.unencrypted === true;
  if (!unencrypted) backup.assertBackupPassphrase(passphrase);
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: "Export MARGYN backup",
    defaultPath: path.join(getLastDir(), `margyn-backup-${new Date().toISOString().slice(0, 10)}.json`),
    filters: [{ name: "MARGYN backup", extensions: ["json"] }],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };
  // No External AI page may open or be cleared while the profiles are copied.
  return externalAiBrowser.withBackupLock(async () => {
    const cookies = await externalAiBrowser.snapshotForBackup();
    await mainWindow?.webContents.session.flushStorageData();
    const result = await backup.exportBackup({
      filePath, passphrase, unencrypted, localStorage: payload?.localStorage || {}, cookies,
      userDataDir: getUserDataPath(), sessionDataDir: app.getPath("sessionData"), safeStorage,
      getProjectKey: () => projectKeyStore.getKey(), appVersion: app.getVersion(),
    });
    return { ok: true, ...result };
  });
}));
handleIpc("backup:import", async (_event, payload) => runBackupTask(async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: "Restore MARGYN backup", defaultPath: getLastDir(), properties: ["openFile"],
    filters: [{ name: "MARGYN backup", extensions: ["json"] }],
  });
  if (canceled || !filePaths.length) return { ok: false, canceled: true };
  const result = await backup.stageRestore({ filePath: filePaths[0], passphrase: String(payload?.passphrase || ""), userDataDir: getUserDataPath(), safeStorage });
  return { ok: true, ...result };
}));
handleIpc("backup:cancel-restore", async () => { backup.cancelPendingRestore(getUserDataPath()); return true; });
handleIpc("backup:restart", async () => {
  aiServices?.abortAll?.();
  // Restoring a staged backup also uses the verified shutdown path. Do not
  // close Chromium pages and relaunch on a fixed delay before account data is flushed.
  hardQuit({ relaunch: true });
  return true;
});

handleIpc("external-ai:providers", async () => externalAiBrowser.providers());
handleIpc("external-ai:list-accounts", async () => externalAiBrowser.listAccounts());
handleIpc("external-ai:get-active-account", async () => externalAiBrowser.getActiveAccountId());
handleIpc("external-ai:create-account", async (_event, payload) => externalAiBrowser.createAccount(payload || {}));
handleIpc("external-ai:rename-account", async (_event, payload) => externalAiBrowser.renameAccount(payload?.accountId, payload?.name));
handleIpc("external-ai:delete-account", async (_event, accountId) => externalAiBrowser.deleteAccount(accountId));
handleIpc("external-ai:set-active-account", async (_event, accountId) => externalAiBrowser.setActiveAccount(accountId));
handleIpc("external-ai:save-account-tabs", async (_event, payload) => externalAiBrowser.saveAccountTabs(payload?.accountId, payload || {}));
handleIpc("external-ai:clear-account-storage", async (_event, accountId) => externalAiBrowser.clearAccountStorage(accountId));
handleIpc("external-ai:account-storage-status", async (_event, accountId) => externalAiBrowser.accountStorageStatus(accountId));
handleIpc("external-ai:clear-all-storage", async () => externalAiBrowser.clearAllAccountStorage());
handleIpc("external-ai:open-tab", async (_event, payload) => externalAiBrowser.openTab(payload || {}));
handleIpc("external-ai:get-tab-url", async (_event, tabId) => externalAiBrowser.getTabUrl(String(tabId || "")));
handleIpc("external-ai:set-layout", async (_event, payload) => externalAiBrowser.setLayout(payload || {}));
handleIpc("external-ai:set-app-surface-ready", async (_event, ready) => externalAiBrowser.setAppSurfaceReady(!!ready));
handleIpc("external-ai:dismiss-context-menu", async (_event, tabId) => externalAiBrowser.dismissContextMenu(String(tabId || "")));
handleIpc("external-ai:context-action", async (_event, payload) => externalAiBrowser.contextAction(payload || {}));
handleIpc("external-ai:close-tab", async (_event, tabId) => externalAiBrowser.closeTab(String(tabId || "")));
handleIpc("external-ai:close-all-tabs", async (_event, accountId) => externalAiBrowser.closeAccountTabs(accountId));

handleIpc("crypto-get-key", async () => {
  try {
    return projectKeyStore.getKey();
  } catch (error) {
    console.error("crypto-get-key failed; refusing to create a temporary project key:", error);
    throw error;
  }
});

onIpc("set-recording-shortcut", (event, isRecording) => {
  isRecordingShortcut = isRecording;
});

/**
 * ✅ FIX: drain the full queue instead of a single pendingFilePath.
 */
onIpc("renderer-ready", () => {
  isRendererReady = true;
  flushPendingFiles();
});

onIpc("window-minimize", () => {
  if (mainWindow) mainWindow.minimize();
});
onIpc("window-maximize", () => {
  if (mainWindow) {
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  }
});
onIpc("window-close", () => {
  requestClose();
});
handleIpc("window-is-maximized", () =>
  mainWindow ? mainWindow.isMaximized() : false,
);

// Renderer received the close request (it may now show a save modal and take
// as long as the user needs). Disarm the "renderer is dead" watchdog.
onIpc("app-close-ack", () => {
  if (closeAckTimer) {
    clearTimeout(closeAckTimer);
    closeAckTimer = null;
  }
});

// User pressed Cancel in the save modal: the close request is finished, a new
// click on X must start a fresh one.
onIpc("app-close-cancel", () => {
  closeRequestPending = false;
  if (closeAckTimer) {
    clearTimeout(closeAckTimer);
    closeAckTimer = null;
  }
});

onIpc("app-force-close", () => {
  hardQuit();
});

handleIpc("db-load", async () => {
  const bytes = coreDbStore.load();
  return bytes ? new Uint8Array(bytes) : null;
});
handleIpc("db-load-backup", async () => {
  const bytes = coreDbStore.loadBackup();
  return bytes ? new Uint8Array(bytes) : null;
});
handleIpc("db-quarantine", async () => coreDbStore.quarantineCurrent());
handleIpc("db-save", async (event, dataBuffer) => {
  if (!dataBuffer) return false;
  try {
    coreDbStore.save(dataBuffer);
    return true;
  } catch (e) {
    console.error("db-save failed:", e);
    return false;
  }
});
function getFileDiagnostics(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return { exists: stat.isFile(), bytes: stat.isFile() ? stat.size : 0, modifiedAt: stat.mtime.toISOString() };
  } catch (error) {
    if (error && error.code === "ENOENT") return { exists: false, bytes: 0, modifiedAt: null };
    return { exists: false, bytes: 0, modifiedAt: null, error: String(error && error.message || "stat failed") };
  }
}

handleIpc("app:get-storage-info", async () => {
  const paths = dataLifecycle.getPaths({
    appData: app.getPath("appData"),
    cache: app.getPath("cache"),
    sessionData: app.getPath("sessionData"),
    development: isDev,
    isPackaged: !!app.isPackaged,
    runtimeMode: isDev ? "development-server" : app.isPackaged ? "packaged-static" : "unpackaged-static",
    appName: app.getName(),
    appVersion: app.getVersion(),
    coreDatabaseStats: getFileDiagnostics(path.join(getUserDataPath(), "margyn.db")),
    aiDatabaseStats: getFileDiagnostics(path.join(getUserDataPath(), "margyn_ai.db")),
    wasmStats: getFileDiagnostics(path.join(__dirname, "..", "out", "sql-wasm.wasm")),
  });
  return paths;
});
handleIpc("app:reset-managed-data", async () => {
  const warnings = [];
  try {
    if (aiServices) {
      try { aiServices.abortAll(); } catch (error) { warnings.push("Could not cancel every AI request."); }
      try { aiServices.keystore.resetMemory?.(); } catch (error) { warnings.push("Could not clear the in-memory API-key cache."); }
      try { aiServices.guard.reset?.(); } catch (error) { warnings.push("Could not reset the in-memory AI billing policy."); }
      try { aiServices.engine.resetModelHealth?.(); } catch (error) { warnings.push("Could not reset in-memory model health."); }
    }

    if (warnings.length) {
      throw new Error(`MARGYN could not clear every in-memory AI service state: ${warnings.join(" ")}`);
    }
    // The user explicitly chose Reset Data: close external AI tabs and erase
    // every isolated web-account profile (cookies, local storage and caches).
    try { await externalAiBrowser.resetAllAccounts(); }
    catch (error) { throw new Error("External AI account data could not be cleared completely. Other MARGYN databases were preserved; restart and retry Reset Data."); }

    const activeSession = mainWindow && !mainWindow.isDestroyed()
      ? mainWindow.webContents.session
      : null;
    // Clear Chromium-managed renderer persistence before deleting the durable
    // databases. If this step fails, the user's SQLite files remain untouched.
    if (activeSession) {
      try {
        await activeSession.clearStorageData();
        await activeSession.clearCache();
      } catch (error) {
        throw new Error("MARGYN's Chromium site data and cache could not be completely cleared. The database files were preserved; restart the app and retry Reset Data.");
      }
    }
    const result = dataLifecycle.reset();
    if (result.cleanupWarnings && result.cleanupWarnings.length) {
      throw new Error("Some MARGYN data files are still locked by Windows and could not be fully removed. Close any file preview or antivirus lock, then run Reset Data again. The interrupted reset will be retried on next launch.");
    }
    return { ok: true, data: { ...result, warnings: [] } };
  } catch (error) {
    console.error("Managed data reset failed:", error);
    return { ok: false, error: error && error.message ? error.message : "Could not reset MARGYN data." };
  }
});
handleIpc("db-load-wasm", async () => {
  const paths = [
    path.join(__dirname, "..", "public", "sql-wasm.wasm"),
    path.join(__dirname, "..", "out", "sql-wasm.wasm"),
  ];
  for (const p of paths)
    if (fs.existsSync(p)) return new Uint8Array(fs.readFileSync(p));
  throw new Error("Could not find sql-wasm.wasm");
});
handleIpc("pdf-load-active", async () => {
  try {
    const result = pdfFileStore.read(getPdfPath());
    return result ? new Uint8Array(result.data) : null;
  } catch (error) {
    console.error("Could not load active PDF cache:", error);
    return null;
  }
});
handleIpc("pdf-save-active", async (event, dataBuffer) => {
  if (!dataBuffer) return false;
  try {
    pdfFileStore.write(getPdfPath(), dataBuffer);
    return true;
  } catch (e) {
    console.error("Could not save active PDF cache:", e);
    return false;
  }
});
handleIpc("pdf-clear-active", async () => {
  const pdfPath = getPdfPath();
  if (fs.existsSync(pdfPath)) fs.unlinkSync(pdfPath);
  return true;
});
handleIpc("pdf:get-active-stats", async () => {
  try {
    const stat = await fs.promises.stat(getPdfPath());
    return { exists: stat.isFile(), bytes: stat.isFile() ? stat.size : 0 };
  } catch (error) {
    if (error && error.code === "ENOENT") return { exists: false, bytes: 0 };
    throw error;
  }
});

const saveBufferToLibrary = (dataBuffer, originalName) => {
  const hash = crypto.createHash("md5").update(dataBuffer).digest("hex");
  const safeName = originalName.replace(/[^a-zA-Z0-9.\-_]/g, "_");
  const libraryFilePath = path.join(getLibraryPath(), `${hash}-${safeName}`);

  if (!fs.existsSync(libraryFilePath)) {
    fs.writeFileSync(libraryFilePath, dataBuffer);
  }
  return libraryFilePath;
};

handleIpc("library-save-file", async (event, { data, name }) => {
  try {
    const dataBuffer = Buffer.from(data);
    return saveBufferToLibrary(dataBuffer, name);
  } catch (error) {
    console.error("Failed to save library file:", error);
    return null;
  }
});

handleIpc("dialog:openPdf", async () => {
  try {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "PDF Documents", extensions: ["pdf"] }],
      defaultPath: getLastDir(),
    });
    if (canceled || filePaths.length === 0) return null;

    setLastDir(path.dirname(filePaths[0]));

    const results = [];
    for (const originalPath of filePaths) {
      const pdf = pdfFileStore.read(originalPath);
      if (!pdf) continue;
      const dataBuffer = pdf.data;
      const originalName = pdf.name;
      const libraryFilePath = saveBufferToLibrary(dataBuffer, originalName);
      results.push({
        data: new Uint8Array(dataBuffer),
        name: originalName,
        libraryPath: libraryFilePath,
      });
    }
    return results.length ? results : null;
  } catch (error) {
    console.error("Could not open selected PDFs:", error);
    return null;
  }
});

handleIpc("pdf:read-path", async (event, filePath) => {
  try {
    const pdf = pdfFileStore.read(filePath);
    if (!pdf) return null;
    const libraryFilePath = saveBufferToLibrary(pdf.data, pdf.name);
    return {
      data: new Uint8Array(pdf.data),
      name: pdf.name,
      libraryPath: libraryFilePath,
    };
  } catch (error) {
    console.error("Could not read PDF path:", error);
    return null;
  }
});

handleIpc("library-load-file", async (event, filePath) => {
  try {
    if (typeof filePath !== "string") return null;
    const root = path.resolve(getLibraryPath());
    const target = path.resolve(filePath);
    const relative = path.relative(root, target);
    if (!relative || relative === "." || path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) return null;
    const stat = fs.lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 512 * 1024 * 1024) return null;
    return new Uint8Array(fs.readFileSync(target));
  } catch (error) {
    return null;
  }
});
handleIpc("library-delete-file", async (event, filePath) => managedLibrary.deleteFile(filePath));
handleIpc("library-get-stats", async () => managedLibrary.stats());
handleIpc("library-clear-all", async () => managedLibrary.clear());

handleIpc("dialog:selectDirectory", async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    properties: ["openDirectory", "createDirectory"],
    defaultPath: getLastDir(),
  });
  if (canceled || filePaths.length === 0) return null;
  setLastDir(filePaths[0]);
  return filePaths[0];
});

handleIpc("project:export", async (event, { data, defaultDir }) => {
  try {
    let defaultName = "Untitled Project.margyn";
    if (data && data.fileName) {
      defaultName = data.fileName.replace(/\.[^/.]+$/, "") + ".margyn";
    }

    const defaultPath = defaultDir
      ? path.join(defaultDir, defaultName)
      : path.join(getLastDir(), defaultName);

    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: "Export Margyn Project",
      defaultPath: defaultPath,
      filters: [{ name: "Margyn Project", extensions: ["margyn"] }],
    });
    if (canceled || !filePath) return null;

    setLastDir(path.dirname(filePath));
    return projectFileStore.write(filePath, data);
  } catch (error) {
    console.error("Failed to export project:", error);
    return null;
  }
});

handleIpc(
  "project:save",
  async (event, { data, filePath, defaultDir }) => {
    try {
      let targetPath = filePath;
      if (!targetPath) {
        let defaultName = "Untitled Project.margyn";
        if (data && data.fileName) {
          defaultName = data.fileName.replace(/\.[^/.]+$/, "") + ".margyn";
        }

        const defaultPath = defaultDir
          ? path.join(defaultDir, defaultName)
          : path.join(getLastDir(), defaultName);

        const { canceled, filePath: savePath } = await dialog.showSaveDialog(
          mainWindow,
          {
            title: "Save Margyn Project",
            defaultPath: defaultPath,
            filters: [{ name: "Margyn Project", extensions: ["margyn"] }],
          },
        );
        if (canceled || !savePath) return null;
        targetPath = savePath;
      }
      setLastDir(path.dirname(targetPath));
      return projectFileStore.write(targetPath, data);
    } catch (error) {
      return null;
    }
  },
);

handleIpc("project:import", async (event, { defaultDir }) => {
  try {
    const defaultPath = defaultDir ? defaultDir : getLastDir();

    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: "Import Margyn Project",
      defaultPath: defaultPath,
      properties: ["openFile"],
      filters: [{ name: "Margyn Project", extensions: ["margyn"] }],
    });
    if (canceled || filePaths.length === 0) return null;

    setLastDir(path.dirname(filePaths[0]));

    return projectFileStore.read(filePaths[0]);
  } catch (error) {
    return null;
  }
});

handleIpc("project:read-from-path", async (event, filePath) => {
  try {
    return projectFileStore.read(filePath);
  } catch (error) {
    console.error("Failed to read project file:", error);
    return null;
  }
});

handleIpc("dialog:savePdf", async (event, { data, defaultName }) => {
  try {
    const defaultPath = path.join(getLastDir(), defaultName);
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: "Export as PDF",
      defaultPath: defaultPath,
      filters: [{ name: "PDF Document", extensions: ["pdf"] }],
    });
    if (canceled || !filePath) return null;

    setLastDir(path.dirname(filePath));
    return pdfFileStore.write(filePath, data);
  } catch (error) {
    console.error("Failed to save PDF:", error);
    return null;
  }
});

/**
 * Quit immediately and reliably, no matter what state the renderer is in.
 * 1. forceQuit disables the close/before-quit interception.
 * 2. the window is destroyed (no `close` event, no renderer cooperation).
 * 3. app.quit() for the normal path.
 * 4. app.exit(0) as a last-resort guarantee if anything keeps the process alive
 *    (pending IPC, GPU/utility process teardown, stuck async work...).
 */
function hardQuit({ relaunch = false } = {}) {
  if (hardQuitInProgress) return;
  hardQuitInProgress = true;
  forceQuit = true;
  closeRequestPending = false;
  if (closeAckTimer) {
    clearTimeout(closeAckTimer);
    closeAckTimer = null;
  }

  try {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
  } catch {}

  let finished = false;
  let flushTimeout = null;
  const finishQuit = () => {
    if (finished) return;
    finished = true;
    if (flushTimeout) clearTimeout(flushTimeout);
    try {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
    } catch (error) {
      console.error("hardQuit: destroy failed:", error);
    }
    if (relaunch) {
      try { app.relaunch(); } catch (error) {
        console.error("hardQuit: app.relaunch failed:", error);
      }
    }
    try { app.quit(); } catch (error) {
      console.error("hardQuit: app.quit failed:", error);
    }
    // Last-resort process teardown is reached only after verified storage
    // flushes. It is not a storage timeout and cannot mask a failed flush.
    const finalExitFallback = setTimeout(() => app.exit(0), 5000);
    finalExitFallback.unref?.();
  };

  const handleFlushFailure = async (error) => {
    if (finished) return;
    if (flushTimeout) clearTimeout(flushTimeout);
    const message = error?.message || String(error);
    console.error("MARGYN shutdown could not verify all browser storage writes:", error);

    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        const choice = await dialog.showMessageBox(mainWindow, {
          type: "warning",
          title: "External AI data could not be verified",
          message: "MARGYN could not confirm that all External AI account data was saved.",
          detail: `${message}\n\nKeep MARGYN open to avoid an unverified shutdown, or choose Quit anyway to close the application.`,
          buttons: ["Keep MARGYN open", "Quit anyway"],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        });
        if (choice.response === 0) {
          forceQuit = false;
          hardQuitInProgress = false;
          closeRequestPending = false;
          try { mainWindow.show(); mainWindow.focus(); } catch {}
          return;
        }
      } catch (dialogError) {
        console.error("Could not show the shutdown warning:", dialogError);
      }
    } else {
      try { dialog.showErrorBox("External AI data could not be verified", message); } catch {}
    }
    finishQuit();
  };

  const flushWork = (async () => {
    // Close page renderers, wait until Electron reports them destroyed, and
    // wait for their Service Workers to become idle before flushing storage.
    await externalAiBrowser.closeAllTabsAndWait({ timeoutMs: 5000, serviceWorkerTimeoutMs: 5000 });
    await externalAiBrowser.flushAllSessions();

    const appSession = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.session : null;
    if (appSession) {
      if (typeof appSession.flushStorageData !== "function") throw new Error("The main application storage flush is unavailable.");
      await Promise.resolve(appSession.flushStorageData());
      if (typeof appSession.cookies?.flushStore === "function") await appSession.cookies.flushStore();
    }
  })();

  const timeout = new Promise((resolve, reject) => {
    flushTimeout = setTimeout(() => reject(new Error(`Session storage flush did not finish within ${SESSION_SHUTDOWN_FLUSH_TIMEOUT_MS / 1000} seconds.`)), SESSION_SHUTDOWN_FLUSH_TIMEOUT_MS);
  });
  Promise.race([flushWork, timeout]).then(finishQuit).catch(handleFlushFailure);
}

/**
 * Ask the renderer to run its "save unsaved work?" flow, but never trust it
 * blindly: if it is not ready, is gone, or does not acknowledge within
 * CLOSE_ACK_TIMEOUT_MS, quit by force.
 */
function requestClose() {
  if (forceQuit) return;

  const wc = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
  if (!wc || wc.isDestroyed() || wc.isCrashed() || !isRendererReady) {
    hardQuit();
    return;
  }

  // A request is already in flight (modal open etc.) – just bring the window up.
  if (closeRequestPending) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    return;
  }

  closeRequestPending = true;
  try {
    wc.send("app-close-request");
  } catch (e) {
    hardQuit();
    return;
  }

  if (closeAckTimer) clearTimeout(closeAckTimer);
  closeAckTimer = setTimeout(() => {
    closeAckTimer = null;
    console.error("Renderer did not acknowledge close request – forcing quit.");
    hardQuit();
  }, CLOSE_ACK_TIMEOUT_MS);
}

/** The app only needs fullscreen and writing to the clipboard; deny the rest. */
const ALLOWED_PERMISSIONS = new Set(["fullscreen", "clipboard-sanitized-write"]);
function restrictPermissions(ses) {
  const allowed = (permission, url) => ALLOWED_PERMISSIONS.has(permission) && isTrustedAppUrl(url);
  ses.setPermissionRequestHandler((wc, permission, callback, details) =>
    callback(allowed(permission, details?.requestingUrl || wc?.getURL() || "")));
  ses.setPermissionCheckHandler((wc, permission, origin) =>
    allowed(permission, wc?.getURL() || origin || ""));
}

function createWindow() {
  // Size the startup window against the actual usable display area. Fixed
  // 1440x900 minimums forced smaller laptops / scaled displays into an
  // oversized restored window, even though the app is intended to start
  // maximized on every display size.
  const workArea = screen.getPrimaryDisplay()?.workAreaSize || { width: 1600, height: 1000 };
  const startupWindowSize = getMainWindowSize(workArea);

  mainWindow = new BrowserWindow({
    ...startupWindowSize,
    titleBarStyle: "hidden",
    backgroundColor: "#1e1c24",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      devTools: false,
      spellcheck: false,
      backgroundThrottling: true,
      v8CacheOptions: "code",
      enableWebSQL: false,
    },
    show: false,
  });

  restrictPermissions(mainWindow.webContents.session);

  const allowMainNavigation = (targetUrl) => isTrustedAppUrl(targetUrl);
  mainWindow.webContents.on("will-navigate", (event, targetUrl) => {
    if (!allowMainNavigation(targetUrl)) event.preventDefault();
  });
  mainWindow.webContents.on("will-redirect", (event, targetUrl) => {
    if (!allowMainNavigation(targetUrl)) event.preventDefault();
  });
  mainWindow.webContents.on("will-attach-webview", (event) => event.preventDefault());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url).catch((error) => console.error("Could not open external link:", error));
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("before-input-event", (event, input) => {
    // F11 toggles the native application window fullscreen mode. Laptop Fn+F11
    // is reported by the OS as the same F11 key event when the Fn layer is active.
    if (input.type === "keyDown" && (input.key === "F11" || input.code === "F11")) {
      event.preventDefault();
      if (!input.isAutoRepeat && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setFullScreen(!mainWindow.isFullScreen());
      }
      return;
    }

    // AI Bridge actions are handled at Electron's earliest keyboard layer as
    // well as in the DOM. This prevents Chromium defaults (notably Ctrl+U)
    // from stealing the keystroke and keeps the same shortcut working while a
    // native child view or non-editable app surface owns focus.
    if (input.type === "keyDown" && !isRecordingShortcut) {
      const bridgeCombo = shortcutComboFromInput(input);
      if (bridgeCombo && Object.values(aiBridgeShortcuts).includes(bridgeCombo)) {
        event.preventDefault();
        if (!input.isAutoRepeat && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("shortcut-triggered", bridgeCombo);
        }
        return;
      }
    }

    if (
      input.type === "keyDown" &&
      (input.control || input.meta) &&
      input.key.toLowerCase() === "w"
    ) {
      if (!isRecordingShortcut) {
        event.preventDefault();
        mainWindow.webContents.send("shortcut-triggered", "ctrl+w");
      }
      return;
    }

    if (
      input.key === "F12" ||
      (input.control &&
        input.shift &&
        ["i", "c", "j"].includes(input.key.toLowerCase()))
    ) {
      event.preventDefault();
      return;
    }

    // Forward every key press to the renderer as a FALLBACK path. Pen drivers
    // (Vinsa / Huion / XP-Pen ...) inject keystrokes that, while the pen is in
    // contact with the tablet, sometimes never reach the page's DOM
    // `keydown` listeners. Here we see them regardless; the renderer
    // de-duplicates against its own DOM events.
    if (input.type === "keyDown") {
      try {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("raw-key", {
            key: input.key,
            code: input.code,
            ctrlKey: !!input.control,
            altKey: !!input.alt,
            shiftKey: !!input.shift,
            metaKey: !!input.meta,
            repeat: !!input.isAutoRepeat,
          });
        }
      } catch {}
    }
  });

  mainWindow.webContents.on("context-menu", (e) => e.preventDefault());

  mainWindow.on("close", (e) => {
    if (!forceQuit) {
      e.preventDefault();
      requestClose();
    }
  });

  // A dead/hung renderer can never answer a close request: don't wait for it.
  mainWindow.webContents.on("render-process-gone", () => {
    hardQuit();
  });
  mainWindow.on("unresponsive", () => {
    if (closeRequestPending) hardQuit();
  });

  if (isDev) mainWindow.loadURL(devUrl);
  else mainWindow.loadURL("app://bundle/index.html");

  mainWindow.once("ready-to-show", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    // Maximize only after Chromium has finished its first paint. This avoids
    // a startup race where a hidden, not-yet-ready native window can be shown
    // in its restored 1600x1000 bounds instead of the maximized work area.
    if (!mainWindow.isMaximized()) mainWindow.maximize();
    mainWindow.show();
  });

  mainWindow.on("closed", () => {
    try { externalAiBrowser.closeAllTabs({ flush: false }); } catch {}
    mainWindow = null;
    closeRequestPending = false;
    // ✅ FIX: reset ready flag so the NEXT window's renderer-ready is
    // honored. Also keep pendingFiles intact — they'll be flushed when
    // the new window becomes ready.
    isRendererReady = false;
  });
}

/**
 * ✅ FIX (P0): Path traversal in custom protocol.
 *
 * OLD BEHAVIOR:
 *   `path.join(__dirname, "..", "out", pathname)` — a crafted URL like
 *   `app://bundle/../../../../etc/passwd` escapes the `out/` directory.
 *
 * NEW BEHAVIOR:
 *   Resolve the target, then verify it stays strictly inside `out/`.
 *   Anything else returns 403.
 */
function registerCustomProtocol() {
  const outDir = path.resolve(__dirname, "..", "out");

  protocol.handle("app", (request) => {
    try {
      const parsedUrl = new URL(request.url);
      const pathname = decodeURIComponent(parsedUrl.pathname);

      // Resolve against out/ (leading "." + path keeps the join local)
      const requested = path.resolve(outDir, "." + pathname);

      // Strict containment check — no escape allowed.
      if (requested !== outDir && !requested.startsWith(outDir + path.sep)) {
        console.error("Blocked path traversal attempt:", requested);
        return new Response("Forbidden", { status: 403 });
      }

      let filePath = requested;

      if (!path.extname(filePath) && !filePath.endsWith("index.html")) {
        const indexCheck = path.join(filePath, "index.html");
        if (fs.existsSync(indexCheck)) filePath = indexCheck;
      }

      if (!fs.existsSync(filePath)) {
        console.error("File not found in app:// protocol:", filePath);
        return new Response("Not Found", { status: 404 });
      }

      return net.fetch(pathToFileURL(filePath).toString());
    } catch (error) {
      console.error("Protocol handler error:", error);
      return new Response("Internal Server Error", { status: 500 });
    }
  });
}

function registerProjectAudioProtocol() {
  const handler = createProjectAudioProtocolHandler({
    store: projectAudioStore,
    resolveToken: resolveProjectAudioPlaybackToken,
  });
  protocol.handle("margyn-audio", handler);
}

// ✅ FIX: handle MULTIPLE files in startup argv, not just the first
const args = process.argv.slice(1);
for (const arg of args) {
  if (
    arg &&
    typeof arg === "string" &&
    [".margyn", ".pdf"].includes(path.extname(arg).toLowerCase()) &&
    fs.existsSync(arg)
  ) {
    enqueueFile(arg);
  }
}

app.whenReady().then(() => {
  try {
    dataLifecycle.ensureDirectories();
  } catch (error) {
    console.error("Could not prepare MARGYN user-data folders:", error);
    dialog.showErrorBox("MARGYN storage unavailable", "MARGYN could not prepare its user-data folders. No database or project data will be opened until storage access is restored. Check folder permissions and available disk space, then restart the app.");
    app.quit();
    return;
  }
  Menu.setApplicationMenu(null);
  registerCustomProtocol();
  registerProjectAudioProtocol();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("before-quit", (e) => {
  if (!forceQuit && mainWindow && !mainWindow.isDestroyed()) {
    e.preventDefault();
    requestClose();
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") hardQuit();
});
