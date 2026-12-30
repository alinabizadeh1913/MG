/**
 * Data access for the AI subsystem, on the INDEPENDENT AI database (see aiDb.ts).
 * Two scopes: "saved" (margyn_ai.db) and "temp" (in-memory, gone when MARGYN closes).
 * New items go to the scope chosen by the user's persistence settings; promoteToSaved()
 * moves an item from temp to saved when the user presses Save.
 */
import { aiDb, aiDbStatus, flushAiDb, markDirty, queryAll, run, tx, wipeSaved, clearTemp } from "./aiDb";
import type { Database } from "sql.js";
import type { QuizQuestion, AiSettings, AiSettingsPatch } from "@/ai/types";
import { DEFAULT_AI_SETTINGS } from "@/ai/types";
import { DEFAULT_PERSISTENCE, normalizePersistence, type Scope } from "@/ai/persistence";
import type { PromptTemplate } from "@/ai/templates";
import {
  listPersonalKeyMagazine as listEncryptedPersonalKeyMagazine,
  savePersonalKeyMagazine as saveEncryptedPersonalKeyMagazine,
  type PersonalKeyEntry,
} from "@/ai/client";
export type { PersonalKeyEntry } from "@/ai/client";

type Row = Record<string, any>;
const j = (v: unknown) => JSON.stringify(v ?? null);

/** Synchronous query helper for use inside an AI-DB transaction. Keeping all
 * SQL work in a transaction callback synchronous prevents unrelated renderer
 * writes from being accidentally included in or rolled back with that txn. */
function queryRowsInDb(db: Database, sqlText: string, params: any[] = []): Row[] {
  const stmt = db.prepare(sqlText);
  try {
    stmt.bind(params);
    const rows: Row[] = [];
    while (stmt.step()) rows.push(stmt.getAsObject() as Row);
    return rows;
  } finally {
    stmt.free();
  }
}

function insertRowsInDb(db: Database, table: string, rows: Row[], mode: "OR REPLACE" | "OR IGNORE" = "OR REPLACE") {
  for (const row of rows) {
    const columns = Object.keys(row);
    if (!columns.length) continue;
    db.run(
      `INSERT ${mode} INTO ${table} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`,
      columns.map((column) => row[column]),
    );
  }
}
const p = <T,>(v: any, d: T): T => { if (v == null || v === "") return d; try { return JSON.parse(v) as T; } catch { return d; } };
export const aiId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 9)}`;

/** ids created in the temp scope this session (so later reads/writes go to the right database) */
const tempIds = new Set<string>();
export const scopeOf = (id: string): Scope => (tempIds.has(id) ? "temp" : "saved");
const SCOPES: Scope[] = ["saved", "temp"];
const memSummaries = new Map<string, { text: string; upTo: number }>();

async function both(sql: string, params: any[] = []): Promise<(Row & { _scope: Scope })[]> {
  const out: (Row & { _scope: Scope })[] = [];
  for (const s of SCOPES) for (const r of await queryAll(s, sql, params)) out.push({ ...r, _scope: s });
  return out;
}
async function findScope(table: string, id: string): Promise<Scope | null> {
  const first = scopeOf(id);
  for (const s of [first, first === "saved" ? "temp" : "saved"] as Scope[])
    if ((await queryAll(s, `SELECT 1 FROM ${table} WHERE id = ? LIMIT 1`, [id])).length) return s;
  return null;
}

/* -------------------------------- settings -------------------------------- */

async function kvGet(key: string): Promise<string | null> {
  // Durable AI preferences take precedence over session-only leftovers from older builds.
  for (const s of ["saved", "temp"] as Scope[]) { const r = await queryAll(s, "SELECT value FROM ai_kv WHERE key = ?", [key]); if (r[0]) return r[0].value; }
  return null;
}
async function kvSet(key: string, value: string, scope: Scope) {
  await run(scope, "INSERT OR REPLACE INTO ai_kv (key,value,updated_at) VALUES (?,?,?)", [key, value, Date.now()]);
}

function resizeSavedDifficultyMix(total: number, current: Record<string, number>) {
  const levels = ["easy", "normal", "hard", "very_hard", "expert"] as const;
  const weights = levels.map((level) => Math.max(0, Math.min(40, Math.round(Number(current[level]) || 0))));
  const sum = weights.reduce((a, b) => a + b, 0);
  const source = sum > 0 ? weights : [0, 0, 0, 7, 3];
  const sourceSum = source.reduce((a, b) => a + b, 0) || 1;
  const raw = source.map((weight) => total * weight / sourceSum);
  const out = raw.map(Math.floor);
  const left = total - out.reduce((a, b) => a + b, 0);
  raw.map((value, i) => ({ i, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction)
    .slice(0, left)
    .forEach(({ i }) => { out[i] += 1; });
  return Object.fromEntries(levels.map((level, i) => [level, out[i]])) as Record<"easy" | "normal" | "hard" | "very_hard" | "expert", number>;
}

export async function loadAiSettings(): Promise<AiSettings> {
  const persistence = normalizePersistence(p((await queryAll("saved", "SELECT value FROM ai_kv WHERE key = 'ai.persistence'"))[0]?.value, DEFAULT_PERSISTENCE));
  const rest = p<Partial<AiSettings>>(await kvGet("ai.settings"), {});
  const lessonDefaults = { ...DEFAULT_AI_SETTINGS.lessonDefaults, ...(rest.lessonDefaults || {}) };
  const rawQuiz = (rest.quizDefaults || {}) as Partial<AiSettings["quizDefaults"]>;
  const questionCount = Math.max(1, Math.min(40, Math.round(Number(rawQuiz.questionCount) || DEFAULT_AI_SETTINGS.quizDefaults.questionCount)));
  const rawDist = rawQuiz.difficultyDistribution && typeof rawQuiz.difficultyDistribution === "object" ? rawQuiz.difficultyDistribution : DEFAULT_AI_SETTINGS.quizDefaults.difficultyDistribution;
  const difficultyDistribution = resizeSavedDifficultyMix(questionCount, rawDist as Record<string, number>);
  const quizDefaults = {
    ...DEFAULT_AI_SETTINGS.quizDefaults,
    ...rawQuiz,
    questionCount,
    difficultyDistribution,
    language: typeof rawQuiz.language === "string" ? rawQuiz.language : DEFAULT_AI_SETTINGS.quizDefaults.language,
    examStyle: typeof rawQuiz.examStyle === "string" ? rawQuiz.examStyle : "",
    showAnswers: rawQuiz.showAnswers === "immediately" ? "immediately" as const : "after_submit" as const,
    includeExplanations: rawQuiz.includeExplanations !== false,
  };
  const language = (typeof rest.language === "string" && rest.language.trim())
    ? rest.language.trim()
    : DEFAULT_AI_SETTINGS.language;
  return {
    ...DEFAULT_AI_SETTINGS, ...rest,
    language,
    // New global source-image preference is opt-in for existing and fresh databases.
    sendPageImages: rest.sendPageImages === true,
    providerAvailability: rest.providerAvailability && typeof rest.providerAvailability === "object"
      ? Object.fromEntries(Object.entries(rest.providerAvailability).filter(([id, value]) => !!id && typeof value === "boolean")) as Record<string, boolean>
      : {},
    providerPriority: Array.isArray(rest.providerPriority)
      ? rest.providerPriority.filter((id): id is string => typeof id === "string" && !!id)
      : [],
    billingMode: rest.billingMode === "PAID_ENABLED" ? "PAID_ENABLED" : "FREE_ONLY",
    models: rest.models && typeof rest.models === "object" ? rest.models : {},
    defaultTemplate: rest.defaultTemplate && typeof rest.defaultTemplate === "object" ? rest.defaultTemplate : {},
    lessonDefaults, quizDefaults, persistence,
    chatSearchEnabled: rest.chatSearchEnabled === true,
    chatSearchMode: rest.chatSearchMode === "external" ? "external" : (rest.chatSearchMode === "native" && rest.chatNativeSearchAcknowledged === true ? "native" : "auto"),
    chatNativeSearchAcknowledged: rest.chatNativeSearchAcknowledged === true,
    chatThinkingEnabled: rest.chatThinkingEnabled === true,
    chatReasoningEffort: rest.chatReasoningEffort === "low" || rest.chatReasoningEffort === "medium" || rest.chatReasoningEffort === "high" ? rest.chatReasoningEffort : "high",
  };
}
let settingsWriteQueue: Promise<unknown> = Promise.resolve();

function queueSettingsWrite<T>(operation: () => Promise<T>): Promise<T> {
  const result = settingsWriteQueue.then(operation, operation);
  // Keep the queue alive after a rejected write while still returning the
  // original rejection to the caller that initiated it.
  settingsWriteQueue = result.then(() => undefined, () => undefined);
  return result;
}

async function persistAiSettingsNow(s: AiSettings): Promise<void> {
  // AI workspace settings are always durable, irrespective of the retention policy for generated content.
  const { persistence, ...rest } = s;
  await tx("saved", (db) => {
    // Keep this write synchronous inside one serialized transaction. Multiple
    // renderer surfaces update this single settings record; splitting the two
    // keys across awaited operations could let another DB transaction observe
    // or roll back a half-written settings snapshot.
    const now = Date.now();
    db.run("INSERT OR REPLACE INTO ai_kv (key,value,updated_at) VALUES (?,?,?)", ["ai.persistence", j(persistence), now]);
    db.run("INSERT OR REPLACE INTO ai_kv (key,value,updated_at) VALUES (?,?,?)", ["ai.settings", j(rest), now]);
  });
  await flushAiDb(true);
  if (aiDbStatus.lastSaveError) {
    throw new Error(`Could not persist AI settings: ${aiDbStatus.lastSaveError}`);
  }
}

/**
 * Replace the complete AI settings snapshot. Kept for import/reset workflows;
 * ordinary UI controls should use updateAiSettings() so concurrent edits do
 * not overwrite each other's fields.
 */
export function saveAiSettings(s: AiSettings): Promise<void> {
  return queueSettingsWrite(() => persistAiSettingsNow(s));
}

function mergeSettingsRecord<T extends Record<string, any>>(current: T | undefined, patch: Partial<T> | undefined): T {
  const next = { ...(current || {} as T) } as T;
  if (!patch || typeof patch !== "object") return next;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete (next as Record<string, unknown>)[key];
    else (next as Record<string, unknown>)[key] = value;
  }
  return next;
}

/**
 * Atomically merge a partial settings update with the latest durable value.
 * Record-shaped settings (models, provider availability, defaults) merge by
 * key, so a stale component snapshot cannot erase a model saved by another
 * screen. All updates are serialised through one write queue.
 */
export function updateAiSettings(patch: AiSettingsPatch): Promise<AiSettings> {
  return queueSettingsWrite(async () => {
    const current = await loadAiSettings();
    const next = { ...current, ...patch } as AiSettings;
    if (patch.models) next.models = mergeSettingsRecord(current.models, patch.models);
    if (patch.providerAvailability) next.providerAvailability = mergeSettingsRecord(current.providerAvailability, patch.providerAvailability);
    if (patch.defaultTemplate) next.defaultTemplate = mergeSettingsRecord(current.defaultTemplate, patch.defaultTemplate);
    if (patch.lessonDefaults) next.lessonDefaults = { ...current.lessonDefaults, ...patch.lessonDefaults };
    if (patch.quizDefaults) {
      const difficultyDistribution = patch.quizDefaults.difficultyDistribution
        ? {
            ...current.quizDefaults.difficultyDistribution,
            ...patch.quizDefaults.difficultyDistribution,
          } as AiSettings["quizDefaults"]["difficultyDistribution"]
        : current.quizDefaults.difficultyDistribution;
      next.quizDefaults = {
        ...current.quizDefaults,
        ...patch.quizDefaults,
        difficultyDistribution,
      };
    }
    if (patch.persistence) {
      next.persistence = {
        ...current.persistence,
        ...patch.persistence,
        overrides: { ...current.persistence.overrides, ...(patch.persistence.overrides || {}) },
      };
    }
    await persistAiSettingsNow(next);
    return next;
  });
}

/** Safe, non-secret API-key labels and assignment metadata are mirrored in the
 * independent AI SQLite database. Actual API key values remain in Electron's
 * OS-encrypted credential vault and are never stored in SQLite. */
export async function saveApiKeyVaultMetadata(rows: Array<{ id: string; name: string; providerId: string; baseUrl?: string; createdAt?: number; persisted?: boolean; usable?: boolean; assignments?: string[] }>) {
  const safeRows = rows.map((r) => ({
    id: String(r.id), name: String(r.name), providerId: String(r.providerId),
    baseUrl: String(r.baseUrl || ""), createdAt: Number(r.createdAt || 0),
    persisted: !!r.persisted, usable: !!r.usable, assignments: Array.isArray(r.assignments) ? r.assignments.map(String) : [],
  }));
  await kvSet("ai.api-key-vault.metadata", j(safeRows), "saved");
  await flushAiDb(true);
}

/**
 * Personal API-key magazine. Secret material is stored only in Electron's
 * OS-encrypted safeStorage vault. Existing plaintext entries in the AI DB are
 * migrated on first load, then removed from the live database and its backups.
 * The decrypted values are returned to the trusted UI so the existing
 * view/copy/edit workflow remains unchanged.
 */
const PERSONAL_MAGAZINE_LEGACY_KEY = "ai.personal-key-magazine";
const PERSONAL_MAGAZINE_SCRUB_STATE_KEY = "ai.personal-key-magazine.backup-scrub-state";

export async function loadPersonalKeyMagazine(): Promise<PersonalKeyEntry[]> {
  const legacyRows = p<PersonalKeyEntry[]>(await kvGet(PERSONAL_MAGAZINE_LEGACY_KEY), []);
  const secure = await listEncryptedPersonalKeyMagazine();
  let rows = Array.isArray(secure.entries) ? secure.entries : [];

  if (Array.isArray(legacyRows) && legacyRows.length) {
    // Merge by stable ID, preferring already-encrypted records if a previous
    // migration was interrupted after the vault write but before DB cleanup.
    const merged = new Map<string, PersonalKeyEntry>();
    for (const row of legacyRows) {
      if (row && typeof row === "object" && typeof row.id === "string") merged.set(row.id, row);
    }
    for (const row of rows) merged.set(row.id, row);
    rows = Array.from(merged.values());
    await saveEncryptedPersonalKeyMagazine(rows);
    await clearLegacyPersonalKeyMagazine(true);
    rows = (await listEncryptedPersonalKeyMagazine()).entries;
  } else if (await kvGet(PERSONAL_MAGAZINE_SCRUB_STATE_KEY) === "pending") {
    // Retry backup cleanup after an interrupted migration or a filesystem error.
    await scrubLegacyPersonalKeyBackups();
  }
  return rows.map((r) => ({
    id: String(r.id),
    label: String(r.label || "").slice(0, 120),
    company: String(r.company || "Other").slice(0, 80),
    apiKey: String(r.apiKey || ""),
    baseUrl: r.baseUrl ? String(r.baseUrl).slice(0, 400) : "",
    note: r.note ? String(r.note).slice(0, 500) : "",
    createdAt: Number(r.createdAt) || Date.now(),
    updatedAt: Number(r.updatedAt) || Number(r.createdAt) || Date.now(),
  }));
}

async function clearLegacyPersonalKeyMagazine(scrubBackups = false) {
  // Overwrite both persistence scopes so an older temporary database value
  // cannot resurface after the saved-scope tombstone is removed or restored.
  await kvSet(PERSONAL_MAGAZINE_LEGACY_KEY, "[]", "saved");
  await kvSet(PERSONAL_MAGAZINE_LEGACY_KEY, "[]", "temp");
  if (scrubBackups) await kvSet(PERSONAL_MAGAZINE_SCRUB_STATE_KEY, "pending", "saved");
  await flushAiDb(true);
  if (aiDbStatus.lastSaveError) throw new Error(`Could not persist the API key migration safely: ${aiDbStatus.lastSaveError}`);
  if (scrubBackups) await scrubLegacyPersonalKeyBackups();
}

async function scrubLegacyPersonalKeyBackups() {
  const bridge = typeof window !== "undefined" ? window.electronAPI : undefined;
  if (!bridge?.scrubAiDbBackups) throw new Error("Could not securely clean old AI database backups. The encrypted keys were migrated, but legacy backup cleanup must be retried.");
  const result = await bridge.scrubAiDbBackups() as { ok?: boolean; data?: unknown; error?: { message?: string } } | undefined;
  if (!result || result.ok !== true) {
    throw new Error(result?.error?.message || "Could not securely clean old AI database backups. The encrypted keys were migrated; backup cleanup will be retried next time.");
  }
  await kvSet(PERSONAL_MAGAZINE_SCRUB_STATE_KEY, "done", "saved");
  await flushAiDb(true);
  if (aiDbStatus.lastSaveError) throw new Error(`Backup cleanup completed, but its status could not be saved: ${aiDbStatus.lastSaveError}`);
}

export async function savePersonalKeyMagazine(entries: PersonalKeyEntry[]) {
  const safe = (Array.isArray(entries) ? entries : []).map((r) => ({
    id: String(r.id || aiId("pkm")),
    label: String(r.label || "").slice(0, 120),
    company: String(r.company || "Other").slice(0, 80),
    apiKey: String(r.apiKey || "").trim(),
    baseUrl: r.baseUrl ? String(r.baseUrl).slice(0, 400) : "",
    note: r.note ? String(r.note).slice(0, 500) : "",
    createdAt: Number(r.createdAt) || Date.now(),
    updatedAt: Number(r.updatedAt) || Date.now(),
  }));
  await saveEncryptedPersonalKeyMagazine(safe);
  await clearLegacyPersonalKeyMagazine(false);
}

/* -------------------------------- templates -------------------------------- */

const toTemplate = (r: Row): PromptTemplate => ({
  id: r.id, kind: r.kind, name: r.name, description: r.description, category: r.category,
  body: r.body, builtin: false, createdAt: r.created_at, updatedAt: r.updated_at,
});
export async function listTemplates(kind: "lesson" | "quiz"): Promise<PromptTemplate[]> {
  const rows = await both("SELECT * FROM ai_templates WHERE kind = ?", [kind]);
  return rows.map(toTemplate).sort((a, b) => a.name.localeCompare(b.name));
}
export async function saveTemplate(t: Omit<PromptTemplate, "builtin" | "createdAt" | "updatedAt"> & { createdAt?: number }, scope: Scope = "saved"): Promise<PromptTemplate> {
  const now = Date.now();
  const id = t.id || aiId("tpl");
  const where = t.id ? await findScope("ai_templates", id) : null;
  if (where) {
    const old = (await queryAll(where, "SELECT created_at FROM ai_templates WHERE id=?", [id]))[0];
    await run(where, "UPDATE ai_templates SET name=?, description=?, category=?, body=?, updated_at=? WHERE id=?", [t.name, t.description, t.category, t.body, now, id]);
    return { ...t, id, builtin: false, createdAt: old.created_at, updatedAt: now } as PromptTemplate;
  }
  await run(scope, "INSERT INTO ai_templates (id,kind,name,description,category,body,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)", [id, t.kind, t.name, t.description, t.category, t.body, t.createdAt ?? now, now]);
  if (scope === "temp") tempIds.add(id);
  return { ...t, id, builtin: false, createdAt: now, updatedAt: now } as PromptTemplate;
}
export async function deleteTemplate(id: string) {
  for (const s of SCOPES) await run(s, "DELETE FROM ai_templates WHERE id = ?", [id]);
  tempIds.delete(id);
}

/* -------------------------------- results -------------------------------- */

export interface AiResultRow {
  id: string; kind: "lesson" | "quiz"; title: string; filePath: string | null; fileName: string | null;
  pages: number[]; provider: string | null; model: string | null; settings: any; content: string | null;
  meta: any; groupId: string | null; anchorPage: number | null; createdAt: number; updatedAt: number;
}
const toResult = (r: Row): AiResultRow => ({
  id: r.id, kind: r.kind, title: r.title, filePath: r.file_path, fileName: r.file_name,
  pages: p<number[]>(r.pages, []), provider: r.provider, model: r.model, settings: p(r.settings, {}),
  content: r.content ?? null, meta: p(r.meta, {}), groupId: r.group_id, anchorPage: r.anchor_page == null ? null : Number(r.anchor_page), createdAt: r.created_at, updatedAt: r.updated_at,
});
export type NewResult = Omit<AiResultRow, "id" | "createdAt" | "updatedAt" | "anchorPage"> & { id?: string };

function readAnchorPage(meta: unknown): number | null {
  const page = Number((meta as { anchorPage?: unknown } | null)?.anchorPage);
  return Number.isSafeInteger(page) && page > 0 ? page : null;
}
function ownerPage(meta: unknown, pages: unknown, filePath: string | null): number | null {
  if (!filePath) return null;
  const explicit = readAnchorPage(meta);
  if (explicit != null) return explicit;
  const list = Array.isArray(pages) ? pages.map(Number) : [];
  return list.filter((page) => Number.isSafeInteger(page) && page > 0).sort((a, b) => a - b)[0] ?? null;
}

export async function createResult(r: NewResult, scope: Scope = "saved", options: { durable?: boolean } = {}): Promise<AiResultRow> {
  const now = Date.now();
  const id = r.id || aiId(r.kind === "lesson" ? "les" : "qz");
  const anchorPage = ownerPage(r.meta, r.pages, r.filePath);
  await run(scope, "INSERT INTO ai_results (id,kind,title,file_path,file_name,pages,provider,model,settings,content,meta,group_id,anchor_page,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [id, r.kind, r.title, r.filePath, r.fileName, j(r.pages), r.provider, r.model, j(r.settings), r.content, j(r.meta), r.groupId ?? null, anchorPage, now, now]);
  if (scope === "temp") tempIds.add(id);
  // External imports opt into an immediate disk flush. Other generation flows
  // keep the normal debounced write path to avoid unnecessary storage churn.
  if (scope === "saved" && options.durable === true) await flushAiDb(true);
  return { ...r, id, anchorPage, createdAt: now, updatedAt: now };
}
/** Atomically persist an externally imported Quiz and all of its questions. */
export async function createResultWithQuestions(r: NewResult, qs: QuizQuestion[], scope: Scope = "saved", options: { durable?: boolean } = {}): Promise<AiResultRow> {
  if (r.kind !== "quiz") throw new Error("Question sets can only be attached to a Quiz result.");
  if (!Array.isArray(qs) || qs.length < 1 || qs.length > 100) throw new Error("A Quiz import must contain 1–100 validated questions.");
  const now = Date.now();
  const id = r.id || aiId("qz");
  const anchorPage = ownerPage(r.meta, r.pages, r.filePath);
  // Question IDs coming from clipboard parsing are transient. Re-key every
  // question at persistence time so repeated/rapid imports of identical Quiz
  // content always create independent rows without primary-key collisions.
  const storedQuestions = qs.map((question) => ({ ...question, id: aiId("q") }));
  await tx(scope, (db) => {
    db.run("INSERT INTO ai_results (id,kind,title,file_path,file_name,pages,provider,model,settings,content,meta,group_id,anchor_page,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [id, r.kind, r.title, r.filePath, r.fileName, j(r.pages), r.provider, r.model, j(r.settings), r.content, j(r.meta), r.groupId ?? null, anchorPage, now, now]);
    let index = 0;
    for (const q of storedQuestions) {
      db.run("INSERT INTO ai_questions (id,result_id,idx,type,format,difficulty,prompt,choices,correct,tf,answer,key_points,explanation,source_pages,evidence,flags) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [q.id, id, index++, q.type, q.format, q.difficulty, q.prompt, q.choices ? j(q.choices) : null, q.correct ? j(q.correct) : null, q.tf == null ? null : q.tf ? 1 : 0, q.answer ?? null, q.keyPoints ? j(q.keyPoints) : null, q.explanation, j(q.sourcePages), q.evidence ?? null, j(q.flags)]);
    }
  });
  if (scope === "temp") tempIds.add(id);
  // External imports request a durable flush after the result + questions commit.
  if (scope === "saved" && options.durable === true) await flushAiDb(true);
  return { ...r, id, anchorPage, createdAt: now, updatedAt: now };
}


export async function updateResult(id: string, patch: Partial<Pick<AiResultRow, "title" | "content" | "meta" | "settings" | "pages">>) {
  const sets: string[] = [], vals: any[] = [];
  if (patch.title !== undefined) { sets.push("title=?"); vals.push(patch.title); }
  if (patch.content !== undefined) { sets.push("content=?"); vals.push(patch.content); }
  if (patch.meta !== undefined) { sets.push("meta=?"); vals.push(j(patch.meta)); sets.push("anchor_page=?"); vals.push(readAnchorPage(patch.meta)); }
  if (patch.settings !== undefined) { sets.push("settings=?"); vals.push(j(patch.settings)); }
  if (patch.pages !== undefined) { sets.push("pages=?"); vals.push(j(patch.pages)); }
  if (!sets.length) return;
  sets.push("updated_at=?"); vals.push(Date.now());
  const s = (await findScope("ai_results", id)) ?? "saved";
  await run(s, `UPDATE ai_results SET ${sets.join(",")} WHERE id=?`, [...vals, id]);
}
export async function getResult(id: string): Promise<(AiResultRow & { scope: Scope }) | null> {
  const s = await findScope("ai_results", id);
  if (!s) return null;
  const r = (await queryAll(s, "SELECT * FROM ai_results WHERE id = ?", [id]))[0];
  return { ...toResult(r), scope: s };
}

/**
 * Latest lesson/quiz owned by a concrete (filePath, pageNumber) pair.
 * Owner page is anchor_page (or legacy meta.anchorPage). Source-page ranges
 * are provenance only and never make a result appear on other pages.
 * Returns null when the page has no generated content of that kind.
 */
export async function getLatestResultForPage(
  filePath: string | null | undefined,
  pageNumber: number,
  kind: "lesson" | "quiz",
): Promise<(AiResultRow & { scope: Scope }) | null> {
  if (!filePath || !Number.isSafeInteger(pageNumber) || pageNumber < 1) return null;
  const summaries = await listResults({ filePath, pageNumber, kind, limit: 1, offset: 0 });
  if (!summaries.length) return null;
  return getResult(summaries[0].id);
}

export interface ResultSummary extends Omit<AiResultRow, "content" | "settings"> {
  contentChars: number; questionCount: number; attemptCount: number; tempAttemptCount: number; bestScore: number | null; scope: Scope; saveAllowed: boolean;
}
export async function listResults(opt: { filePath?: string; pageNumber?: number; kind?: "lesson" | "quiz"; q?: string; limit?: number; offset?: number } = {}): Promise<ResultSummary[]> {
  // A page-scoped query must always be tied to a concrete document. Never leak
  // global/other-document results into a page-specific Saved view.
  if (opt.pageNumber != null && !opt.filePath) return [];
  const where: string[] = [], params: any[] = [];
  if (opt.filePath) { where.push("r.file_path = ?"); params.push(opt.filePath); }
  if (opt.kind) { where.push("r.kind = ?"); params.push(opt.kind); }
  // Page-scoped queries use the indexed owner page. NULL rows are legacy data
  // and are filtered by their stored metadata/pages below.
  if (opt.pageNumber != null) { where.push("(r.anchor_page = ? OR r.anchor_page IS NULL)"); params.push(opt.pageNumber); }
  if (opt.q && opt.q.trim()) {
    const like = `%${opt.q.trim().replace(/[%_\\]/g, (m) => "\\" + m)}%`;
    where.push("(r.title LIKE ? ESCAPE '\\' OR r.content LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM ai_questions q WHERE q.result_id = r.id AND q.prompt LIKE ? ESCAPE '\\'))");
    params.push(like, like, like);
  }
  const lim = Math.min(opt.limit ?? 50, 200), off = Math.max(0, opt.offset ?? 0);
  const rows = await both(
    `SELECT r.id,r.kind,r.title,r.file_path,r.file_name,r.pages,r.provider,r.model,r.meta,r.settings,r.group_id,r.anchor_page,r.created_at,r.updated_at,
            LENGTH(COALESCE(r.content,'')) AS content_chars,
            (SELECT COUNT(*) FROM ai_questions q WHERE q.result_id=r.id) AS qn
     FROM ai_results r ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY r.updated_at DESC`, params);
  rows.sort((a, b) => b.updated_at - a.updated_at);
  const matchingRows = opt.pageNumber == null ? rows : rows.filter((r) => {
    const meta = p<Record<string, unknown>>(r.meta, {});
    const anchorPage = Number(r.anchor_page ?? meta.anchorPage);
    // Each record has exactly one owner page. Source-page ranges are provenance
    // only; unassignable legacy records stay out of page-scoped views.
    return Number.isSafeInteger(anchorPage) && anchorPage > 0 && anchorPage === opt.pageNumber;
  });
  const page = matchingRows.slice(off, off + lim);
  const out: ResultSummary[] = [];
  for (const r of page) {
    const at = await both("SELECT COUNT(*) AS n, MAX(score) AS best FROM ai_attempts WHERE result_id = ? AND finished_at IS NOT NULL", [r.id]);
    const n = at.reduce((a, x) => a + (x.n || 0), 0);
    const tempAt = (await queryAll("temp", "SELECT COUNT(*) AS n FROM ai_attempts WHERE result_id = ?", [r.id]))[0]?.n || 0;
    const best = at.reduce<number | null>((a, x) => (x.best != null && (a == null || x.best > a) ? x.best : a), null);
    const settings = p<Record<string, any>>(r.settings, {});
    out.push({ id: r.id, kind: r.kind, title: r.title, filePath: r.file_path, fileName: r.file_name, pages: p<number[]>(r.pages, []), provider: r.provider, model: r.model,
      meta: p(r.meta, {}), groupId: r.group_id, anchorPage: r.anchor_page == null ? readAnchorPage(p(r.meta, {})) : Number(r.anchor_page), createdAt: r.created_at, updatedAt: r.updated_at, contentChars: r.content_chars, questionCount: r.qn, attemptCount: n, tempAttemptCount: tempAt, bestScore: best, scope: r._scope, saveAllowed: settings.saveEnabled !== false });
  }
  return out;
}
/** Delete one or more Lesson/Quiz records and every dependent row in one transaction per scope. */
export async function deleteResults(ids: string[], options: { durable?: boolean } = {}): Promise<number> {
  const uniqueIds = [...new Set(ids.filter((id): id is string => typeof id === "string" && !!id.trim()))];
  if (!uniqueIds.length) return 0;

  for (const scope of SCOPES) await tx(scope, (db) => {
    for (const id of uniqueIds) {
      db.run("DELETE FROM ai_messages WHERE conversation_id IN (SELECT id FROM ai_conversations WHERE result_id = ?)", [id]);
      db.run("DELETE FROM ai_conversations WHERE result_id = ?", [id]);
      db.run("DELETE FROM ai_attempts WHERE result_id = ?", [id]);
      db.run("DELETE FROM ai_questions WHERE result_id = ?", [id]);
      db.run("DELETE FROM ai_results WHERE id = ?", [id]);
      db.run("DELETE FROM ai_project_import_map WHERE entity_kind = 'result' AND target_id = ?", [id]);
    }
  });
  for (const id of uniqueIds) tempIds.delete(id);
  if (options.durable) await flushAiDb(true);
  return uniqueIds.length;
}

export async function deleteResult(id: string) {
  await deleteResults([id], { durable: true });
}

/**
 * Permanently delete every Lesson and Quiz owned by one page in one document.
 * The document path is mandatory so identically numbered pages in other
 * documents/projects can never be affected. Legacy rows without anchor_page
 * are resolved with the same owner-page fallback used by the Saved index.
 */
export async function deleteResultsForPage(filePath: string, pageNumber: number): Promise<string[]> {
  if (typeof filePath !== "string" || !filePath.trim() || !Number.isSafeInteger(pageNumber) || pageNumber < 1) {
    throw new Error("A valid document and page are required to clear Saved content.");
  }

  const ids: string[] = [];
  for (const scope of SCOPES) {
    const rows = await queryAll(scope,
      "SELECT id, anchor_page, meta, pages FROM ai_results WHERE file_path = ?",
      [filePath]);
    for (const row of rows) {
      const meta = p<Record<string, unknown>>(row.meta, {});
      const indexedPage = row.anchor_page == null ? readAnchorPage(meta) : Number(row.anchor_page);
      const fallbackPages = p<number[]>(row.pages, []);
      const page = indexedPage != null && Number.isSafeInteger(indexedPage) && indexedPage > 0
        ? indexedPage
        : fallbackPages.map(Number).filter((value) => Number.isSafeInteger(value) && value > 0).sort((a, b) => a - b)[0] ?? null;
      if (page === pageNumber) ids.push(String(row.id));
    }
  }
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length) await deleteResults(uniqueIds, { durable: true });
  else await flushAiDb(true);
  return uniqueIds;
}

/** Move a temporary lesson/quiz/chat (with everything attached to it) into the saved database. */
export async function promoteToSaved(id: string, options: { includeAttempts?: boolean } = {}): Promise<boolean> {
  if (!tempIds.has(id)) return false;

  // Read the temporary snapshot before opening the saved-database transaction.
  // The target transaction itself then contains only synchronous SQL writes.
  const [results, questions, attempts, directConversations, relatedConversations] = await Promise.all([
    queryAll("temp", "SELECT * FROM ai_results WHERE id = ?", [id]),
    queryAll("temp", "SELECT * FROM ai_questions WHERE result_id = ?", [id]),
    options.includeAttempts === false ? Promise.resolve([] as Row[]) : queryAll("temp", "SELECT * FROM ai_attempts WHERE result_id = ?", [id]),
    queryAll("temp", "SELECT * FROM ai_conversations WHERE id = ?", [id]),
    queryAll("temp", "SELECT * FROM ai_conversations WHERE result_id = ?", [id]),
  ]);
  const conversations = [...directConversations, ...relatedConversations];
  const conversationIds = [...new Set([id, ...conversations.map((row) => String(row.id))])];
  const messageGroups = await Promise.all(conversationIds.map(async (conversationId) => ({
    conversationId,
    rows: await queryAll("temp", "SELECT * FROM ai_messages WHERE conversation_id = ?", [conversationId]),
  })));

  await tx("saved", (db) => {
    insertRowsInDb(db, "ai_results", results);
    insertRowsInDb(db, "ai_questions", questions);
    insertRowsInDb(db, "ai_attempts", attempts);
    insertRowsInDb(db, "ai_conversations", conversations);
    for (const group of messageGroups) insertRowsInDb(db, "ai_messages", group.rows);
  });

  await tx("temp", (db) => {
    for (const conversationId of conversationIds) db.run("DELETE FROM ai_messages WHERE conversation_id = ?", [conversationId]);
    db.run("DELETE FROM ai_conversations WHERE result_id = ? OR id = ?", [id, id]);
    if (options.includeAttempts !== false) db.run("DELETE FROM ai_attempts WHERE result_id = ?", [id]);
    db.run("DELETE FROM ai_questions WHERE result_id = ?", [id]);
    db.run("DELETE FROM ai_results WHERE id = ?", [id]);
  });

  for (const conversationId of conversationIds) {
    tempIds.delete(conversationId);
    memSummaries.delete(conversationId);
  }
  tempIds.delete(id);
  await flushAiDb(true);
  return true;
}

/** Move temporary quiz attempts for an already-saved quiz into the durable AI database. */
export async function promoteAttemptsToSaved(resultId: string): Promise<number> {
  const rows = await queryAll("temp", "SELECT * FROM ai_attempts WHERE result_id = ?", [resultId]);
  if (!rows.length) return 0;
  await tx("saved", (db) => insertRowsInDb(db, "ai_attempts", rows));
  await tx("temp", (db) => db.run("DELETE FROM ai_attempts WHERE result_id = ?", [resultId]));
  await flushAiDb(true);
  return rows.length;
}

/* -------------------------------- questions -------------------------------- */

const toQuestion = (r: Row): QuizQuestion => ({
  id: r.id, type: r.type, format: r.format, difficulty: r.difficulty, prompt: r.prompt,
  choices: p<string[] | undefined>(r.choices, undefined), correct: p<number[] | undefined>(r.correct, undefined),
  tf: r.tf == null ? undefined : !!r.tf, answer: r.answer ?? undefined, keyPoints: p<string[] | undefined>(r.key_points, undefined),
  explanation: r.explanation, sourcePages: p<number[]>(r.source_pages, []), evidence: r.evidence ?? undefined, flags: p<string[]>(r.flags, []),
});
export async function addQuestions(resultId: string, qs: QuizQuestion[]) {
  if (!qs.length) return;
  const s = (await findScope("ai_results", resultId)) ?? "saved";
  await tx(s, (db) => {
    let i = Number(queryRowsInDb(db, "SELECT COALESCE(MAX(idx),-1) AS m FROM ai_questions WHERE result_id = ?", [resultId])[0]?.m ?? -1) + 1;
    for (const q of qs)
      db.run("INSERT OR REPLACE INTO ai_questions (id,result_id,idx,type,format,difficulty,prompt,choices,correct,tf,answer,key_points,explanation,source_pages,evidence,flags) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [q.id, resultId, i++, q.type, q.format, q.difficulty, q.prompt, q.choices ? j(q.choices) : null, q.correct ? j(q.correct) : null, q.tf == null ? null : q.tf ? 1 : 0, q.answer ?? null, q.keyPoints ? j(q.keyPoints) : null, q.explanation, j(q.sourcePages), q.evidence ?? null, j(q.flags)]);
    db.run("UPDATE ai_results SET updated_at = ? WHERE id = ?", [Date.now(), resultId]);
  });
}
export async function getQuestions(resultId: string): Promise<QuizQuestion[]> {
  const s = (await findScope("ai_results", resultId)) ?? "saved";
  return (await queryAll(s, "SELECT * FROM ai_questions WHERE result_id = ? ORDER BY idx", [resultId])).map(toQuestion);
}
export async function deleteQuestion(id: string) { for (const s of SCOPES) await run(s, "DELETE FROM ai_questions WHERE id = ?", [id]); }
export async function updateQuestion(id: string, q: Partial<Pick<QuizQuestion, "prompt" | "explanation" | "answer">>) {
  const sets: string[] = [], vals: any[] = [];
  if (q.prompt !== undefined) { sets.push("prompt=?"); vals.push(q.prompt); }
  if (q.explanation !== undefined) { sets.push("explanation=?"); vals.push(q.explanation); }
  if (q.answer !== undefined) { sets.push("answer=?"); vals.push(q.answer); }
  if (!sets.length) return;
  for (const s of SCOPES) await run(s, `UPDATE ai_questions SET ${sets.join(",")} WHERE id=?`, [...vals, id]);
}

/* -------------------------------- attempts -------------------------------- */

export interface AttemptRow {
  id: string; resultId: string; answers: Record<string, unknown>; marked: string[]; score: number | null;
  correct: number | null; total: number | null; durationMs: number | null; startedAt: number; finishedAt: number | null;
  scorePenalty?: number | null;
}
const toAttempt = (r: Row): AttemptRow => ({ id: r.id, resultId: r.result_id, answers: p(r.answers, {}), marked: p(r.marked, []), score: r.score, scorePenalty: r.score_penalty ?? null, correct: r.correct, total: r.total, durationMs: r.duration_ms, startedAt: r.started_at, finishedAt: r.finished_at });
export async function saveAttempt(a: AttemptRow, scope: Scope = "saved") {
  const other: Scope = scope === "saved" ? "temp" : "saved";
  await run(other, "DELETE FROM ai_attempts WHERE id = ?", [a.id]); // an attempt lives in exactly one database
  await run(scope, "INSERT OR REPLACE INTO ai_attempts (id,result_id,answers,marked,score,score_penalty,correct,total,duration_ms,started_at,finished_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    [a.id, a.resultId, j(a.answers), j(a.marked), a.score, a.scorePenalty ?? null, a.correct, a.total, a.durationMs, a.startedAt, a.finishedAt]);
}
export async function listAttempts(resultId: string, limit = 30): Promise<AttemptRow[]> {
  return (await both("SELECT * FROM ai_attempts WHERE result_id = ?", [resultId])).sort((a, b) => b.started_at - a.started_at).slice(0, limit).map(toAttempt);
}
export async function getUnfinishedAttempt(resultId: string): Promise<AttemptRow | null> {
  const r = (await both("SELECT * FROM ai_attempts WHERE result_id = ? AND finished_at IS NULL", [resultId])).sort((a, b) => b.started_at - a.started_at)[0];
  return r ? toAttempt(r) : null;
}

/* ------------------------------ conversations ------------------------------ */

/** App-level free chats (no Margyn project open). Stored in margyn_ai.db, never in the core DB. */
export const GLOBAL_CHAT_WORKSPACE = "global";

/** Stable workspace id for free chats. Project chats use `project:<normalized path>`. */
export function chatWorkspaceId(projectPath: string | null | undefined): string {
  const raw = (projectPath || "").trim();
  if (!raw) return GLOBAL_CHAT_WORKSPACE;
  return `project:${raw.replace(/\\/g, "/").toLowerCase()}`;
}

export interface ConversationRow {
  id: string; kind: "result" | "chat"; resultId: string | null; filePath: string | null; title: string; pinned: boolean;
  provider: string | null; model: string | null; summary: string; summaryUpto: number; context: any;
  /** "global" or "project:<path>" — free chats only; result follow-ups stay "global". */
  workspace: string;
  createdAt: number; updatedAt: number; scope: Scope;
}
const toConv = (r: Row, scope: Scope): ConversationRow => {
  const m = memSummaries.get(r.id);
  return { id: r.id, kind: r.kind, resultId: r.result_id, filePath: r.file_path, title: r.title, pinned: !!r.pinned, provider: r.provider, model: r.model,
    summary: m ? m.text : r.summary, summaryUpto: m ? m.upTo : r.summary_upto, context: p(r.context, {}),
    workspace: String(r.workspace || GLOBAL_CHAT_WORKSPACE), createdAt: r.created_at, updatedAt: r.updated_at, scope };
};

export async function createChat(c: { title?: string; filePath?: string | null; provider?: string | null; model?: string | null; context?: any; workspace?: string }, scope: Scope): Promise<ConversationRow> {
  const id = aiId("chat"), now = Date.now();
  const workspace = (c.workspace && c.workspace.trim()) || GLOBAL_CHAT_WORKSPACE;
  await run(scope, "INSERT INTO ai_conversations (id,kind,result_id,file_path,title,pinned,provider,model,summary,summary_upto,context,workspace,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [id, "chat", null, c.filePath ?? null, c.title ?? "", 0, c.provider ?? null, c.model ?? null, "", -1, j(c.context ?? {}), workspace, now, now]);
  if (scope === "temp") tempIds.add(id);
  return toConv((await queryAll(scope, "SELECT * FROM ai_conversations WHERE id = ?", [id]))[0], scope);
}
export async function getOrCreateConversation(resultId: string, filePath: string | null): Promise<ConversationRow> {
  const s = (await findScope("ai_results", resultId)) ?? "saved";
  const r = (await queryAll(s, "SELECT * FROM ai_conversations WHERE result_id = ? ORDER BY created_at LIMIT 1", [resultId]))[0];
  if (r) return toConv(r, s);
  const id = aiId("conv"), now = Date.now();
  await run(s, "INSERT INTO ai_conversations (id,kind,result_id,file_path,title,pinned,summary,summary_upto,context,workspace,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", [id, "result", resultId, filePath, "", 0, "", -1, "{}", GLOBAL_CHAT_WORKSPACE, now, now]);
  if (s === "temp") tempIds.add(id);
  return toConv((await queryAll(s, "SELECT * FROM ai_conversations WHERE id = ?", [id]))[0], s);
}
export async function getConversation(id: string): Promise<ConversationRow | null> {
  const s = await findScope("ai_conversations", id);
  if (!s) return null;
  return toConv((await queryAll(s, "SELECT * FROM ai_conversations WHERE id = ?", [id]))[0], s);
}
export async function listChats(opt: { q?: string; limit?: number; workspace?: string } = {}): Promise<(ConversationRow & { preview: string })[]> {
  const params: any[] = [];
  // Always scope free chats to one workspace so global and project lists never mix.
  const workspace = (opt.workspace && opt.workspace.trim()) || GLOBAL_CHAT_WORKSPACE;
  let where = "c.kind = 'chat' AND c.workspace = ?";
  params.push(workspace);
  if (opt.q && opt.q.trim()) {
    const like = `%${opt.q.trim().replace(/[%_\\]/g, (m) => "\\" + m)}%`;
    where += " AND (c.title LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM ai_messages m WHERE m.conversation_id = c.id AND m.content LIKE ? ESCAPE '\\'))";
    params.push(like, like);
  }
  const rows = await both(`SELECT c.*, (SELECT content FROM ai_messages m WHERE m.conversation_id=c.id ORDER BY seq DESC LIMIT 1) AS last FROM ai_conversations c WHERE ${where} ORDER BY c.pinned DESC, c.updated_at DESC LIMIT ?`, [...params, Math.min(opt.limit ?? 100, 300)]);
  return rows.sort((a, b) => b.pinned - a.pinned || b.updated_at - a.updated_at).map((r) => ({ ...toConv(r, r._scope), preview: String(r.last ?? "").slice(0, 120) }));
}
export async function updateChat(id: string, patch: { title?: string; pinned?: boolean; provider?: string | null; model?: string | null; context?: any }) {
  const sets: string[] = [], vals: any[] = [];
  if (patch.title !== undefined) { sets.push("title=?"); vals.push(patch.title); }
  if (patch.pinned !== undefined) { sets.push("pinned=?"); vals.push(patch.pinned ? 1 : 0); }
  if (patch.provider !== undefined) { sets.push("provider=?"); vals.push(patch.provider); }
  if (patch.model !== undefined) { sets.push("model=?"); vals.push(patch.model); }
  if (patch.context !== undefined) { sets.push("context=?"); vals.push(j(patch.context)); }
  if (!sets.length) return;
  const s = (await findScope("ai_conversations", id)) ?? "saved";
  await run(s, `UPDATE ai_conversations SET ${sets.join(",")}, updated_at=? WHERE id=?`, [...vals, Date.now(), id]);
}
export async function deleteChat(id: string) {
  for (const s of SCOPES) await tx(s, (db) => {
    db.run("DELETE FROM ai_messages WHERE conversation_id = ?", [id]);
    db.run("DELETE FROM ai_conversations WHERE id = ?", [id]);
    db.run("DELETE FROM ai_project_import_map WHERE entity_kind = 'chat' AND target_id = ?", [id]);
  });
  tempIds.delete(id); memSummaries.delete(id);
}
/**
 * Delete every chat conversation in every workspace, saved and temporary.
 * Lesson/quiz follow-up threads (kind 'result'), memory and the library stay.
 */
export async function deleteAllChats(): Promise<number> {
  let deleted = 0;
  for (const scope of SCOPES) await tx(scope, (db) => {
    const ids = queryRowsInDb(db, "SELECT id FROM ai_conversations WHERE kind = 'chat'").map((row) => String(row.id));
    db.run("DELETE FROM ai_messages WHERE conversation_id IN (SELECT id FROM ai_conversations WHERE kind = 'chat')");
    db.run("DELETE FROM ai_conversations WHERE kind = 'chat'");
    db.run("DELETE FROM ai_project_import_map WHERE entity_kind = 'chat'");
    deleted += ids.length;
    for (const id of ids) { tempIds.delete(id); memSummaries.delete(id); }
  });
  // Rejects if the write fails, so the UI never reports a deletion that would
  // reappear after a restart.
  await flushAiDb(true);
  return deleted;
}
export async function clearChat(id: string) {
  const s = (await findScope("ai_conversations", id)) ?? "saved";
  await run(s, "DELETE FROM ai_messages WHERE conversation_id = ?", [id]);
  await run(s, "UPDATE ai_conversations SET summary='', summary_upto=-1, updated_at=? WHERE id=?", [Date.now(), id]);
  memSummaries.delete(id);
}

export interface MessageRow { id: string; seq: number; role: "user" | "assistant"; content: string; provider: string | null; model: string | null; meta: any; createdAt: number }
const toMsg = (r: Row): MessageRow => ({ id: r.id, seq: r.seq, role: r.role, content: r.content, provider: r.provider, model: r.model, meta: p(r.meta, {}), createdAt: r.created_at });
export async function addMessage(convId: string, role: "user" | "assistant", content: string, provider?: string, model?: string, meta?: any): Promise<MessageRow> {
  const s = await findScope("ai_conversations", convId);
  // Never write orphan rows for a conversation that has since been deleted.
  if (!s) throw new Error("This conversation no longer exists.");
  const next = ((await queryAll(s, "SELECT COALESCE(MAX(seq),0) AS m FROM ai_messages WHERE conversation_id = ?", [convId]))[0].m as number) + 1;
  const id = aiId("msg"), now = Date.now();
  await run(s, "INSERT INTO ai_messages (id,conversation_id,seq,role,content,provider,model,meta,created_at) VALUES (?,?,?,?,?,?,?,?,?)", [id, convId, next, role, content, provider ?? null, model ?? null, j(meta ?? {}), now]);
  await run(s, "UPDATE ai_conversations SET updated_at = ? WHERE id = ?", [now, convId]);
  return { id, seq: next, role, content, provider: provider ?? null, model: model ?? null, meta: meta ?? {}, createdAt: now };
}
/** Full message history used only for portable project exports. */
async function getAllMessagesForExport(convId: string): Promise<MessageRow[]> {
  const s = (await findScope("ai_conversations", convId)) ?? "saved";
  return (await queryAll(s, "SELECT * FROM ai_messages WHERE conversation_id = ? ORDER BY seq ASC", [convId])).map(toMsg);
}

/** newest `limit` messages only: older ones are covered by the summary */
export async function getRecentMessages(convId: string, limit = 60): Promise<MessageRow[]> {
  const s = (await findScope("ai_conversations", convId)) ?? "saved";
  return (await queryAll(s, "SELECT * FROM ai_messages WHERE conversation_id = ? ORDER BY seq DESC LIMIT ?", [convId, limit])).reverse().map(toMsg);
}
export async function deleteMessagesFrom(convId: string, seq: number) {
  const s = (await findScope("ai_conversations", convId)) ?? "saved";
  await run(s, "DELETE FROM ai_messages WHERE conversation_id = ? AND seq >= ?", [convId, seq]);
}
export async function updateMessage(id: string, content: string) {
  for (const s of SCOPES) await run(s, "UPDATE ai_messages SET content = ? WHERE id = ?", [content, id]);
}
export async function updateMessageMeta(id: string, meta: unknown) {
  const serialised = j(meta ?? {});
  for (const s of SCOPES) await run(s, "UPDATE ai_messages SET meta = ? WHERE id = ?", [serialised, id]);
}
export async function deleteMessage(id: string) { for (const s of SCOPES) await run(s, "DELETE FROM ai_messages WHERE id = ?", [id]); }
/** `persist=false` keeps the summary in memory only (summaries category is Temporary) */
export async function setConversationSummary(convId: string, summary: string, upToSeq: number, persist = true) {
  const s = (await findScope("ai_conversations", convId)) ?? "saved";
  if (persist || s === "temp") { memSummaries.delete(convId); await run(s, "UPDATE ai_conversations SET summary = ?, summary_upto = ?, updated_at = ? WHERE id = ?", [summary, upToSeq, Date.now(), convId]); }
  else memSummaries.set(convId, { text: summary, upTo: upToSeq });
}

/* ---------------------------------- memory ---------------------------------- */

export interface MemoryItem { id: string; text: string; createdAt: number; updatedAt: number; scope: Scope }
export async function listMemory(): Promise<MemoryItem[]> {
  return (await both("SELECT * FROM ai_memory ORDER BY updated_at DESC")).map((r) => ({ id: r.id, text: r.text, createdAt: r.created_at, updatedAt: r.updated_at, scope: r._scope }));
}
export async function addMemory(text: string, scope: Scope): Promise<MemoryItem> {
  const id = aiId("mem"), now = Date.now();
  await run(scope, "INSERT INTO ai_memory (id,text,created_at,updated_at) VALUES (?,?,?,?)", [id, text.trim().slice(0, 600), now, now]);
  if (scope === "temp") tempIds.add(id);
  return { id, text: text.trim().slice(0, 600), createdAt: now, updatedAt: now, scope };
}
export async function updateMemory(id: string, text: string) { for (const s of SCOPES) await run(s, "UPDATE ai_memory SET text=?, updated_at=? WHERE id=?", [text.trim().slice(0, 600), Date.now(), id]); }
export async function deleteMemory(id: string) { for (const s of SCOPES) await run(s, "DELETE FROM ai_memory WHERE id=?", [id]); tempIds.delete(id); }
export async function clearMemory(): Promise<number> {
  let deleted = 0;
  for (const s of SCOPES) {
    const ids = (await queryAll(s, "SELECT id FROM ai_memory")).map((row) => String(row.id));
    deleted += ids.length;
    await run(s, "DELETE FROM ai_memory");
    for (const id of ids) tempIds.delete(id);
  }
  await flushAiDb(true);
  return deleted;
}

/**
 * Clear local conversation context without deleting chat records or their titles.
 * This removes stored messages, rolling summaries and serialized context so
 * future requests stop sending the previous conversation history to providers.
 */
export async function clearConversationContext(): Promise<{ conversations: number; messages: number }> {
  let conversations = 0;
  let messages = 0;
  for (const scope of SCOPES) await tx(scope, (db) => {
    conversations += Number(queryRowsInDb(db, "SELECT COUNT(*) AS n FROM ai_conversations")[0]?.n || 0);
    messages += Number(queryRowsInDb(db, "SELECT COUNT(*) AS n FROM ai_messages")[0]?.n || 0);
    db.run("DELETE FROM ai_messages");
    db.run("UPDATE ai_conversations SET summary = '', summary_upto = -1, context = '{}', updated_at = ?", [Date.now()]);
  });
  memSummaries.clear();
  await flushAiDb(true);
  return { conversations, messages };
}

/** Clear generated Lesson/Quiz library data, keeping ordinary chat threads and memory. */
export async function clearLocalLibrary(): Promise<{ results: number; questions: number; attempts: number; conversations: number; messages: number }> {
  const totals = { results: 0, questions: 0, attempts: 0, conversations: 0, messages: 0 };
  for (const scope of SCOPES) await tx(scope, (db) => {
    const resultIds = queryRowsInDb(db, "SELECT id FROM ai_results").map((row) => String(row.id));
    const conversationIds = queryRowsInDb(db, "SELECT id FROM ai_conversations WHERE result_id IS NOT NULL").map((row) => String(row.id));
    totals.results += resultIds.length;
    totals.conversations += conversationIds.length;
    totals.questions += Number(queryRowsInDb(db, "SELECT COUNT(*) AS n FROM ai_questions")[0]?.n || 0);
    totals.attempts += Number(queryRowsInDb(db, "SELECT COUNT(*) AS n FROM ai_attempts")[0]?.n || 0);
    totals.messages += Number(queryRowsInDb(db, "SELECT COUNT(*) AS n FROM ai_messages WHERE conversation_id IN (SELECT id FROM ai_conversations WHERE result_id IS NOT NULL)")[0]?.n || 0);
    db.run("DELETE FROM ai_messages WHERE conversation_id IN (SELECT id FROM ai_conversations WHERE result_id IS NOT NULL)");
    db.run("DELETE FROM ai_conversations WHERE result_id IS NOT NULL");
    db.run("DELETE FROM ai_attempts");
    db.run("DELETE FROM ai_questions");
    db.run("DELETE FROM ai_results");
    db.run("DELETE FROM ai_project_import_map WHERE entity_kind = 'result'");
    for (const id of [...resultIds, ...conversationIds]) {
      tempIds.delete(id);
      memSummaries.delete(id);
    }
  });
  await flushAiDb(true);
  return totals;
}

/** Permanently remove all user-created prompt templates in both saved and temporary scopes. */
export async function clearLocalTemplates(): Promise<number> {
  let deleted = 0;
  for (const scope of SCOPES) await tx(scope, (db) => {
    const ids = queryRowsInDb(db, "SELECT id FROM ai_templates").map((row) => String(row.id));
    deleted += ids.length;
    db.run("DELETE FROM ai_templates");
    for (const id of ids) tempIds.delete(id);
  });
  await flushAiDb(true);
  return deleted;
}

/** Remove MARGYN's local usage telemetry only; provider-side quotas and billing are untouched. */
export async function clearLocalUsage(): Promise<number> {
  let deleted = 0;
  for (const scope of SCOPES) await tx(scope, (db) => {
    deleted += Number(queryRowsInDb(db, "SELECT COUNT(*) AS n FROM ai_usage")[0]?.n || 0);
    db.run("DELETE FROM ai_usage");
  });
  await flushAiDb(true);
  return deleted;
}

/* ---------------------------------- usage ---------------------------------- */

export const dayKey = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
export async function recordUsage(scope: Scope, provider: string, model: string, inputTokens: number, outputTokens: number) {
  await run(scope, `INSERT INTO ai_usage (day,provider,model,requests,input_tokens,output_tokens) VALUES (?,?,?,1,?,?)
    ON CONFLICT(day,provider,model) DO UPDATE SET requests=requests+1, input_tokens=input_tokens+excluded.input_tokens, output_tokens=output_tokens+excluded.output_tokens`, [dayKey(), provider, model, inputTokens | 0, outputTokens | 0]);
}
export async function listUsage(days = 30) {
  const since = dayKey(Date.now() - days * 86400000);
  const rows = await both("SELECT * FROM ai_usage WHERE day >= ?", [since]);
  const m = new Map<string, { day: string; provider: string; model: string; requests: number; inputTokens: number; outputTokens: number }>();
  for (const r of rows) {
    const k = `${r.day}|${r.provider}|${r.model}`, cur = m.get(k) ?? { day: r.day, provider: r.provider, model: r.model, requests: 0, inputTokens: 0, outputTokens: 0 };
    cur.requests += r.requests; cur.inputTokens += r.input_tokens; cur.outputTokens += r.output_tokens; m.set(k, cur);
  }
  return [...m.values()].sort((a, b) => b.day.localeCompare(a.day));
}

/* --------------------- export / import / project integration --------------------- */

export interface ChatExportEntry {
  conversation: Omit<ConversationRow, "scope">;
  messages: MessageRow[];
}

export interface AiExport {
  results: (AiResultRow & { questions: QuizQuestion[]; attempts: AttemptRow[]; conversation: (Omit<ConversationRow, "scope"> & { messages: MessageRow[] }) | null })[];
  /** Free chat threads owned by this project workspace (never global chats). */
  chats?: ChatExportEntry[];
}

/** SAVED free chats for one workspace only. Global and project lists never mix. */
export async function exportChatsForWorkspace(workspace: string): Promise<ChatExportEntry[]> {
  const ws = (workspace && workspace.trim()) || GLOBAL_CHAT_WORKSPACE;
  const rows = await queryAll("saved", "SELECT id FROM ai_conversations WHERE kind = 'chat' AND workspace = ? ORDER BY created_at", [ws]);
  const out: ChatExportEntry[] = [];
  for (const { id } of rows) {
    const conv = await getConversation(id);
    if (!conv) continue;
    const { scope: _s, ...c } = conv; void _s;
    out.push({ conversation: c, messages: await getAllMessagesForExport(id) });
  }
  return out;
}

function importedProjectTarget(db: Database, entityKind: "result" | "chat", sourceId: string, targetFilePath: string): string | null {
  const row = queryRowsInDb(db, "SELECT target_id FROM ai_project_import_map WHERE entity_kind = ? AND source_id = ? AND target_file_path = ? LIMIT 1", [entityKind, sourceId, targetFilePath])[0];
  return row ? String(row.target_id) : null;
}

function rememberImportedProjectTarget(db: Database, entityKind: "result" | "chat", sourceId: string, targetFilePath: string, targetId: string) {
  db.run("INSERT OR REPLACE INTO ai_project_import_map (entity_kind,source_id,target_file_path,target_id,created_at) VALUES (?,?,?,?,?)", [entityKind, sourceId, targetFilePath, targetId, Date.now()]);
}

/**
 * Pick a globally unique primary key while importing a project copy. SQLite
 * keys in margyn_ai.db are global even though the records are project-owned;
 * importing the same .margyn file to a second path must therefore re-key the
 * colliding rows rather than silently dropping them with INSERT OR IGNORE.
 */
type ImportIdTable = "ai_results" | "ai_questions" | "ai_attempts" | "ai_conversations" | "ai_messages";
function projectImportId(db: Database, table: ImportIdTable, preferred: unknown, prefix: string): string {
  const original = typeof preferred === "string" ? preferred.trim() : "";
  if (original && !queryRowsInDb(db, `SELECT 1 FROM ${table} WHERE id = ? LIMIT 1`, [original]).length) return original;
  let candidate = aiId(prefix);
  while (queryRowsInDb(db, `SELECT 1 FROM ${table} WHERE id = ? LIMIT 1`, [candidate]).length) candidate = aiId(prefix);
  return candidate;
}

function remapAttemptQuestionRefs(value: unknown, questionIds: Map<string, string>): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value ?? {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, answer]) => [questionIds.get(key) || key, answer]));
}

/** Insert project chats as part of the caller's active AI-database transaction. */
function insertChatsIntoDb(
  db: Database,
  entries: ChatExportEntry[] | null | undefined,
  workspace: string,
  targetFilePath?: string | null,
): number {
  if (!entries || !Array.isArray(entries) || !entries.length) return 0;
  const ws = (workspace && workspace.trim()) || GLOBAL_CHAT_WORKSPACE;
  let n = 0;
  for (const entry of entries) {
    const c = entry?.conversation;
    if (!c || !c.id || c.kind !== "chat") continue;
    const filePath = targetFilePath ?? c.filePath ?? null;
    if (filePath && importedProjectTarget(db, "chat", c.id, filePath)) continue;
    const existing = queryRowsInDb(db, "SELECT workspace,file_path FROM ai_conversations WHERE id = ? LIMIT 1", [c.id])[0];
    // Re-importing the same project remains idempotent. If the ID belongs to
    // another workspace/project, make a new conversation and message identity.
    if (existing && String(existing.workspace || GLOBAL_CHAT_WORKSPACE) === ws &&
      String(existing.file_path || "") === String(filePath || "")) {
      if (filePath) rememberImportedProjectTarget(db, "chat", c.id, filePath, c.id);
      continue;
    }
    const conversationId = projectImportId(db, "ai_conversations", c.id, "chat");
    db.run("INSERT INTO ai_conversations (id,kind,result_id,file_path,title,pinned,provider,model,summary,summary_upto,context,workspace,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [conversationId, "chat", null, filePath, c.title ?? "", c.pinned ? 1 : 0, c.provider ?? null, c.model ?? null, c.summary ?? "", c.summaryUpto ?? -1, j(c.context ?? {}), ws, c.createdAt ?? Date.now(), c.updatedAt ?? Date.now()]);
    for (const m of entry.messages || []) {
      if (!m || typeof m.content !== "string") continue;
      const messageId = projectImportId(db, "ai_messages", m.id, "msg");
      db.run("INSERT INTO ai_messages (id,conversation_id,seq,role,content,provider,model,meta,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
        [messageId, conversationId, Number.isSafeInteger(m.seq) && m.seq > 0 ? m.seq : 1, m.role === "assistant" ? "assistant" : "user", m.content, m.provider ?? null, m.model ?? null, j(m.meta ?? {}), m.createdAt ?? Date.now()]);
    }
    if (filePath) rememberImportedProjectTarget(db, "chat", c.id, filePath, conversationId);
    n++;
  }
  return n;
}

/** Merge-import free chats into a target workspace. Existing ids are skipped. */
export async function importChatsForWorkspace(
  entries: ChatExportEntry[] | null | undefined,
  workspace: string,
  targetFilePath?: string | null,
): Promise<number> {
  if (!entries || !Array.isArray(entries) || !entries.length) return 0;
  let n = 0;
  await tx("saved", (db) => { n = insertChatsIntoDb(db, entries, workspace, targetFilePath); });
  if (n) await flushAiDb(true);
  return n;
}

/**
 * Export only saved chats that belong to this document/project. The file_path
 * clause is important for the first export: before a document has been saved
 * as a .margyn project, its chats live in the global workspace but still carry
 * the active document's filePath. Once the project has a stable path, include
 * both its project workspace and document-linked chats without pulling in
 * unrelated global conversations.
 */
export async function exportChatsForFile(filePath: string, projectPath?: string | null): Promise<ChatExportEntry[]> {
  const projectWorkspace = projectPath ? chatWorkspaceId(projectPath) : null;
  const sql = projectWorkspace
    ? "SELECT id FROM ai_conversations WHERE kind = 'chat' AND (workspace = ? OR file_path = ?) ORDER BY created_at"
    : "SELECT id FROM ai_conversations WHERE kind = 'chat' AND file_path = ? ORDER BY created_at";
  const params = projectWorkspace ? [projectWorkspace, filePath] : [filePath];
  const rows = await queryAll("saved", sql, params);
  const out: ChatExportEntry[] = [];
  const seen = new Set<string>();
  for (const { id } of rows) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const conv = await getConversation(id);
    if (!conv) continue;
    const { scope: _scope, ...conversation } = conv; void _scope;
    out.push({ conversation, messages: await getAllMessagesForExport(id) });
  }
  return out;
}

/** SAVED data only: temporary items are never exported. */
export async function exportAiForFile(filePath: string, projectPath?: string | null): Promise<AiExport> {
  const rows = await queryAll("saved", "SELECT id FROM ai_results WHERE file_path = ? ORDER BY created_at", [filePath]);
  const results: AiExport["results"] = [];
  for (const { id } of rows) {
    const r = (await getResult(id))!;
    const { scope: _s, ...res } = r; void _s;
    const conv = (await queryAll("saved", "SELECT * FROM ai_conversations WHERE result_id = ? LIMIT 1", [id]))[0];
    results.push({ ...res, questions: await getQuestions(id), attempts: (await queryAll("saved", "SELECT * FROM ai_attempts WHERE result_id = ?", [id])).map(toAttempt),
      conversation: conv ? (() => { const { scope: _c, ...c } = toConv(conv, "saved"); void _c; return { ...c, messages: [] as MessageRow[] }; })() : null });
    const last = results[results.length - 1];
    if (last.conversation) last.conversation.messages = await getAllMessagesForExport(conv.id);
  }
  const chats = await exportChatsForFile(filePath, projectPath);
  return { results, chats };
}
/**
 * Merge-import saved project data. Re-import to the same project is
 * idempotent; importing a copy to a different project remaps every colliding
 * primary key and all dependent references so no lesson, quiz, attempt,
 * follow-up or chat is silently lost or shared across project boundaries.
 * The operation remains all-or-nothing in one AI-database transaction.
 */
export async function importAiForFile(data: AiExport | null | undefined, filePath: string, projectPath?: string | null): Promise<number> {
  if (!data) return 0;
  let n = 0;
  const results = Array.isArray(data.results) ? data.results : [];
  const chats = projectPath && Array.isArray(data.chats) ? data.chats : [];
  if (!results.length && !chats.length) return 0;
  if (typeof filePath !== "string" || !filePath.trim()) throw new Error("A destination document path is required to import project AI data.");

  await tx("saved", (db) => {
    const groupIds = new Map<string, string>();
    for (const r of results) {
      if (!r || !r.id || !r.kind || !r.title) continue;
      if (importedProjectTarget(db, "result", r.id, filePath)) continue;
      const existingResult = queryRowsInDb(db, "SELECT file_path FROM ai_results WHERE id = ? LIMIT 1", [r.id])[0];
      if (existingResult && String(existingResult.file_path || "") === filePath) {
        rememberImportedProjectTarget(db, "result", r.id, filePath, r.id);
        continue;
      }
      const resultId = projectImportId(db, "ai_results", r.id, r.kind === "lesson" ? "les" : "qz");
      const anchorPage = ownerPage(r.meta, r.pages, filePath);
      let groupId: string | null = null;
      if (r.groupId) {
        if (!groupIds.has(r.groupId)) groupIds.set(r.groupId, aiId("grp"));
        groupId = groupIds.get(r.groupId)!;
      }
      db.run("INSERT INTO ai_results (id,kind,title,file_path,file_name,pages,provider,model,settings,content,meta,group_id,anchor_page,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [resultId, r.kind, r.title, filePath, r.fileName ?? null, j(r.pages ?? []), r.provider ?? null, r.model ?? null, j(r.settings ?? {}), r.content ?? null, j(r.meta ?? {}), groupId, anchorPage, r.createdAt ?? Date.now(), r.updatedAt ?? Date.now()]);
      rememberImportedProjectTarget(db, "result", r.id, filePath, resultId);

      const questionIds = new Map<string, string>();
      let questionIndex = 0;
      for (const q of r.questions || []) {
        if (!q || typeof q.prompt !== "string") continue;
        const questionId = projectImportId(db, "ai_questions", q.id, "q");
        if (q.id) questionIds.set(q.id, questionId);
        db.run("INSERT INTO ai_questions (id,result_id,idx,type,format,difficulty,prompt,choices,correct,tf,answer,key_points,explanation,source_pages,evidence,flags) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          [questionId, resultId, questionIndex++, q.type || "multiple_choice", q.format || "mcq", q.difficulty || "normal", q.prompt, q.choices ? j(q.choices) : null, q.correct ? j(q.correct) : null, q.tf == null ? null : (q.tf ? 1 : 0), q.answer ?? null, q.keyPoints ? j(q.keyPoints) : null, q.explanation ?? "", j(q.sourcePages ?? []), q.evidence ?? null, j(q.flags ?? [])]);
      }

      for (const a of r.attempts || []) {
        if (!a) continue;
        const attemptId = projectImportId(db, "ai_attempts", a.id, "att");
        db.run("INSERT INTO ai_attempts (id,result_id,answers,marked,score,correct,total,duration_ms,started_at,finished_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
          [attemptId, resultId, j(remapAttemptQuestionRefs(a.answers, questionIds)), j((a.marked || []).map((id) => questionIds.get(id) || id)), a.score, a.correct, a.total, a.durationMs, a.startedAt ?? Date.now(), a.finishedAt ?? null]);
      }

      if (r.conversation) {
        const c = r.conversation;
        const conversationId = projectImportId(db, "ai_conversations", c.id, "conv");
        db.run("INSERT INTO ai_conversations (id,kind,result_id,file_path,title,pinned,summary,summary_upto,context,workspace,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
          [conversationId, "result", resultId, filePath, c.title ?? "", 0, c.summary ?? "", c.summaryUpto ?? -1, j(c.context ?? {}), GLOBAL_CHAT_WORKSPACE, c.createdAt ?? r.createdAt ?? Date.now(), c.updatedAt ?? r.updatedAt ?? Date.now()]);
        for (const m of c.messages || []) {
          if (!m || typeof m.content !== "string") continue;
          const messageId = projectImportId(db, "ai_messages", m.id, "msg");
          db.run("INSERT INTO ai_messages (id,conversation_id,seq,role,content,provider,model,meta,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
            [messageId, conversationId, Number.isSafeInteger(m.seq) && m.seq > 0 ? m.seq : 1, m.role === "assistant" ? "assistant" : "user", m.content, m.provider ?? null, m.model ?? null, j(m.meta ?? {}), m.createdAt ?? Date.now()]);
        }
      }
      n++;
    }

    if (chats.length) n += insertChatsIntoDb(db, chats, chatWorkspaceId(projectPath), filePath);
  });

  await flushAiDb(true);
  return n;
}

/** Everything saved, as JSON the user can keep (no API keys exist in this database). */
export async function exportAllSaved() {
  const t = async (name: string) => queryAll("saved", `SELECT * FROM ${name}`);
  return { format: "margyn-ai-export", version: 1, exportedAt: new Date().toISOString(), templates: await t("ai_templates"), results: await t("ai_results"), questions: await t("ai_questions"), attempts: await t("ai_attempts"), conversations: await t("ai_conversations"), messages: await t("ai_messages"), memory: await t("ai_memory"), usage: await t("ai_usage") };
}

export async function counts(): Promise<Record<"results" | "conversations" | "messages" | "memory" | "templates" | "questions" | "attempts" | "context" | "usage", { saved: number; temp: number }>> {
  const out: any = {};
  for (const [k, tbl] of [["results", "ai_results"], ["conversations", "ai_conversations"], ["messages", "ai_messages"], ["memory", "ai_memory"], ["templates", "ai_templates"], ["questions", "ai_questions"], ["attempts", "ai_attempts"], ["usage", "ai_usage"]] as const) {
    out[k] = { saved: (await queryAll("saved", `SELECT COUNT(*) AS n FROM ${tbl}`))[0].n, temp: (await queryAll("temp", `SELECT COUNT(*) AS n FROM ${tbl}`))[0].n };
  }
  const contextSql = "SELECT COUNT(*) AS n FROM ai_conversations WHERE summary <> '' OR summary_upto <> -1 OR context <> '{}'";
  out.context = { saved: (await queryAll("saved", contextSql))[0].n, temp: (await queryAll("temp", contextSql))[0].n };
  return out;
}

export async function clearAllSaved() { await wipeSaved(); memSummaries.clear(); }
export async function clearTemporary() { clearTemp(); for (const id of [...tempIds]) tempIds.delete(id); memSummaries.clear(); }
export async function flush() { await flushAiDb(true); }
export { aiDb, markDirty };
