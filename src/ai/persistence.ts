/** User-controlled persistence for AI data. Pure logic (no I/O) so it is easy to test. */
export type PersistMode = "TEMPORARY" | "SAVE_SELECTED" | "SAVE_ALL";
export type PersistCategory =
  | "conversations" | "lessons" | "quizzes" | "quizResults" | "summaries" | "memory" | "usage" | "templates" | "preferences";

export const CATEGORIES: { id: PersistCategory; label: string; hint: string }[] = [
  { id: "conversations", label: "Chat conversations and messages", hint: "Chat threads and follow-up questions." },
  { id: "lessons", label: "Lessons", hint: "Generated lessons and their follow-ups." },
  { id: "quizzes", label: "Quizzes", hint: "Generated questions and answer keys." },
  { id: "quizResults", label: "Quiz answers and results", hint: "Your answers, scores and attempt history. Saving attempts also preserves their parent quiz so the history remains usable." },
  { id: "summaries", label: "Conversation summaries", hint: "Automatic summaries used to keep long chats within the model's context." },
  { id: "memory", label: "Persistent AI memory", hint: "Facts you asked MARGYN to remember. Never created automatically." },
  { id: "usage", label: "Usage records", hint: "Token and request counters." },
  { id: "templates", label: "Prompt templates and custom instructions", hint: "Templates you create." },
  { id: "preferences", label: "Model and provider preferences", hint: "Chosen models, fallbacks, language." },
];

export interface PersistenceSettings {
  defaultMode: PersistMode;
  overrides: Partial<Record<PersistCategory, PersistMode>>;
  /** persistent memory feature on/off (memory items are only ever added explicitly) */
  memoryEnabled: boolean;
  /** include saved AI data when exporting a .margyn project */
  includeInProject: boolean;
}

/** Categories that are always written to the permanent AI database. */
export const ALWAYS_SAVED_CATEGORIES: PersistCategory[] = [
  "conversations",
  "lessons",
  "quizzes",
  "quizResults",
];

export const DEFAULT_PERSISTENCE: PersistenceSettings = {
  defaultMode: "SAVE_ALL",
  overrides: {
    conversations: "SAVE_ALL",
    lessons: "SAVE_ALL",
    quizzes: "SAVE_ALL",
    quizResults: "SAVE_ALL",
  },
  memoryEnabled: false,
  includeInProject: true,
};

export const MODE_LABEL: Record<PersistMode, string> = {
  TEMPORARY: "Temporary",
  SAVE_SELECTED: "Save selected",
  SAVE_ALL: "Save all",
};
export const MODE_HELP: Record<PersistMode, string> = {
  TEMPORARY: "Kept only until you close MARGYN. Nothing is written to disk.",
  SAVE_SELECTED: "Kept for the session; saved permanently only when you press Save.",
  SAVE_ALL: "Saved automatically.",
};

export const effectiveMode = (p: PersistenceSettings, c: PersistCategory): PersistMode => {
  // Lessons, quizzes, attempts and chat for a document are always permanent.
  if (ALWAYS_SAVED_CATEGORIES.includes(c)) return "SAVE_ALL";
  return p.overrides[c] ?? p.defaultMode;
};
export const autoSaves = (p: PersistenceSettings, c: PersistCategory) => effectiveMode(p, c) === "SAVE_ALL";
/** may the user permanently save items of this category at all? */
export const canSave = (p: PersistenceSettings, c: PersistCategory) => effectiveMode(p, c) !== "TEMPORARY";
/** which database a NEW item of this category is written to */
export const scopeForNew = (p: PersistenceSettings, c: PersistCategory): "saved" | "temp" => (autoSaves(p, c) ? "saved" : "temp");
export type Scope = "saved" | "temp";

/** merge a partial/untrusted object into valid settings */
export function normalizePersistence(x: unknown): PersistenceSettings {
  const o = (x && typeof x === "object" ? x : {}) as Partial<PersistenceSettings>;
  const modes = ["TEMPORARY", "SAVE_SELECTED", "SAVE_ALL"];
  const ov: Partial<Record<PersistCategory, PersistMode>> = {};
  for (const c of CATEGORIES) {
    if (ALWAYS_SAVED_CATEGORIES.includes(c.id)) {
      ov[c.id] = "SAVE_ALL";
      continue;
    }
    const v = o.overrides && (o.overrides as any)[c.id];
    if (modes.includes(v)) ov[c.id] = v;
  }
  return {
    defaultMode: modes.includes(o.defaultMode as string) ? (o.defaultMode as PersistMode) : DEFAULT_PERSISTENCE.defaultMode,
    overrides: ov,
    memoryEnabled: o.memoryEnabled === true,
    includeInProject: o.includeInProject !== false,
  };
}
