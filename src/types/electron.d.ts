declare global {
  interface Window {
    electronAPI?: {
      minimize: () => Promise<void>;
      maximize: () => Promise<void>;
      close: () => Promise<void>;
      isMaximized: () => Promise<boolean>;
      platform: string;
      loadDb: () => Promise<Uint8Array | null>;
      loadDbBackup: () => Promise<Uint8Array | null>;
      quarantineDb: () => Promise<string | null>;
      saveDb: (data: Uint8Array) => Promise<boolean>;
      loadWasm: () => Promise<Uint8Array>;
      getStorageInfo: () => Promise<{
        userData: string; coreDatabase: string; coreDatabaseBackup: string;
        aiDatabase: string; aiDatabaseBackup: string; aiBackups: string;
        documentLibrary: string; activePdfCache: string; providerVault: string;
        providerCredentialsLegacy: string; appData?: string; cache?: string;
        sessionData?: string; development?: boolean; isPackaged?: boolean;
        runtimeMode?: "development-server" | "packaged-static" | "unpackaged-static";
        appName?: string; appVersion?: string;
        coreDatabaseStats?: { exists: boolean; bytes: number; modifiedAt: string | null; error?: string };
        aiDatabaseStats?: { exists: boolean; bytes: number; modifiedAt: string | null; error?: string };
        wasmStats?: { exists: boolean; bytes: number; modifiedAt: string | null; error?: string };
      }>;
      resetManagedData: () => Promise<{
        ok: boolean;
        data?: { removedItems: string[]; preserved: string[]; warnings: string[]; cleanupWarnings?: string[] };
        error?: string;
      }>;

      getCryptoKey: () => Promise<string>;

      // AI subsystem (credentials never cross to the renderer; see electron/ai/)
      aiCloudStorageCapabilities: (providerId: string) => Promise<unknown>;
      aiCloudStorageScan: (providerId: string, model: string) => Promise<unknown>;
      aiCloudStorageDelete: (providerId: string, model: string, category: string, confirmation: string, expectedItems: Array<{ keyId: string; id: string }>) => Promise<unknown>;
      aiPersonalKeyMagazineList: () => Promise<unknown>;
      aiPersonalKeyMagazineSave: (entries: Array<{ id: string; label: string; company: string; apiKey: string; baseUrl?: string; note?: string; createdAt: number; updatedAt: number }>) => Promise<unknown>;
      aiKeyVaultList: () => Promise<unknown>;
      aiKeyVaultAdd: (payload: { name: string; providerId: string; apiKey: string; baseUrl?: string }) => Promise<unknown>;
      aiKeyVaultRemove: (keyId: string, confirmation: string) => Promise<unknown>;
      aiKeyVaultAssigned: (providerId: string, model: string) => Promise<unknown>;
      aiKeyVaultAssign: (providerId: string, model: string, keyIds: string[]) => Promise<unknown>;
      aiSetProviderEnabled: (providerId: string, enabled: boolean) => Promise<unknown>;
      aiProviders: () => Promise<unknown>;
      aiSetCredentials: (providerId: string, apiKey: string, baseUrl?: string) => Promise<unknown>;
      aiRemoveCredentials: (providerId: string) => Promise<unknown>;
      aiListModels: (providerId: string, refresh?: boolean) => Promise<unknown>;
      aiProbeModels: (providerId: string, models?: string[]) => Promise<unknown>;
      aiModelHealth: (providerId: string) => Promise<unknown>;
      aiTest: (providerId: string) => Promise<unknown>;
      aiSmokeTest: (providerId: string, model: string) => Promise<unknown>;
      aiDiagnose: (providerId: string) => Promise<unknown>;
      aiGenerate: (requestId: string, providerId: string, model: string, request: unknown) => Promise<unknown>;
      aiCancel: (requestId: string) => void;
      aiUsage: () => Promise<unknown>;
      aiPolicy: () => Promise<unknown>;
      aiSetMode: (mode: string, confirmPaid?: string) => Promise<unknown>;
      aiAttest: (providerId: string, model: string, on: boolean) => Promise<unknown>;
      aiSetDailyPages: (pages: number) => Promise<unknown>;
      aiCatalog: (providerId: string) => Promise<unknown>;
      aiAccess: (providerId: string, model: string) => Promise<unknown>;
      aiOpenExternal: (url: string) => Promise<unknown>;
      aiWebSearchStatus: () => Promise<unknown>;
      aiSetWebSearchKey: (apiKey: string) => Promise<unknown>;
      aiRemoveWebSearchKey: () => Promise<unknown>;
      aiWebSearch: (query: string, requestId?: string) => Promise<unknown>;
      aiExtractZipText: (fileName: string, data: string) => Promise<unknown>;
      aiBridgePrewarmClipboard: () => Promise<unknown>;
      aiBridgeSavePackage: (files: Array<{ name: string; content: string; encoding?: "base64" }>, kind: "lesson" | "quiz" | "player-audio") => Promise<unknown>;
      aiBridgeSavePlayerAudioPackage: (files: Array<{ name: string; content: string; encoding?: "base64" }>) => Promise<unknown>;
      aiBridgeReadClipboard: () => Promise<unknown>;
      projectAudioInfo: (payload: { projectPath: string; page: number }) => Promise<{ exists: boolean; projectId: string; page: number; fileName?: string; extension?: string; mime?: string; bytes?: number; modifiedAt?: number }>;
      projectAudioPlaybackSource: (payload: { projectPath: string; page: number }) => Promise<{ exists: true; projectId: string; page: number; fileName: string; extension: string; mime: string; bytes: number; modifiedAt: number; url: string } | null>;
      projectAudioLoad: (payload: { projectPath: string; page: number }) => Promise<{ exists: true; projectId: string; page: number; fileName: string; extension: string; mime: string; bytes: number; modifiedAt: number; data: Uint8Array } | null>;
      projectAudioMove: (payload: { fromProjectPath: string; toProjectPath: string }) => Promise<{ movedPages: number; projectId: string }>;
      projectAudioImportFile: (payload: { projectPath: string; page: number }) => Promise<{ canceled?: boolean; exists?: boolean; projectId?: string; page?: number; fileName?: string; extension?: string; mime?: string; bytes?: number; modifiedAt?: number }>;
      projectAudioImportClipboard: (payload: { projectPath: string; page: number }) => Promise<{ exists: true; projectId: string; page: number; fileName: string; extension: string; mime: string; bytes: number; modifiedAt: number; sourceName: string }>;
      projectAudioReplaceFile: (payload: { projectPath: string; page: number }) => Promise<{ canceled?: boolean; exists?: boolean; projectId?: string; page?: number; fileName?: string; extension?: string; mime?: string; bytes?: number; modifiedAt?: number }>;
      projectAudioReplaceClipboard: (payload: { projectPath: string; page: number }) => Promise<{ exists: true; projectId: string; page: number; fileName: string; extension: string; mime: string; bytes: number; modifiedAt: number; sourceName: string }>;
      projectAudioDelete: (payload: { projectPath: string; page: number }) => Promise<{ deleted: boolean; projectId: string; page: number; fileName?: string; bytes?: number }>;
      aiOpenSource: (url: string) => Promise<unknown>;
      setAiBridgeShortcuts: (shortcuts: { exportLesson: string; exportQuiz: string; importLesson: string; importQuiz: string; exportPlayerAudio: string; importPlayerAudio: string }) => Promise<{ ok: boolean; shortcuts: Record<string, string> }>;
      exportBackup: (payload: { passphrase: string; unencrypted?: boolean; localStorage: Record<string, string> }) => Promise<{ ok: boolean; canceled?: boolean; error?: string; files?: number; accounts?: number; encrypted?: boolean; warnings?: string[] }>;
      importBackup: (payload: { passphrase: string }) => Promise<{ ok: boolean; canceled?: boolean; error?: string; localStorage?: Record<string, string> }>;
      cancelRestore: () => Promise<boolean>;
      restartForRestore: () => Promise<void>;
      externalAiProviders: () => Promise<Array<{ id: string; name: string; company: string; url: string; brand: string; category: string }>>;
      externalAiListAccounts: () => Promise<Array<{ id: string; name: string; createdAt: number; updatedAt: number; order: number; tabs: Array<{ id: string; providerId: string; title: string }>; activeTabId: string | null; liveTabCount?: number }>>;
      externalAiGetActiveAccount: () => Promise<string | null>;
      externalAiCreateAccount: (payload: { name: string }) => Promise<{ id: string; name: string; createdAt: number; updatedAt: number; order: number; tabs: Array<{ id: string; providerId: string; title: string }>; activeTabId: string | null }>;
      externalAiRenameAccount: (payload: { accountId: string; name: string }) => Promise<{ id: string; name: string; createdAt: number; updatedAt: number }>;
      externalAiDeleteAccount: (accountId: string) => Promise<boolean>;
      externalAiSetActiveAccount: (accountId: string) => Promise<string>;
      externalAiSaveAccountTabs: (payload: { accountId: string; tabs: Array<{ id: string; providerId: string; title: string }>; activeTabId: string | null }) => Promise<{ tabs: Array<{ id: string; providerId: string; title: string }>; activeTabId: string | null }>;
      externalAiClearAccountStorage: (accountId: string) => Promise<{ ok: boolean; accountId: string; closedTabs: number; tabIds: string[]; cleared: string[] }>;
      externalAiAccountStorageStatus: (accountId: string) => Promise<{ accountId: string; hasData: boolean; cookieCount: number; bytes?: number }>;
      externalAiClearAllStorage?: () => Promise<{ ok: boolean; clearedAccounts: number; failed: string[] }>;
      externalAiOpenTab: (payload: { tabId: string; providerId: string; accountId: string; url?: string }) => Promise<{ ok: boolean; reused: boolean }>;
      externalAiGetTabUrl: (tabId: string) => Promise<string | null>;
      externalAiSetLayout: (payload: { tabId: string | null; bounds: { x: number; y: number; width: number; height: number } | null; visible: boolean }) => Promise<boolean>;
      externalAiSetAppSurfaceReady: (ready: boolean) => Promise<boolean>;
      onExternalAiEscape: (callback: () => void) => () => void;
      externalAiDismissContextMenu: (tabId: string) => Promise<boolean>;
      externalAiContextAction: (payload: { tabId: string; action: "back" | "forward" | "reload" | "undo" | "redo" | "cut" | "copy" | "paste" | "select-all" | "copy-selection" | "copy-link"; selectedText?: string; linkURL?: string }) => Promise<boolean>;
      externalAiCloseTab: (tabId: string) => Promise<boolean>;
      externalAiCloseAllTabs: (accountId: string) => Promise<{ ok: true; accountId: string; tabIds: string[] }>;
      onExternalAiEvent: (callback: (payload: { tabId: string; type: string; message?: string; accountId?: string; providerId?: string; tabIds?: string[]; code?: number; url?: string; x?: number; y?: number; selectionText?: string; linkURL?: string; isEditable?: boolean; mediaType?: string; canGoBack?: boolean; canGoForward?: boolean }) => void) => () => void;
      aiSaveArtifact: (payload: { name: string; mime: string; content: string }) => Promise<unknown>;
      aiSaveArtifactsZip: (artifacts: Array<{ name: string; content: string }>) => Promise<unknown>;
      aiSaveArtifactPdf: (payload: { name: string; content: string }) => Promise<unknown>;
      aidbLoad: () => Promise<unknown>;
      aidbSave: (bytes: Uint8Array) => Promise<unknown>;
      aidbInfo: () => Promise<unknown>;
      aidbBackup: () => Promise<unknown>;
      aidbQuarantine: () => Promise<unknown>;
      scrubAiDbBackups: () => Promise<unknown>;
      aidbLatestBackup: () => Promise<unknown>;
      aidbRemove: () => Promise<unknown>;
      onAiChunk: (callback: (payload: { requestId: string; delta: string }) => void) => () => void;


      loadActivePdf: () => Promise<Uint8Array | null>;
      saveActivePdf: (data: Uint8Array) => Promise<boolean>;
      clearActivePdf: () => Promise<boolean>;
      getActivePdfStats: () => Promise<{ exists: boolean; bytes: number }>;

      // ✅ خروجی به صورت آرایه
      openPdf: () => Promise<Array<{
        data: Uint8Array;
        name: string;
        libraryPath: string;
      }> | null>;

      readPdfPath: (path: string) => Promise<{
        data: Uint8Array;
        name: string;
        libraryPath: string;
      } | null>;

      getPathForFile: (file: File) => string;

      onOpenPdfFile: (callback: (filePath: string) => void) => () => void;

      loadLibraryFile: (filePath: string) => Promise<Uint8Array | null>;
      deleteLibraryFile: (filePath: string) => Promise<boolean>;
      getLibraryStats: () => Promise<{ files: number; bytes: number }>;
      clearLibraryFolder: () => Promise<{ deletedFiles: number; deletedBytes: number; failedFiles: number }>;

      saveLibraryFile: (
        data: Uint8Array,
        name: string,
      ) => Promise<string | null>;

      selectDirectory: () => Promise<string | null>;
      exportProject: (
        data: any,
        defaultDir: string | null,
      ) => Promise<string | null>;

      saveProject: (
        data: any,
        filePath: string | null,
        defaultDir: string | null,
      ) => Promise<string | null>;

      importProject: (
        defaultDir?: string | null,
      ) => Promise<{ data: any; filePath: string } | null>;

      readProjectFromPath: (
        filePath: string,
      ) => Promise<{ data: any; filePath: string } | null>;

      onAppCloseRequest: (callback: () => void) => () => void;
      forceCloseApp: () => void;
      ackCloseRequest: () => void;
      cancelCloseRequest: () => void;

      // ✅ اطلاع‌دادن به Main که React آماده است
      notifyRendererReady: () => void;

      onOpenMargynFile: (callback: (filePath: string) => void) => () => void;

      setRecordingShortcut: (isRecording: boolean) => void;
      onShortcutTriggered: (callback: (shortcut: string) => void) => () => void;
      onRawKey?: (
        callback: (k: {
          key: string;
          code: string;
          ctrlKey: boolean;
          altKey: boolean;
          shiftKey: boolean;
          metaKey: boolean;
          repeat: boolean;
        }) => void,
      ) => () => void;

      savePdf: (
        data: Uint8Array,
        defaultName: string,
      ) => Promise<string | null>;
    };
  }
}
export {};
