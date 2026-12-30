const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  // Window Controls
  minimize: () => ipcRenderer.send("window-minimize"),
  maximize: () => ipcRenderer.send("window-maximize"),
  close: () => ipcRenderer.send("window-close"),
  isMaximized: () => ipcRenderer.invoke("window-is-maximized"),
  platform: process.platform,

  // Database (WASM SQLite)
  loadDb: () => ipcRenderer.invoke("db-load"),
  loadDbBackup: () => ipcRenderer.invoke("db-load-backup"),
  quarantineDb: () => ipcRenderer.invoke("db-quarantine"),
  saveDb: (data) => ipcRenderer.invoke("db-save", data),
  loadWasm: () => ipcRenderer.invoke("db-load-wasm"),
  getStorageInfo: () => ipcRenderer.invoke("app:get-storage-info"),
  resetManagedData: () => ipcRenderer.invoke("app:reset-managed-data"),

  // Full backup / restore
  exportBackup: (payload) => ipcRenderer.invoke("backup:export", payload),
  importBackup: (payload) => ipcRenderer.invoke("backup:import", payload),
  cancelRestore: () => ipcRenderer.invoke("backup:cancel-restore"),
  restartForRestore: () => ipcRenderer.invoke("backup:restart"),

  // Crypto / Security
  getCryptoKey: () => ipcRenderer.invoke("crypto-get-key"),

  // Active PDF Management
  loadActivePdf: () => ipcRenderer.invoke("pdf-load-active"),
  saveActivePdf: (data) => ipcRenderer.invoke("pdf-save-active", data),
  clearActivePdf: () => ipcRenderer.invoke("pdf-clear-active"),
  getActivePdfStats: () => ipcRenderer.invoke("pdf:get-active-stats"),
  openPdf: () => ipcRenderer.invoke("dialog:openPdf"),
  readPdfPath: (path) => ipcRenderer.invoke("pdf:read-path", path),
  getPathForFile: (file) => webUtils.getPathForFile(file),

  // Library Management
  loadLibraryFile: (path) => ipcRenderer.invoke("library-load-file", path),
  deleteLibraryFile: (path) => ipcRenderer.invoke("library-delete-file", path),
  getLibraryStats: () => ipcRenderer.invoke("library-get-stats"),
  clearLibraryFolder: () => ipcRenderer.invoke("library-clear-all"),
  saveLibraryFile: (data, name) =>
    ipcRenderer.invoke("library-save-file", { data, name }),

  // Directory & Project Management
  selectDirectory: () => ipcRenderer.invoke("dialog:selectDirectory"),
  exportProject: (data, defaultDir) =>
    ipcRenderer.invoke("project:export", { data, defaultDir }),
  saveProject: (data, filePath, defaultDir) =>
    ipcRenderer.invoke("project:save", { data, filePath, defaultDir }),
  importProject: (defaultDir) =>
    ipcRenderer.invoke("project:import", { defaultDir }),
  readProjectFromPath: (filePath) =>
    ipcRenderer.invoke("project:read-from-path", filePath),

  // ✅ New: PDF Export (Flattened with drawings)
  savePdf: (data, defaultName) =>
    ipcRenderer.invoke("dialog:savePdf", { data, defaultName }),

  // App Lifecycle & Events
  onAppCloseRequest: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("app-close-request", listener);
    return () => ipcRenderer.removeListener("app-close-request", listener);
  },
  forceCloseApp: () => ipcRenderer.send("app-force-close"),
  // Renderer -> Main: "I got the close request" (disarms the watchdog) and
  // "user cancelled the close" (lets the next X click start a new request).
  ackCloseRequest: () => ipcRenderer.send("app-close-ack"),
  cancelCloseRequest: () => ipcRenderer.send("app-close-cancel"),

  // ✅ اطلاع‌دادن به Main که React و همه شنونده‌ها ثبت شدند
  notifyRendererReady: () => ipcRenderer.send("renderer-ready"),

  // File Open Events (from OS double click)
  onOpenPdfFile: (callback) => {
    const listener = (event, filePath) => callback(filePath);
    ipcRenderer.on("open-pdf-file", listener);
    return () => ipcRenderer.removeListener("open-pdf-file", listener);
  },
  onOpenMargynFile: (callback) => {
    const listener = (event, filePath) => callback(filePath);
    ipcRenderer.on("open-margyn-file", listener);
    return () => ipcRenderer.removeListener("open-margyn-file", listener);
  },

  // AI subsystem (keys live in the main process only; see electron/ai/)
  // Explicit bridges for the encrypted key vault and provider availability.
  aiCloudStorageCapabilities: (providerId) => ipcRenderer.invoke("ai:cloud-storage-capabilities", { providerId }),
  aiCloudStorageScan: (providerId, model) => ipcRenderer.invoke("ai:cloud-storage-scan", { providerId, model }),
  aiCloudStorageDelete: (providerId, model, category, confirmation, expectedItems) =>
    ipcRenderer.invoke("ai:cloud-storage-delete", { providerId, model, category, confirmation, expectedItems }),
  aiPersonalKeyMagazineList: () => ipcRenderer.invoke("ai:personal-key-magazine-list"),
  aiPersonalKeyMagazineSave: (entries) => ipcRenderer.invoke("ai:personal-key-magazine-save", { entries }),
  aiKeyVaultList: () => ipcRenderer.invoke("ai:key-vault-list"),
  aiKeyVaultAdd: (payload) => ipcRenderer.invoke("ai:key-vault-add", payload),
  aiKeyVaultRemove: (keyId, confirmation) => ipcRenderer.invoke("ai:key-vault-remove", { keyId, confirmation }),
  aiKeyVaultAssigned: (providerId, model) => ipcRenderer.invoke("ai:key-vault-assigned", { providerId, model }),
  aiKeyVaultAssign: (providerId, model, keyIds) => ipcRenderer.invoke("ai:key-vault-assign", { providerId, model, keyIds }),
  aiSetProviderEnabled: (providerId, enabled) => ipcRenderer.invoke("ai:provider-enabled", { providerId, enabled }),
  aiProviders: () => ipcRenderer.invoke("ai:providers"),
  aiSetCredentials: (providerId, apiKey, baseUrl) =>
    ipcRenderer.invoke("ai:set-credentials", { providerId, apiKey, baseUrl }),
  aiRemoveCredentials: (providerId) =>
    ipcRenderer.invoke("ai:remove-credentials", { providerId }),
  aiListModels: (providerId, refresh) => ipcRenderer.invoke("ai:list-models", { providerId, refresh }),
  aiProbeModels: (providerId, models) => ipcRenderer.invoke("ai:probe-models", { providerId, models }),
  aiModelHealth: (providerId) => ipcRenderer.invoke("ai:model-health", { providerId }),
  aiTest: (providerId) => ipcRenderer.invoke("ai:test", { providerId }),
  aiSmokeTest: (providerId, model) => ipcRenderer.invoke("ai:smoke-test", { providerId, model }),
  aiGenerate: (requestId, providerId, model, request) =>
    ipcRenderer.invoke("ai:generate", { requestId, providerId, model, request }),
  aiCancel: (requestId) => ipcRenderer.send("ai:cancel", requestId),
  aiDiagnose: (providerId) => ipcRenderer.invoke("ai:diagnose", { providerId }),
  aiUsage: () => ipcRenderer.invoke("ai:usage"),
  aiPolicy: () => ipcRenderer.invoke("ai:policy"),
  aiSetMode: (mode, confirmPaid) => ipcRenderer.invoke("ai:policy-mode", { mode, confirmPaid }),
  aiAttest: (providerId, model, on) => ipcRenderer.invoke("ai:policy-attest", { providerId, model, on }),
  aiSetDailyPages: (pages) => ipcRenderer.invoke("ai:policy-daily", { pages }),
  aiCatalog: (providerId) => ipcRenderer.invoke("ai:catalog", { providerId }),
  aiAccess: (providerId, model) => ipcRenderer.invoke("ai:access", { providerId, model }),
  aiOpenExternal: (url) => ipcRenderer.invoke("ai:open-external", { url }),
  aiWebSearchStatus: () => ipcRenderer.invoke("ai:web-search-status"),
  aiSetWebSearchKey: (apiKey) => ipcRenderer.invoke("ai:web-search-key-set", { apiKey }),
  aiRemoveWebSearchKey: () => ipcRenderer.invoke("ai:web-search-key-remove"),
  aiWebSearch: (query, requestId) => ipcRenderer.invoke("ai:web-search", { query, requestId }),
  aiExtractZipText: (fileName, data) => ipcRenderer.invoke("ai:extract-zip-text", { fileName, data }),
  aiBridgePrewarmClipboard: () => ipcRenderer.invoke("ai:bridge-clipboard-prewarm"),
  aiBridgeSavePackage: (files, kind) => ipcRenderer.invoke("ai:bridge-save-package", { files, kind }),
  aiBridgeSavePlayerAudioPackage: (files) => ipcRenderer.invoke("ai:bridge-save-player-audio-package", { files }),
  aiBridgeReadClipboard: () => ipcRenderer.invoke("ai:bridge-read-clipboard"),
  projectAudioInfo: (payload) => ipcRenderer.invoke("project-audio:info", payload),
  projectAudioPlaybackSource: (payload) => ipcRenderer.invoke("project-audio:playback-source", payload),
  projectAudioLoad: (payload) => ipcRenderer.invoke("project-audio:load", payload),
  projectAudioMove: (payload) => ipcRenderer.invoke("project-audio:move-project", payload),
  projectAudioImportFile: (payload) => ipcRenderer.invoke("project-audio:import-file", payload),
  projectAudioImportClipboard: (payload) => ipcRenderer.invoke("project-audio:import-clipboard", payload),
  projectAudioReplaceFile: (payload) => ipcRenderer.invoke("project-audio:replace-file", payload),
  projectAudioReplaceClipboard: (payload) => ipcRenderer.invoke("project-audio:replace-clipboard", payload),
  projectAudioDelete: (payload) => ipcRenderer.invoke("project-audio:delete", payload),
  aiOpenSource: (url) => ipcRenderer.invoke("ai:open-source", { url }),
  // User-configurable AI Bridge shortcuts are mirrored to the main process
  // so they also work while an embedded WebContentsView owns keyboard focus.
  setAiBridgeShortcuts: (shortcuts) => ipcRenderer.invoke("ai-bridge:set-shortcuts", shortcuts),

  // External AI browser workspace. One immutable account ID maps to one
  // persistent Chromium partition shared by every AI website tab in that account.
  externalAiProviders: () => ipcRenderer.invoke("external-ai:providers"),
  externalAiListAccounts: () => ipcRenderer.invoke("external-ai:list-accounts"),
  externalAiGetActiveAccount: () => ipcRenderer.invoke("external-ai:get-active-account"),
  externalAiCreateAccount: (payload) => ipcRenderer.invoke("external-ai:create-account", payload),
  externalAiRenameAccount: (payload) => ipcRenderer.invoke("external-ai:rename-account", payload),
  externalAiDeleteAccount: (accountId) => ipcRenderer.invoke("external-ai:delete-account", accountId),
  externalAiSetActiveAccount: (accountId) => ipcRenderer.invoke("external-ai:set-active-account", accountId),
  externalAiSaveAccountTabs: (payload) => ipcRenderer.invoke("external-ai:save-account-tabs", payload),
  externalAiClearAccountStorage: (accountId) => ipcRenderer.invoke("external-ai:clear-account-storage", accountId),
  externalAiAccountStorageStatus: (accountId) => ipcRenderer.invoke("external-ai:account-storage-status", accountId),
  externalAiClearAllStorage: () => ipcRenderer.invoke("external-ai:clear-all-storage"),
  externalAiOpenTab: (payload) => ipcRenderer.invoke("external-ai:open-tab", payload),
  externalAiGetTabUrl: (tabId) => ipcRenderer.invoke("external-ai:get-tab-url", tabId),
  externalAiSetLayout: (payload) => ipcRenderer.invoke("external-ai:set-layout", payload),
  externalAiSetAppSurfaceReady: (ready) => ipcRenderer.invoke("external-ai:set-app-surface-ready", !!ready),
  onExternalAiEscape: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("external-ai-escape", listener);
    return () => ipcRenderer.removeListener("external-ai-escape", listener);
  },
  externalAiDismissContextMenu: (tabId) => ipcRenderer.invoke("external-ai:dismiss-context-menu", tabId),
  externalAiContextAction: (payload) => ipcRenderer.invoke("external-ai:context-action", payload),
  externalAiCloseTab: (tabId) => ipcRenderer.invoke("external-ai:close-tab", tabId),
  externalAiCloseAllTabs: (accountId) => ipcRenderer.invoke("external-ai:close-all-tabs", accountId),
  onExternalAiEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("external-ai:event", listener);
    return () => ipcRenderer.removeListener("external-ai:event", listener);
  },
  aiSaveArtifact: (payload) => ipcRenderer.invoke("ai:save-artifact", payload),
  aiSaveArtifactsZip: (artifacts) => ipcRenderer.invoke("ai:save-artifacts-zip", { artifacts }),
  aiSaveArtifactPdf: (payload) => ipcRenderer.invoke("ai:save-artifact-pdf", payload),
  aidbLoad: () => ipcRenderer.invoke("aidb:load"),
  aidbSave: (bytes) => ipcRenderer.invoke("aidb:save", { bytes }),
  aidbInfo: () => ipcRenderer.invoke("aidb:info"),
  aidbBackup: () => ipcRenderer.invoke("aidb:backup"),
  aidbQuarantine: () => ipcRenderer.invoke("aidb:quarantine"),
  scrubAiDbBackups: () => ipcRenderer.invoke("aidb:scrub-backups"),
  aidbLatestBackup: () => ipcRenderer.invoke("aidb:latest-backup"),
  aidbRemove: () => ipcRenderer.invoke("aidb:remove"),
  onAiChunk: (callback) => {
    const listener = (event, payload) => callback(payload);
    ipcRenderer.on("ai:chunk", listener);
    return () => ipcRenderer.removeListener("ai:chunk", listener);
  },

  // Shortcuts
  setRecordingShortcut: (isRecording) =>
    ipcRenderer.send("set-recording-shortcut", isRecording),
  onRawKey: (callback) => {
    const listener = (event, k) => callback(k);
    ipcRenderer.on("raw-key", listener);
    return () => ipcRenderer.removeListener("raw-key", listener);
  },
  onShortcutTriggered: (callback) => {
    const listener = (event, shortcut) => callback(shortcut);
    ipcRenderer.on("shortcut-triggered", listener);
    return () => ipcRenderer.removeListener("shortcut-triggered", listener);
  },
});
