/** Module-level AI generation job registry.
 *
 * Generations must survive UI unmount (route change, tab switch, panel close).
 * Only an explicit user "Stop" may cancel a job — never lifecycle cleanup.
 */

export type GenJobKind = "lesson" | "quiz" | "chat" | "followup";

export type GenJobStatus = "running" | "done" | "error" | "cancelled";

export interface GenJob {
  id: string;
  kind: GenJobKind;
  label: string;
  status: GenJobStatus;
  startedAt: number;
  finishedAt?: number;
  error?: string;
  /** Optional link to a persisted result / conversation */
  resultId?: string;
  conversationId?: string;
  filePath?: string | null;
  page?: number;
}

type Listener = (jobs: GenJob[]) => void;

const jobs = new Map<string, GenJob>();
const listeners = new Set<Listener>();
/** Lets a remounted view stop a job started by an earlier instance. */
const aborters = new Map<string, () => void>();

function emit() {
  const list = [...jobs.values()].sort((a, b) => b.startedAt - a.startedAt);
  for (const l of listeners) {
    try { l(list); } catch { /* ignore listener errors */ }
  }
}

export function subscribeGenJobs(fn: Listener): () => void {
  listeners.add(fn);
  fn([...jobs.values()].sort((a, b) => b.startedAt - a.startedAt));
  return () => { listeners.delete(fn); };
}

export function listGenJobs(): GenJob[] {
  return [...jobs.values()].sort((a, b) => b.startedAt - a.startedAt);
}

export function runningGenJobs(): GenJob[] {
  return listGenJobs().filter((j) => j.status === "running");
}

export function hasRunningGenJobs(): boolean {
  return runningGenJobs().length > 0;
}

let seq = 0;
export function beginGenJob(input: {
  kind: GenJobKind;
  label: string;
  resultId?: string;
  conversationId?: string;
  filePath?: string | null;
  page?: number;
  abort?: () => void;
}): string {
  const id = `gj_${Date.now().toString(36)}_${(++seq).toString(36)}`;
  jobs.set(id, {
    id,
    kind: input.kind,
    label: input.label,
    status: "running",
    startedAt: Date.now(),
    resultId: input.resultId,
    conversationId: input.conversationId,
    filePath: input.filePath ?? null,
    page: input.page,
  });
  if (input.abort) aborters.set(id, input.abort);
  emit();
  return id;
}

export function finishGenJob(id: string, patch?: Partial<Pick<GenJob, "resultId" | "conversationId" | "error">> & { status?: "done" | "error" | "cancelled" }) {
  const j = jobs.get(id);
  if (!j) return;
  aborters.delete(id);
  j.status = patch?.status ?? (patch?.error ? "error" : "done");
  j.finishedAt = Date.now();
  if (patch?.resultId !== undefined) j.resultId = patch.resultId;
  if (patch?.conversationId !== undefined) j.conversationId = patch.conversationId;
  if (patch?.error !== undefined) j.error = patch.error;
  emit();
  // Keep finished jobs briefly so remounted UI can show a toast, then prune.
  globalThis.setTimeout(() => {
    const cur = jobs.get(id);
    if (cur && cur.status !== "running") {
      jobs.delete(id);
      emit();
    }
  }, 60_000);
}

export function cancelGenJob(id: string): void {
  aborters.get(id)?.();
}

export function cancelRunningChatJobs(): void {
  for (const j of jobs.values()) if (j.kind === "chat" && j.status === "running") aborters.get(j.id)?.();
}

export function cancelAllRunningMarked() {
  // Soft mark only — actual AbortController is owned by the runner.
  for (const j of jobs.values()) {
    if (j.status === "running") {
      j.status = "cancelled";
      j.finishedAt = Date.now();
    }
  }
  emit();
}
