"use strict";

const fsDefault = require("fs");
const pathDefault = require("path");
const crypto = require("crypto");

// Only MARGYN-owned data is eligible for Reset Data. User-selected project
// exports and original PDFs live outside userData and are never traversed.
const RESET_FILES = new Set([
  "margyn.db",
  "margyn.db.bak",
  "margyn_ai.db",
  "margyn_ai.db.bak",
  "active_document.pdf",
  "last_dir.txt",
  "ai-credentials.json",
  "ai-key-vault.json",
  "ai-policy.json",
  "ai-model-health.json",
  "perf-events.csv",
  "external-ai-profiles.json",
  "external-ai-accounts.json",
  "external-ai-accounts.json.bak",
]);
const RESET_DIRECTORIES = new Set(["library", "ai-backups", "project-audio", "ai-bridge", "external-ai-session-cookies", ".margyn-restore-stage"]);
// Data set aside by a backup restore. Cleared like other managed folders (.margyn exports are kept).
const PRE_RESTORE = /^pre-restore-\d+$/;
const isManagedDirectory = (name) => RESET_DIRECTORIES.has(name) || PRE_RESTORE.test(name);
const RESET_FILE_PATTERNS = [
  /^margyn\.db(?:\.bak)?\.(?:tmp|restore|corrupt|scrub)-[^/]+$/,
  /^margyn_ai\.db(?:\.bak)?\.(?:tmp|restore|corrupt|scrub)-[^/]+$/,
  /^active_document\.pdf\.(?:tmp|replace)-[^/]+$/,
  /^(?:ai-credentials|ai-key-vault|ai-policy|ai-model-health)\.json\.tmp-[^/]+$/,
  /^external-ai-profiles\.json\.[0-9]+\.[a-f0-9]+\.tmp$/,
  /^external-ai-accounts\.json\.[0-9]+\.[a-f0-9]+\.tmp$/,
  /^\.margyn-reset-\d+-[a-f0-9]+$/,
];

function isResetOwnedName(name) {
  return RESET_FILES.has(name) || isManagedDirectory(name) || RESET_FILE_PATTERNS.some((rx) => rx.test(name));
}

// A project export is user-owned content even if the user deliberately chose
// an app-managed folder as its save destination. Reset may remove MARGYN's
// caches and databases, but it must never remove a .margyn export. Walk only
// real directories and never follow symlinks outside userData.
function clearManagedDirectoryPreservingProjects(targetDir, fs = fsDefault, path = pathDefault) {
  let stat;
  try { stat = fs.lstatSync(targetDir); }
  catch (error) { if (error && error.code === "ENOENT") return; throw error; }

  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    fs.rmSync(targetDir, { recursive: false, force: true });
    return;
  }

  for (const entry of fs.readdirSync(targetDir, { withFileTypes: true })) {
    const child = path.join(targetDir, entry.name);
    if (entry.isFile() && path.extname(entry.name).toLowerCase() === ".margyn") continue;
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      clearManagedDirectoryPreservingProjects(child, fs, path);
      try { fs.rmdirSync(child); } catch (error) {
        if (!error || !["ENOTEMPTY", "EEXIST"].includes(error.code)) throw error;
      }
      continue;
    }
    // unlink symlinks themselves; never recurse through their targets.
    fs.rmSync(child, { recursive: false, force: true });
  }
}

function createDataLifecycle({ userDataDir, fs = fsDefault, path = pathDefault } = {}) {
  if (!userDataDir) throw new TypeError("userDataDir is required");
  const root = path.resolve(userDataDir);

  function assertSafeRoot() {
    try {
      const stat = fs.lstatSync(root);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error(`MARGYN user-data path is not a regular directory: ${root}`);
      }
    } catch (error) {
      if (!error || error.code !== "ENOENT") throw error;
      fs.mkdirSync(root, { recursive: true });
      const stat = fs.lstatSync(root);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error(`MARGYN user-data path is not a regular directory: ${root}`);
      }
    }
  }

  function ensureDirectories() {
    assertSafeRoot();
    // A previous Reset may have been interrupted by Windows file locks. Those
    // staging folders contain only app-owned data the user had explicitly
    // asked to delete; retry cleanup before normal startup.
    for (const name of fs.readdirSync(root)) {
      if (/^\.margyn-reset-\d+-[a-f0-9]+$/.test(name)) {
        fs.rmSync(path.join(root, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    }
    for (const name of ["library", "ai-backups", "project-audio", "ai-bridge"]) {
      const target = path.join(root, name);
      try {
        const stat = fs.lstatSync(target);
        if (stat.isSymbolicLink() || !stat.isDirectory()) {
          throw new Error(`MARGYN storage path is not a regular directory: ${target}`);
        }
      } catch (error) {
        if (!error || error.code !== "ENOENT") throw error;
        fs.mkdirSync(target, { recursive: false });
      }
    }
    return getPaths();
  }

  function getPaths(extra = {}) {
    return {
      userData: root,
      coreDatabase: path.join(root, "margyn.db"),
      coreDatabaseBackup: path.join(root, "margyn.db.bak"),
      aiDatabase: path.join(root, "margyn_ai.db"),
      aiDatabaseBackup: path.join(root, "margyn_ai.db.bak"),
      aiBackups: path.join(root, "ai-backups"),
      aiBridge: path.join(root, "ai-bridge"),
      projectAudio: path.join(root, "project-audio"),
      documentLibrary: path.join(root, "library"),
      activePdfCache: path.join(root, "active_document.pdf"),
      providerVault: path.join(root, "ai-key-vault.json"),
      providerCredentialsLegacy: path.join(root, "ai-credentials.json"),
      ...extra,
    };
  }

  function reset() {
    // Validate the root only. Managed subfolders may themselves be stale or
    // symlinked; moving the link as a single item is safe and lets Reset repair it.
    assertSafeRoot();
    const stage = path.join(root, `.margyn-reset-${process.pid}-${crypto.randomBytes(6).toString("hex")}`);
    fs.mkdirSync(stage, { recursive: false });
    const moved = [];
    try {
      const stageName = path.basename(stage);
      const names = fs.readdirSync(root).filter((name) => name !== stageName && isResetOwnedName(name));
      // Remove only MARGYN-owned contents from managed directories. User-exported
      // .margyn files are explicitly retained, including when saved under the
      // app's own userData/library folder. All other owned entries are staged.
      for (const name of names.filter((entry) => isManagedDirectory(entry))) {
        clearManagedDirectoryPreservingProjects(path.join(root, name), fs, path);
      }
      for (const name of names.filter((entry) => !isManagedDirectory(entry))) {
        const source = path.join(root, name);
        const target = path.join(stage, name);
        // Rename the owned item itself. Symlinks are moved as links and never
        // followed, so reset cannot traverse outside MARGYN's data directory.
        fs.renameSync(source, target);
        moved.push({ source, target });
      }
    } catch (error) {
      for (const entry of moved.reverse()) {
        try {
          if (fs.existsSync(entry.target) && !fs.existsSync(entry.source)) fs.renameSync(entry.target, entry.source);
        } catch {}
      }
      try { fs.rmSync(stage, { recursive: true, force: true }); } catch {}
      throw error;
    }

    const cleanupWarnings = [];
    try { fs.rmSync(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
    catch (error) { cleanupWarnings.push(error && error.message ? error.message : "Could not remove staged reset data."); }
    ensureDirectories();
    // ensureDirectories retries interrupted stage cleanup once more; only keep
    // a warning when the stage is still present afterwards.
    if (!fs.existsSync(stage)) cleanupWarnings.length = 0;
    return {
      removedItems: moved.map((entry) => path.basename(entry.source)),
      preserved: ["margyn.key", "margyn.key.legacy-*", "original PDFs and .margyn files outside MARGYN userData"],
      cleanupWarnings,
      paths: getPaths(),
    };
  }

  return Object.freeze({ ensureDirectories, getPaths, reset });
}

module.exports = {
  createDataLifecycle,
  isResetOwnedName,
  clearManagedDirectoryPreservingProjects,
  RESET_FILES,
  RESET_DIRECTORIES,
};
