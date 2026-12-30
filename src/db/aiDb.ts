/**
 * MARGYN's INDEPENDENT AI database (margyn_ai.db).
 *  - own file, own schema, own migrations (PRAGMA user_version), own recovery;
 *  - zero dependency on the core database (src/db/index.ts);
 *  - "saved" scope = persisted to margyn_ai.db; "temp" scope = in-memory, gone on exit.
 * The bytes on disk are handled by the main process (electron/ai/aidb.js).
 */
import initSqlJs, { type Database } from "sql.js";
import type { Scope } from "@/ai/persistence";
import { backupBrowserSqlite, loadBrowserSqlite, loadBrowserSqliteBackup, quarantineBrowserSqlite, saveBrowserSqlite } from "@/lib/browserDatabaseStore";

export const SCHEMA_VERSION = 5;

const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS ai_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ai_templates (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ai_results (id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, file_path TEXT, file_name TEXT, pages TEXT NOT NULL DEFAULT '[]', provider TEXT, model TEXT, settings TEXT NOT NULL DEFAULT '{}', content TEXT, meta TEXT NOT NULL DEFAULT '{}', group_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ai_questions (id TEXT PRIMARY KEY, result_id TEXT NOT NULL, idx INTEGER NOT NULL, type TEXT NOT NULL, format TEXT NOT NULL, difficulty TEXT NOT NULL, prompt TEXT NOT NULL, choices TEXT, correct TEXT, tf INTEGER, answer TEXT, key_points TEXT, explanation TEXT NOT NULL DEFAULT '', source_pages TEXT NOT NULL DEFAULT '[]', evidence TEXT, flags TEXT NOT NULL DEFAULT '[]');
CREATE TABLE IF NOT EXISTS ai_attempts (id TEXT PRIMARY KEY, result_id TEXT NOT NULL, answers TEXT NOT NULL, marked TEXT NOT NULL DEFAULT '[]', score REAL, correct INTEGER, total INTEGER, duration_ms INTEGER, started_at INTEGER NOT NULL, finished_at INTEGER);
CREATE TABLE IF NOT EXISTS ai_conversations (id TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'result', result_id TEXT, file_path TEXT, title TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0, provider TEXT, model TEXT, summary TEXT NOT NULL DEFAULT '', summary_upto INTEGER NOT NULL DEFAULT -1, context TEXT NOT NULL DEFAULT '{}', workspace TEXT NOT NULL DEFAULT 'global', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ai_messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, seq INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, provider TEXT, model TEXT, meta TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ai_memory (id TEXT PRIMARY KEY, text TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ai_usage (day TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, provider, model));
CREATE INDEX IF NOT EXISTS idx_ai_templates_kind ON ai_templates(kind);
CREATE INDEX IF NOT EXISTS idx_ai_results_file ON ai_results(file_path, kind, updated_at);
CREATE INDEX IF NOT EXISTS idx_ai_questions_result ON ai_questions(result_id, idx);
CREATE INDEX IF NOT EXISTS idx_ai_attempts_result ON ai_attempts(result_id, started_at);
CREATE INDEX IF NOT EXISTS idx_ai_conv_result ON ai_conversations(result_id);
CREATE INDEX IF NOT EXISTS idx_ai_conv_kind ON ai_conversations(kind, pinned, updated_at);
CREATE INDEX IF NOT EXISTS idx_ai_conv_workspace ON ai_conversations(kind, workspace, pinned, updated_at);
CREATE INDEX IF NOT EXISTS idx_ai_messages_conv ON ai_messages(conversation_id, seq);
`;

/** Ordered, append-only migrations. Each runs inside a transaction when upgrading an existing DB. */
export const MIGRATIONS: { version: number; up: (db: Database) => void }[] = [
  { version: 1, up: (db) => db.exec(SCHEMA_V1) },
  { version: 2, up: (db) => db.run("ALTER TABLE ai_attempts ADD COLUMN score_penalty REAL") },
  { version: 3, up: (db) => {
    db.run("ALTER TABLE ai_results ADD COLUMN anchor_page INTEGER");
    // Backfill page ownership from existing metadata before adding the index.
    // This works without depending on SQLite's optional JSON1 extension.
    const stmt = db.prepare("SELECT id, file_path, meta, pages FROM ai_results");
    const rows: Array<{ id: string; file_path: string | null; meta: string; pages: string }> = [];
    try { while (stmt.step()) rows.push(stmt.getAsObject() as { id: string; file_path: string | null; meta: string; pages: string }); }
    finally { stmt.free(); }
    for (const row of rows) {
      if (!row.file_path) continue;
      let page = 0;
      try { page = Number((JSON.parse(row.meta || "{}") as { anchorPage?: unknown }).anchorPage); } catch { /* use legacy page fallback */ }
      if (!Number.isSafeInteger(page) || page < 1) {
        try {
          const pages = JSON.parse(row.pages || "[]") as unknown[];
          page = pages.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0).sort((a, b) => a - b)[0] || 0;
        } catch { page = 0; }
      }
      if (Number.isSafeInteger(page) && page > 0) db.run("UPDATE ai_results SET anchor_page = ? WHERE id = ?", [page, row.id]);
    }
    db.run("CREATE INDEX IF NOT EXISTS idx_ai_results_page ON ai_results(file_path, kind, anchor_page, updated_at)");
  } },
  { version: 4, up: (db) => {
    // Workspace isolation for free chats:
    //  - "global" = app-level chats (no Margyn project open)
    //  - "project:<path>" = chats owned by one saved .margyn project
    // Result-followup conversations stay on "global" (they are keyed by result_id).
    // Fresh databases already have the column from the base schema.
    try {
      db.run("ALTER TABLE ai_conversations ADD COLUMN workspace TEXT NOT NULL DEFAULT 'global'");
    } catch (e) {
      if (!String(e).includes("duplicate column name")) throw e;
    }
    db.run("CREATE INDEX IF NOT EXISTS idx_ai_conv_workspace ON ai_conversations(kind, workspace, pinned, updated_at)");
  } },
  { version: 5, up: (db) => {
    // Keep an explicit source-ID -> destination-ID map for project imports.
    // It makes importing a project idempotent even while the original project
    // remains in the same global AI database and every copied project needs
    // independent globally-unique row IDs.
    db.run(`CREATE TABLE IF NOT EXISTS ai_project_import_map (
      entity_kind TEXT NOT NULL,
      source_id TEXT NOT NULL,
      target_file_path TEXT NOT NULL,
      target_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (entity_kind, source_id, target_file_path)
    )`);
    db.run("CREATE INDEX IF NOT EXISTS idx_ai_project_import_target ON ai_project_import_map(entity_kind, target_file_path, target_id)");
  } },
];

export interface AiDbStorage {
  load(): Promise<{ bytes: Uint8Array | null; recovered: "none" | "backup" | "fresh"; quarantined?: string | null }>;
  save(bytes: Uint8Array): Promise<void>;
  latestBackup?(): Promise<Uint8Array | null>;
  backup?(): Promise<string | null>;
  quarantine?(): Promise<string | null>;
}

type Env = { storage: AiDbStorage };
const electronStorage = (): AiDbStorage => {
  const api = () => (typeof window !== "undefined" ? (window as any).electronAPI : undefined);
  const unwrap = async <T,>(p: Promise<any>): Promise<T> => { const r = await p; if (!r || !r.ok) throw new Error(r?.error?.message || "AI database storage failed"); return r.data as T; };
  return {
    load: () => unwrap(api().aidbLoad()),
    save: async (b) => { await unwrap(api().aidbSave(b)); },
    latestBackup: async () => (await unwrap<{ bytes: Uint8Array } | null>(api().aidbLatestBackup()))?.bytes ?? null,
    backup: async () => (await unwrap<{ path: string }>(api().aidbBackup())).path,
    quarantine: async () => (await unwrap<{ path: string | null }>(api().aidbQuarantine())).path,
  };
};

/** Browser-only `npm run dev` also needs durable Core/AI data between reloads. */
const browserStorage = (): AiDbStorage => ({
  load: async () => ({ bytes: await loadBrowserSqlite("ai"), recovered: "none" as const }),
  save: (bytes) => saveBrowserSqlite("ai", bytes),
  latestBackup: () => loadBrowserSqliteBackup("ai"),
  backup: () => backupBrowserSqlite("ai"),
  quarantine: () => quarantineBrowserSqlite("ai"),
});

const env: Env = { storage: undefined as unknown as AiDbStorage };
export function setAiDbStorage(s: AiDbStorage | null) { env.storage = s as AiDbStorage; resetAiDb(); }
const storage = () => {
  if (env.storage) return env.storage;
  const api = typeof window !== "undefined" ? (window as any).electronAPI : undefined;
  env.storage = typeof api?.aidbLoad === "function" && typeof api?.aidbSave === "function"
    ? electronStorage()
    : browserStorage();
  return env.storage;
};

let SQL: Awaited<ReturnType<typeof initSqlJs>> | null = null;
let saved: Database | null = null;
let temp: Database | null = null;
let opening: Promise<Database> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let txDepth = 0;
let transactionQueue: Promise<unknown> = Promise.resolve();
let dirty = false;
let saving: Promise<void> = Promise.resolve();
let aiDbResetting = false;
export const aiDbStatus = { recovered: "none" as "none" | "backup" | "fresh", quarantined: null as string | null, migratedFrom: null as number | null, lastSaveError: null as string | null };

async function sql() {
  if (SQL) return SQL;
  let wasmBinary: Uint8Array | undefined;
  try {
    if (typeof window !== "undefined" && (window as any).electronAPI?.loadWasm) wasmBinary = new Uint8Array(await (window as any).electronAPI.loadWasm());
  } catch { /* fall back to locateFile */ }
  const inBrowser = typeof window !== "undefined" && (typeof process === "undefined" || !(process as any).versions?.node);
  SQL = await initSqlJs(wasmBinary ? ({ wasmBinary } as any) : inBrowser ? { locateFile: (f: string) => `/${f}` } : undefined);
  return SQL;
}

function migrate(db: Database, fresh: boolean) {
  const cur = Number(db.exec("PRAGMA user_version")[0]?.values[0]?.[0] ?? 0);
  if (cur > SCHEMA_VERSION) throw new Error(`The AI database was created by a newer MARGYN (schema ${cur}). Update MARGYN to open it.`);
  if (cur === SCHEMA_VERSION) return;
  if (!fresh) aiDbStatus.migratedFrom = cur;
  for (const m of MIGRATIONS) {
    if (m.version <= cur) continue;
    db.run("BEGIN");
    try { m.up(db); db.run(`PRAGMA user_version = ${m.version}`); db.run("COMMIT"); }
    catch (e) { try { db.run("ROLLBACK"); } catch {} throw e; }
  }
}

const healthy = (db: Database) => {
  try { return String(db.exec("PRAGMA quick_check")[0]?.values[0]?.[0]) === "ok"; } catch { return false; }
};

async function openSaved(): Promise<Database> {
  const S = await sql();
  const st = storage();
  const r = await st.load();
  aiDbStatus.recovered = r.recovered;
  aiDbStatus.quarantined = r.quarantined ?? null;
  const tryOpen = (bytes: Uint8Array | null | undefined): Database | null => {
    if (!bytes) return null;
    try { const d = new S.Database(bytes); if (healthy(d)) return d; d.close(); } catch { /* corrupt */ }
    return null;
  };
  let db = tryOpen(r.bytes);
  if (!db && r.bytes) {
    // The main file can have a valid SQLite header but still fail quick_check.
    // Preserve it before recovery, then try the newest known-good backup.
    if (st.quarantine) {
      try { await st.quarantine(); }
      catch (error) {
        throw new Error(`The damaged AI database could not be preserved safely, so recovery stopped without overwriting it: ${error instanceof Error ? error.message : "quarantine failed"}`);
      }
    }
    db = tryOpen(await st.latestBackup?.().catch(() => null));
    aiDbStatus.recovered = db ? "backup" : "fresh";
  }
  const fresh = !db;
  if (!db) db = new S.Database();
  const needsMigration = !fresh && Number(db.exec("PRAGMA user_version")[0]?.values[0]?.[0] ?? 0) < SCHEMA_VERSION;
  if (needsMigration) await st.backup?.().catch(() => null); // safety copy before upgrading real data
  migrate(db, fresh);
  // Persist any recovery (including recovery from a logically corrupt file with
  // a valid header) so the next launch opens the repaired primary database.
  if (fresh || needsMigration || aiDbStatus.recovered !== "none") { saved = db; await flushAiDb(true); }
  return db;
}

export async function aiDb(scope: Scope = "saved"): Promise<Database> {
  if (aiDbResetting) throw new Error("AI data is being reset. Please wait for the application to reload.");
  if (scope === "temp") {
    if (!temp) { const S = await sql(); temp = new S.Database(); migrate(temp, true); }
    return temp;
  }
  if (saved) return saved;
  if (!opening) opening = openSaved().then((d) => (saved = d)).finally(() => { opening = null; });
  return opening;
}

export function markDirty(scope: Scope) {
  if (aiDbResetting) return;
  if (scope !== "saved" || txDepth > 0) { if (scope === "saved") dirty = true; return; }
  dirty = true;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { void flushAiDb(); }, 800);
}

/** write the saved database to disk now (serialised; never during a transaction) */
export function flushAiDb(force = false): Promise<void> {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (aiDbResetting) return saving;
  // A prior forced flush may have rejected. Recover the queue before appending
  // the next write, while preserving the rejection for the caller that made it.
  const nextSave = saving.catch(() => undefined).then(async () => {
    if (!saved || (!dirty && !force)) return;
    if (txDepth > 0) {
      saveTimer = setTimeout(() => { saveTimer = null; void flushAiDb(); }, 200);
      return;
    }
    dirty = false;
    try {
      await storage().save(saved.export());
      aiDbStatus.lastSaveError = null;
    } catch (e) {
      dirty = true;
      aiDbStatus.lastSaveError = e instanceof Error ? e.message : "save failed";
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("margyn-save-error", {
          detail: "MARGYN could not save AI data to the local database. Your latest change is still pending; check storage permissions and retry.",
        }));
      }
      // A force flush is used by user-visible Save, Import, Reset, and startup
      // paths. It must reject when the disk write failed, otherwise callers may
      // display success while the only current copy is still in memory.
      if (force) throw e;
      // Keep retrying a debounced write in the background. The user's data
      // remains dirty until a durable write succeeds.
      saveTimer = setTimeout(() => { saveTimer = null; void flushAiDb(); }, 2000);
    }
  });
  saving = nextSave;
  return nextSave;
}

/** all-or-nothing group of writes in one scope */
export function tx<T>(scope: Scope, fn: (db: Database) => T): Promise<T> {
  if (aiDbResetting) return Promise.reject(new Error("AI database writes are paused for Reset Data."));
  // sql.js exposes one mutable connection per scope. Do not treat an unrelated
  // concurrent transaction as a nested transaction: otherwise its writes can
  // be rolled back together with the first caller. Queue top-level transactions
  // and run each callback under its own BEGIN/COMMIT boundary.
  const task = transactionQueue.then(async () => {
    const db = await aiDb(scope);
    db.run("BEGIN");
    txDepth++;
    try {
      const result = fn(db);
      if (result && typeof (result as any).then === "function") {
        throw new Error("AI database transaction callbacks must be synchronous.");
      }
      db.run("COMMIT");
      txDepth--;
      markDirty(scope);
      return result;
    } catch (error) {
      try { db.run("ROLLBACK"); } catch { /* retain the original failure */ }
      txDepth--;
      throw error;
    }
  });
  transactionQueue = task.then(() => undefined, () => undefined);
  return task;
}

export async function queryAll(scope: Scope, sqlText: string, params: any[] = []): Promise<Record<string, any>[]> {
  const db = await aiDb(scope);
  const st = db.prepare(sqlText);
  try { st.bind(params); const rows: Record<string, any>[] = []; while (st.step()) rows.push(st.getAsObject() as Record<string, any>); return rows; }
  finally { st.free(); }
}
export async function run(scope: Scope, sqlText: string, params: any[] = []) {
  const db = await aiDb(scope);
  db.run(sqlText, params);
  markDirty(scope);
}

/** raw bytes of the saved database (for backups) */
export async function exportAiDbBytes(): Promise<Uint8Array> { return (await aiDb("saved")).export(); }

/** drop in-memory handles (tests; or after the file was replaced) */
export function resetAiDb() {
  aiDbResetting = false;
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try { saved?.close(); } catch {}
  try { temp?.close(); } catch {}
  saved = null; temp = null; opening = null; dirty = false; txDepth = 0;
  aiDbStatus.recovered = "none"; aiDbStatus.quarantined = null; aiDbStatus.migratedFrom = null; aiDbStatus.lastSaveError = null;
}
export async function prepareAiDbForReset(): Promise<void> {
  aiDbResetting = true;
  try {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    // Let any callback already using sql.js finish before closing the connection.
    await transactionQueue;
    await saving;
    if (txDepth !== 0) throw new Error("AI database still has an active transaction.");
    try { saved?.close(); } catch {}
    try { temp?.close(); } catch {}
    saved = null;
    temp = null;
    opening = null;
    dirty = false;
    txDepth = 0;
    aiDbStatus.recovered = "none";
    aiDbStatus.quarantined = null;
    aiDbStatus.migratedFrom = null;
    aiDbStatus.lastSaveError = null;
  } catch (error) {
    // The Settings workflow may not yet have received its prepared flag if
    // this function itself rejects. Never leave the AI DB permanently locked.
    aiDbResetting = false;
    throw error;
  }
}

export function resumeAiDbAfterResetFailure() {
  aiDbResetting = false;
}

export function clearTemp() { try { temp?.close(); } catch {} temp = null; }
export async function wipeSaved() { await tx("saved", (db) => { for (const t of ["ai_kv", "ai_templates", "ai_results", "ai_questions", "ai_attempts", "ai_conversations", "ai_messages", "ai_memory", "ai_usage", "ai_project_import_map"]) db.run(`DELETE FROM ${t}`); }); await flushAiDb(true); }
