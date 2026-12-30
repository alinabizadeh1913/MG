import initSqlJs, { Database as SqlJsDatabase } from "sql.js";
import { drizzle } from "drizzle-orm/sql-js";
import * as schema from "./schema";
import { sessions, drawings, settings, recentFiles, notes } from "./schema";
import { and, eq, desc } from "drizzle-orm";
import { loadBrowserSqlite, saveBrowserSqlite, loadBrowserSqliteBackup, quarantineBrowserSqlite } from "@/lib/browserDatabaseStore";

let db: any = null;
let sqliteInstance: SqlJsDatabase | null = null;
let dbInitPromise: Promise<any> | null = null;
let saveTimeout: NodeJS.Timeout | null = null;
let transactionDepth = 0;
let transactionCompletion: Promise<void> | null = null;
let resolveTransactionCompletion: (() => void) | null = null;
let dbWriteQueue: Promise<void> = Promise.resolve();
let drawingWriteQueue: Promise<void> = Promise.resolve();
let transactionQueue: Promise<void> = Promise.resolve();
let databaseResetting = false;

export async function getDb() {
  if (typeof window === "undefined") throw new Error("Database is client-only");
  if (databaseResetting) throw new Error("MARGYN data is being reset. Please wait for the application to reload.");
  if (db) return db;
  if (dbInitPromise) return dbInitPromise;

  const initialization = (async () => {
    let opened: SqlJsDatabase | null = null;
    try {
      let wasmBinary: Uint8Array | undefined;
      if (window.electronAPI) {
        const wasmBuffer = await window.electronAPI.loadWasm();
        if (wasmBuffer) wasmBinary = new Uint8Array(wasmBuffer);
      }

      const SQL = await initSqlJs({
        ...(wasmBinary
          ? { wasmBinary: wasmBinary as any }
          : { locateFile: (file) => `/${file}` }),
      });

      let dbData: Uint8Array | null = null;
      if (window.electronAPI) dbData = await window.electronAPI.loadDb();
      else dbData = await loadBrowserSqlite("core");

      const openChecked = (bytes: Uint8Array | null): SqlJsDatabase => {
        const instance = bytes ? new SQL.Database(bytes) : new SQL.Database();
        try {
          const check = instance.exec("PRAGMA quick_check");
          const status = String(check?.[0]?.values?.[0]?.[0] ?? "ok").toLowerCase();
          if (status !== "ok") throw new Error(`SQLite integrity check failed: ${status}`);
          return instance;
        } catch (error) {
          try { instance.close(); } catch {}
          throw error;
        }
      };

      try {
        opened = openChecked(dbData);
      } catch (primaryError) {
        // Do not silently replace a damaged database with a blank one. First
        // preserve it, then attempt the last known-good atomic backup.
        try {
          if (window.electronAPI?.quarantineDb) await window.electronAPI.quarantineDb();
          else await quarantineBrowserSqlite("core");
        } catch (quarantineError) {
          console.error("Could not quarantine damaged core database:", quarantineError);
        }
        const backup = window.electronAPI
          ? await window.electronAPI.loadDbBackup?.().catch(() => null)
          : await loadBrowserSqliteBackup("core").catch(() => null);
        if (backup) {
          try {
            opened = openChecked(new Uint8Array(backup));
            window.dispatchEvent(new CustomEvent("margyn-db-recovered", { detail: { source: "backup" } }));
          } catch (backupError) {
            console.error("Core database backup was not usable:", backupError);
          }
        }
        if (!opened && dbData) {
          console.error("The core database and its backup could not be opened; starting a fresh database while preserving the quarantined original.", primaryError);
          window.dispatchEvent(new CustomEvent("margyn-db-recovered", { detail: { source: "fresh", message: "The previous database could not be recovered. The damaged file was preserved in the MARGYN data folder." } }));
        }
        if (!opened) opened = openChecked(null);
      }

      sqliteInstance = opened;
      sqliteInstance.run(`
        CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, file_path TEXT, start_time INTEGER NOT NULL, end_time INTEGER, start_page INTEGER NOT NULL, end_page INTEGER, last_page INTEGER, pages_read INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE IF NOT EXISTS drawings (id TEXT PRIMARY KEY, session_id TEXT, file_path TEXT, page_number INTEGER NOT NULL, target TEXT NOT NULL DEFAULT 'margin', data TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS recent_files (id TEXT PRIMARY KEY, name TEXT NOT NULL, file_path TEXT NOT NULL, last_opened INTEGER NOT NULL, completed INTEGER DEFAULT 0, project_path TEXT, last_page INTEGER DEFAULT 1, scale REAL DEFAULT 1.3, canvas_bg TEXT DEFAULT '#ffffff');
        CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, file_path TEXT NOT NULL, page_number INTEGER NOT NULL, content TEXT NOT NULL, updated_at INTEGER NOT NULL);
      `);

      // Append-only compatibility migrations for databases created by older releases.
      try { sqliteInstance.run("SELECT file_path FROM sessions LIMIT 1"); }
      catch { sqliteInstance.run("ALTER TABLE sessions ADD COLUMN file_path TEXT"); }
      try { sqliteInstance.run("SELECT last_page FROM sessions LIMIT 1"); }
      catch { sqliteInstance.run("ALTER TABLE sessions ADD COLUMN last_page INTEGER"); }
      try { sqliteInstance.run("SELECT target FROM drawings LIMIT 1"); }
      catch { sqliteInstance.run("ALTER TABLE drawings ADD COLUMN target TEXT NOT NULL DEFAULT 'margin'"); }
      try { sqliteInstance.run("SELECT file_path FROM drawings LIMIT 1"); }
      catch { sqliteInstance.run("ALTER TABLE drawings ADD COLUMN file_path TEXT"); }
      try { sqliteInstance.run("SELECT completed FROM recent_files LIMIT 1"); }
      catch { sqliteInstance.run("ALTER TABLE recent_files ADD COLUMN completed INTEGER DEFAULT 0"); }
      try { sqliteInstance.run("SELECT project_path FROM recent_files LIMIT 1"); }
      catch { sqliteInstance.run("ALTER TABLE recent_files ADD COLUMN project_path TEXT"); }
      try { sqliteInstance.run("SELECT last_page FROM recent_files LIMIT 1"); }
      catch { sqliteInstance.run("ALTER TABLE recent_files ADD COLUMN last_page INTEGER DEFAULT 1"); }
      try { sqliteInstance.run("SELECT scale FROM recent_files LIMIT 1"); }
      catch { sqliteInstance.run("ALTER TABLE recent_files ADD COLUMN scale REAL DEFAULT 1.3"); }
      try { sqliteInstance.run("SELECT canvas_bg FROM recent_files LIMIT 1"); }
      catch { sqliteInstance.run("ALTER TABLE recent_files ADD COLUMN canvas_bg TEXT DEFAULT '#ffffff'"); }

      sqliteInstance.run(`
        CREATE INDEX IF NOT EXISTS idx_drawings_file_page_target ON drawings(file_path, page_number, target);
        CREATE INDEX IF NOT EXISTS idx_drawings_file_path ON drawings(file_path);
        CREATE INDEX IF NOT EXISTS idx_sessions_file_path ON sessions(file_path);
        CREATE INDEX IF NOT EXISTS idx_sessions_end_time ON sessions(end_time);
        CREATE INDEX IF NOT EXISTS idx_sessions_file_open ON sessions(file_path, end_time);
        CREATE INDEX IF NOT EXISTS idx_notes_file_page ON notes(file_path, page_number);
        CREATE INDEX IF NOT EXISTS idx_recent_files_path ON recent_files(file_path);
        CREATE INDEX IF NOT EXISTS idx_recent_files_project ON recent_files(project_path);
      `);

      const finalCheck = sqliteInstance.exec("PRAGMA quick_check");
      const finalStatus = String(finalCheck?.[0]?.values?.[0]?.[0] ?? "ok").toLowerCase();
      if (finalStatus !== "ok") throw new Error(`SQLite integrity check failed after migrations: ${finalStatus}`);

      db = drizzle(sqliteInstance, { schema });
      await saveDb(true);
      return db;
    } catch (error) {
      try { opened?.close(); } catch {}
      if (sqliteInstance === opened) sqliteInstance = null;
      db = null;
      console.error("Failed to initialize DB:", error);
      throw error;
    }
  })();

  dbInitPromise = initialization;
  try {
    return await initialization;
  } catch (error) {
    if (dbInitPromise === initialization) dbInitPromise = null;
    throw error;
  }
}

/** First time the current (non-forced) export had to wait for the pen. */
let saveDeferStart = 0;
const MAX_SAVE_DEFER_MS = 20000;

export async function saveDb(immediate = false) {
  if (databaseResetting) throw new Error("Database writes are paused for Reset Data.");
  if (!sqliteInstance) return;

  // Never export an uncommitted snapshot. Wait for the active transaction so
  // callers that explicitly await saveDb(true) receive a durable result.
  if (transactionDepth > 0 && transactionCompletion) {
    await transactionCompletion;
    return saveDb(immediate);
  }

  const performSave = async (): Promise<void> => {
    // PERF: exporting the whole SQLite file blocks the main thread; never do it
    // in the middle of a pen stroke (non-forced saves only).
    if (!immediate && typeof window !== "undefined") {
      const now = performance.now();
      if (!saveDeferStart) saveDeferStart = now;
      // (pen hovering also counts as activity, so the wait is capped)
      if (
        now - ((window as any).__margynInkTs ?? -1e9) < 1500 &&
        now - saveDeferStart < MAX_SAVE_DEFER_MS
      ) {
        saveTimeout = setTimeout(() => {
          saveTimeout = null;
          void performSave().catch((error) => console.error("Deferred DB save failed:", error));
        }, 800);
        return;
      }
    }
    saveDeferStart = 0;
    // Serialize exports and disk writes. Concurrent exports used to race and
    // could let an older snapshot overwrite a newer drawing/clear operation.
    const write = dbWriteQueue.then(async () => {
      if (typeof window !== "undefined") {
        const data = sqliteInstance!.export();
        if (window.electronAPI) {
          const ok = await window.electronAPI.saveDb(data);
          if (ok !== true) throw new Error("The database file could not be written.");
        } else {
          await saveBrowserSqlite("core", data);
        }
      }
    });
    dbWriteQueue = write.catch((error) => {
      console.error("Failed to save DB:", error);
    });
    await write;
  };

  if (immediate) {
    if (saveTimeout) clearTimeout(saveTimeout);
    await performSave();
    return;
  }

  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(() => {
    saveTimeout = null;
    void performSave().catch((error) => {
      console.error("Scheduled DB save failed:", error);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("margyn-save-error", {
          detail: "Your changes could not be saved. Please try again.",
        }));
      }
    });
  }, 3000);
}

/**
 * ✅ NEW: atomic multi-step operations.
 *
 * Wraps a series of drizzle calls so they either all succeed or all roll back.
 * Uses SQLite's own BEGIN/COMMIT/ROLLBACK since sql.js has a single in-memory
 * connection and any pending debounced save is cancelled up-front.
 */
export async function runInTransaction<T>(fn: () => Promise<T>): Promise<T> {
  await getDb();
  if (!sqliteInstance) throw new Error("DB not initialized");
  if (databaseResetting) throw new Error("Database writes are paused for Reset Data.");

  await drawingWriteQueue;
  const previousTransaction = transactionQueue;
  let releaseTransaction!: () => void;
  transactionQueue = new Promise<void>((resolve) => { releaseTransaction = resolve; });
  await previousTransaction;

  let began = false;
  try {
    if (databaseResetting) throw new Error("Database writes are paused for Reset Data.");
    if (saveTimeout) { clearTimeout(saveTimeout); saveTimeout = null; }
    sqliteInstance.run("BEGIN");
    began = true;
    transactionDepth = 1;
    transactionCompletion = new Promise<void>((resolve) => { resolveTransactionCompletion = resolve; });

    try {
      const result = await fn();
      sqliteInstance.run("COMMIT");
      return result;
    } catch (err) {
      // Some SQLite failures (and defensive recovery paths) may already have
      // ended the transaction before control reaches this catch. A second
      // ROLLBACK then raises "cannot rollback - no transaction is active" and
      // masks the useful error in the console. Rollback is deliberately
      // best-effort: preserve the original failure and only report unexpected
      // rollback errors.
      try {
        sqliteInstance.run("ROLLBACK");
      } catch (rollbackErr) {
        const rollbackMessage = rollbackErr instanceof Error
          ? rollbackErr.message
          : String(rollbackErr);
        const transactionAlreadyClosed = /no transaction is active|cannot rollback.*transaction/i.test(rollbackMessage);
        if (!transactionAlreadyClosed) {
          console.error("Rollback failed while handling the original database error:", rollbackErr);
        }
      }
      throw err;
    }
  } finally {
    if (began) {
      transactionDepth = 0;
      resolveTransactionCompletion?.();
      transactionCompletion = null;
      resolveTransactionCompletion = null;
    }
    releaseTransaction();
  }
}

/**
 * ✅ NEW: safely remove orphaned data for synthetic paths.
 * Called when a `blank-*` or `infinite-*` tab is closed.
 */
export async function cleanupFileData(filePath: string) {
  if (!filePath) return;
  const database = await getDb();
  await runInTransaction(async () => {
    await database.delete(drawings).where(eq(drawings.filePath, filePath));
    await database.delete(notes).where(eq(notes.filePath, filePath));
    await database.delete(sessions).where(eq(sessions.filePath, filePath));
  });
  await saveDb(true);
}

export async function saveDrawing(
  filePath: string,
  pageNumber: number,
  target: "margin" | "pdf",
  lines: any[],
  retries = 3,
): Promise<boolean> {
  if (!filePath) return false;

  // Keep drawing mutations ordered. Rapid pen strokes can otherwise overlap
  // their select/insert/update steps and create duplicate page records.
  const operation = drawingWriteQueue.then(async () => {
    if (transactionCompletion) await transactionCompletion;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const database = await getDb();
        const dataString = JSON.stringify(lines);
        const existing = await database
          .select({ id: drawings.id })
          .from(drawings)
          .where(and(
            eq(drawings.filePath, filePath),
            eq(drawings.pageNumber, pageNumber),
            eq(drawings.target, target),
          ));

        if (existing.length > 0) {
          // Update the oldest row and remove any legacy duplicates for the same
          // page/target so loads always return the newest complete snapshot.
          await database
            .update(drawings)
            .set({ data: dataString })
            .where(eq(drawings.id, existing[0].id));
          if (existing.length > 1) {
            for (const duplicate of existing.slice(1)) {
              await database.delete(drawings).where(eq(drawings.id, duplicate.id));
            }
          }
        } else {
          const uniqueId = `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
          await database.insert(drawings).values({
            id: uniqueId,
            filePath,
            pageNumber,
            target,
            data: dataString,
          });
        }
        await saveDb();
        return true;
      } catch (err) {
        console.error(`Save error (${retries - attempt} retries left):`, err);
        if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    return false;
  });

  drawingWriteQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

export async function loadDrawing(
  filePath: string,
  pageNumber: number,
  target: "margin" | "pdf",
): Promise<any[]> {
  if (!filePath) return [];
  try {
    const database = await getDb();
    const result = await database
      .select()
      .from(drawings)
      .where(
        and(
          eq(drawings.filePath, filePath),
          eq(drawings.pageNumber, pageNumber),
          eq(drawings.target, target),
        ),
      );

    if (result.length > 0 && result[0].data) {
      try {
        const parsed = JSON.parse(result[0].data);
        if (Array.isArray(parsed)) return parsed;
      } catch (e) {
        return [];
      }
    }
  } catch (e) {}
  return [];
}

export async function clearPageDrawings(filePath: string, pageNumber: number) {
  if (!filePath) return;
  const database = await getDb();
  await runInTransaction(async () => {
    await database
      .delete(drawings)
      .where(and(eq(drawings.filePath, filePath), eq(drawings.pageNumber, pageNumber)));
  });
  await saveDb(true);
}

export async function clearAllDrawings(filePath: string) {
  if (!filePath) return;
  const database = await getDb();
  await runInTransaction(async () => {
    await database.delete(drawings).where(eq(drawings.filePath, filePath));
  });
  await saveDb(true);
}

export async function getAllDrawings(filePath: string) {
  if (!filePath) return [];
  try {
    const database = await getDb();
    return await database
      .select()
      .from(drawings)
      .where(eq(drawings.filePath, filePath));
  } catch (e) {
    return [];
  }
}

export async function restoreDrawings(data: any[], filePath: string) {
  if (!Array.isArray(data) || !filePath) throw new Error("Invalid drawing restore payload.");
  const database = await getDb();
  await runInTransaction(async () => {
    await database.delete(drawings).where(eq(drawings.filePath, filePath));
    if (data.length > 0) {
      const newData = data.map((d) => ({ ...d, filePath }));
      await database.insert(drawings).values(newData);
    }
  });
  await saveDb(true);
}

export async function getSetting(key: string): Promise<string | null> {
  try {
    const database = await getDb();
    const result = await database
      .select()
      .from(settings)
      .where(eq(settings.key, key));
    return result.length > 0 ? result[0].value : null;
  } catch (e) {
    return null;
  }
}

/**
 * Persist multiple settings with one atomic SQLite UPSERT and one disk flush.
 * A single SQL statement is already atomic, so wrapping this hot path in an
 * explicit BEGIN/COMMIT only adds contention and creates an unnecessary
 * rollback path during frequent tab-state autosaves.
 */
export async function setSettings(values: Record<string, string>): Promise<void> {
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    throw new TypeError("A settings record is required.");
  }
  const entries = Object.entries(values);
  if (!entries.length) return;
  for (const [key, value] of entries) {
    if (typeof key !== "string" || !key || typeof value !== "string") {
      throw new TypeError("Every setting must have a non-empty key and a string value.");
    }
  }

  await getDb();
  if (!sqliteInstance) throw new Error("DB not initialized");

  const tuples = entries.map(() => "(?, ?)").join(", ");
  const parameters = entries.flatMap(([key, value]) => [key, value]);
  sqliteInstance.run(
    `INSERT INTO settings (key, value) VALUES ${tuples} ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    parameters,
  );
  await saveDb(true);
}

/** Single-key convenience wrapper; SQLite UPSERT is atomic by itself. */
export async function setSetting(key: string, value: string): Promise<void> {
  if (typeof key !== "string" || !key || typeof value !== "string") {
    throw new TypeError("A setting key and string value are required.");
  }
  await setSettings({ [key]: value });
}

export async function resetDatabase() {
  const database = await getDb();
  await runInTransaction(async () => {
    await database.delete(drawings);
    await database.delete(sessions);
    await database.delete(settings);
    await database.delete(recentFiles);
    await database.delete(notes);
  });
  await saveDb(true);
}

/** Stop pending writes and close the in-memory connection before the main
 * process removes managed database files. A failed reset can resume by reopening
 * the preserved on-disk database. */
export async function prepareDatabaseForReset(): Promise<void> {
  try {
    if (dbInitPromise) await dbInitPromise;
    databaseResetting = true;
    if (saveTimeout) { clearTimeout(saveTimeout); saveTimeout = null; }
    await drawingWriteQueue;
    await transactionQueue;
    // A draw operation already in flight may have scheduled a debounced save
    // after the first timer clear. Clear it again after all queued mutations
    // have drained, then wait for the final serialized disk write.
    if (saveTimeout) { clearTimeout(saveTimeout); saveTimeout = null; }
    await dbWriteQueue;
    if (sqliteInstance) {
      sqliteInstance.close();
      sqliteInstance = null;
    }
    db = null;
    dbInitPromise = null;
    transactionDepth = 0;
    transactionCompletion = null;
    resolveTransactionCompletion = null;
    dbWriteQueue = Promise.resolve();
    drawingWriteQueue = Promise.resolve();
    transactionQueue = Promise.resolve();
  } catch (error) {
    databaseResetting = false;
    throw error;
  }
}

export async function resumeDatabaseAfterResetFailure(): Promise<void> {
  databaseResetting = false;
  await getDb();
}

export async function addRecentFile(
  name: string,
  filePath: string,
  projectPath: string | null = null,
): Promise<typeof recentFiles.$inferSelect | null> {
  try {
    const database = await getDb();
    if (projectPath) {
      const existingProject = await database
        .select()
        .from(recentFiles)
        .where(eq(recentFiles.projectPath, projectPath));
      if (existingProject.length > 0) {
        await database
          .update(recentFiles)
          .set({
            lastOpened: Date.now(),
            name: name || existingProject[0].name,
          })
          .where(eq(recentFiles.id, existingProject[0].id));
        await saveDb();
        return existingProject[0];
      }
    }
    const existing = await database
      .select()
      .from(recentFiles)
      .where(eq(recentFiles.filePath, filePath));
    if (existing.length > 0) {
      await database
        .update(recentFiles)
        .set({ lastOpened: Date.now(), name: name || existing[0].name })
        .where(eq(recentFiles.id, existing[0].id));
      await saveDb();
      return existing[0];
    } else {
      const uniqueId =
        Date.now().toString() + Math.random().toString(36).substring(2, 9);
      await database.insert(recentFiles).values({
        id: uniqueId,
        name: name || "Untitled Project",
        filePath,
        lastOpened: Date.now(),
        completed: 0,
        projectPath: projectPath,
        lastPage: 1,
        scale: 1.3,
        canvasBg: "#ffffff",
      });
      await saveDb();
      return {
        id: uniqueId,
        name: name || "Untitled Project",
        filePath,
        lastOpened: Date.now(),
        completed: 0,
        projectPath,
        lastPage: 1,
        scale: 1.3,
        canvasBg: "#ffffff",
      };
    }
  } catch (e) {
    return null;
  }
}

export async function getRecentFiles() {
  try {
    const database = await getDb();
    return await database
      .select()
      .from(recentFiles)
      .orderBy(desc(recentFiles.lastOpened));
  } catch (e) {
    return [];
  }
}

export type FileLibraryStats = {
  cachedFiles: number;
  cachedBytes: number;
  recentFiles: number;
  drawings: number;
  sessions: number;
  notes: number;
};

export type ActivePdfCacheStats = { exists: boolean; bytes: number };

export async function getActivePdfCacheStats(): Promise<ActivePdfCacheStats> {
  if (!window.electronAPI?.getActivePdfStats) return { exists: false, bytes: 0 };
  const result = await window.electronAPI.getActivePdfStats();
  return { exists: !!result.exists, bytes: Math.max(0, Number(result.bytes) || 0) };
}

export async function clearActivePdfCache(): Promise<boolean> {
  if (!window.electronAPI?.clearActivePdf) return false;
  return window.electronAPI.clearActivePdf();
}

/** Counts MARGYN-managed PDF copies and their local reader metadata. */
export async function getFileLibraryStats(): Promise<FileLibraryStats> {
  const database = await getDb();
  const [recentRows, drawingRows, sessionRows, noteRows, disk] = await Promise.all([
    database.select({ id: recentFiles.id }).from(recentFiles),
    database.select({ id: drawings.id }).from(drawings),
    database.select({ id: sessions.id }).from(sessions),
    database.select({ id: notes.id }).from(notes),
    window.electronAPI?.getLibraryStats?.() ?? Promise.resolve({ files: 0, bytes: 0 }),
  ]);
  return {
    cachedFiles: Math.max(0, Number(disk.files) || 0),
    cachedBytes: Math.max(0, Number(disk.bytes) || 0),
    recentFiles: recentRows.length,
    drawings: drawingRows.length,
    sessions: sessionRows.length,
    notes: noteRows.length,
  };
}

/**
 * Clears MARGYN's private cached document library and the local recent-file,
 * annotation, note and study-session records that point to those cached copies.
 * Original files elsewhere on the user's disk are never touched.
 */
export async function clearFileLibraryData(): Promise<{ recentFiles: number; drawings: number; sessions: number; notes: number; cachedFiles: number; cachedBytes: number; failedFiles: number }> {
  const database = await getDb();
  const [recentRows, drawingRows, sessionRows, noteRows] = await Promise.all([
    database.select({ id: recentFiles.id }).from(recentFiles),
    database.select({ id: drawings.id }).from(drawings),
    database.select({ id: sessions.id }).from(sessions),
    database.select({ id: notes.id }).from(notes),
  ]);

  // Remove relational metadata atomically before purging the managed file copies.
  await runInTransaction(async () => {
    await database.delete(drawings);
    await database.delete(notes);
    await database.delete(sessions);
    await database.delete(recentFiles);
  });
  await saveDb(true);

  const disk = window.electronAPI?.clearLibraryFolder
    ? await window.electronAPI.clearLibraryFolder()
    : { deletedFiles: 0, deletedBytes: 0, failedFiles: 0 };
  const failedFiles =
    "failedFiles" in disk ? Math.max(0, Number(disk.failedFiles) || 0) : 0;

  return {
    recentFiles: recentRows.length,
    drawings: drawingRows.length,
    sessions: sessionRows.length,
    notes: noteRows.length,
    cachedFiles: Math.max(0, Number(disk.deletedFiles) || 0),
    cachedBytes: Math.max(0, Number(disk.deletedBytes) || 0),
    failedFiles,
  };
}

export async function deleteRecentFile(id: string, filePath: string) {
  try {
    const database = await getDb();
    await database.delete(recentFiles).where(eq(recentFiles.id, id));
    await database.delete(drawings).where(eq(drawings.filePath, filePath));
    await database.delete(sessions).where(eq(sessions.filePath, filePath));
    await database.delete(notes).where(eq(notes.filePath, filePath));
    await saveDb(true);
    if (window.electronAPI)
      await window.electronAPI.deleteLibraryFile(filePath);
  } catch (e) {}
}

export async function clearRecentFiles() {
  try {
    await clearFileLibraryData();
  } catch (e) {
    console.error("Failed to clear MARGYN document library:", e);
  }
}

export async function markFileCompleted(filePath: string) {
  try {
    const database = await getDb();
    await database
      .update(recentFiles)
      .set({ completed: 1 })
      .where(eq(recentFiles.filePath, filePath));
    await saveDb(true);
  } catch (e) {}
}

export async function updateRecentFileProjectPath(
  filePath: string,
  projectPath: string | null,
) {
  try {
    const database = await getDb();
    await database
      .update(recentFiles)
      .set({ projectPath })
      .where(eq(recentFiles.filePath, filePath));
    await saveDb();
  } catch (e) {}
}

export async function deleteSessionById(id: string) {
  try {
    const database = await getDb();
    await database.delete(sessions).where(eq(sessions.id, id));
    await saveDb(true);
  } catch (e) {
    console.error("Failed to delete session:", e);
  }
}

export async function updateRecentFileCanvasBg(
  filePath: string,
  canvasBg: string,
) {
  try {
    const database = await getDb();
    await database
      .update(recentFiles)
      .set({ canvasBg })
      .where(eq(recentFiles.filePath, filePath));
    await saveDb();
  } catch (e) {}
}

export async function getNote(filePath: string, pageNumber: number) {
  if (!filePath) return "";
  try {
    const db = await getDb();
    const res = await db
      .select()
      .from(notes)
      .where(
        and(eq(notes.filePath, filePath), eq(notes.pageNumber, pageNumber)),
      );
    return res.length > 0 ? res[0].content : "";
  } catch (e) {
    return "";
  }
}

export async function saveNote(
  filePath: string,
  pageNumber: number,
  content: string,
) {
  if (!filePath) return;
  try {
    const db = await getDb();
    const existing = await db
      .select()
      .from(notes)
      .where(
        and(eq(notes.filePath, filePath), eq(notes.pageNumber, pageNumber)),
      );

    if (existing.length > 0) {
      await db
        .update(notes)
        .set({ content, updatedAt: Date.now() })
        .where(eq(notes.id, existing[0].id));
    } else {
      await db.insert(notes).values({
        id: Date.now().toString() + Math.random().toString(36).substring(2, 9),
        filePath,
        pageNumber,
        content,
        updatedAt: Date.now(),
      });
    }
    await saveDb(true);
  } catch (e) {
    console.error("Failed to save note", e);
  }
}

export async function resetDocumentProgress(filePath: string) {
  if (!filePath) return false;
  try {
    const database = await getDb();
    await database.delete(sessions).where(eq(sessions.filePath, filePath));
    await database
      .update(recentFiles)
      .set({ completed: 0, lastPage: 1 })
      .where(eq(recentFiles.filePath, filePath));
    await saveDb(true);
    return true;
  } catch (e) {
    console.error("Failed to reset document progress:", e);
    return false;
  }
}
