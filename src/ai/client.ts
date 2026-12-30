import type {
  AiErrorInfo, AiResult, AiSettings, AiUsage, NormRequest, ProviderMeta, WebSearchSource,
} from "./types";
import { FALLBACK_CODES } from "./errorsUi";
import { untilAborted } from "./abort";

/* ------------------------------------------------------------------ *
 * Renderer-side AI client. Provider keys used for live requests remain in
 * the main process. The Personal Key Magazine has a deliberate, narrow
 * list/save bridge so its trusted local UI can preserve view/copy/edit UX.
 * ------------------------------------------------------------------ */

export class AiClientError extends Error {
  info: AiErrorInfo;
  constructor(info: AiErrorInfo) {
    super(info.message);
    this.name = "AiClientError";
    this.info = info;
  }
}

type Bridge = NonNullable<typeof window.electronAPI>;
const api = (): Bridge => {
  const a = typeof window !== "undefined" ? window.electronAPI : undefined;
  if (!a || typeof (a as any).aiProviders !== "function")
    throw new AiClientError({ code: "unknown", message: "AI features need the MARGYN desktop app." });
  return a;
};

type Envelope<T> = { ok: true; data: T } | { ok: false; error: AiErrorInfo };
async function call<T>(p: Promise<unknown>): Promise<T> {
  const r = (await p) as Envelope<T>;
  if (!r || typeof r !== "object" || !("ok" in r)) throw new AiClientError({ code: "unknown", message: "Unexpected response from the app." });
  if (!r.ok) throw new AiClientError(r.error);
  return r.data;
}

/* ------------------------------ providers ------------------------------ */

export interface ProvidersState { secureStorage: boolean; providers: ProviderMeta[] }
export const loadProviders = () => call<ProvidersState>(Promise.resolve().then(() => api().aiProviders()));
export interface PersonalKeyEntry { id: string; label: string; company: string; apiKey: string; baseUrl?: string; note?: string; createdAt: number; updatedAt: number }
export const listPersonalKeyMagazine = () => call<{ entries: PersonalKeyEntry[] }>(Promise.resolve().then(() => api().aiPersonalKeyMagazineList()));
export const savePersonalKeyMagazine = (entries: PersonalKeyEntry[]) => call<{ persisted: boolean; count: number }>(Promise.resolve().then(() => api().aiPersonalKeyMagazineSave(entries)));
export interface ApiKeyMeta { id: string; name: string; providerId: string; baseUrl: string; createdAt: number; persisted: boolean; usable: boolean; assignments: string[] }
export const listApiKeys = () => call<{ keys: ApiKeyMeta[] }>(Promise.resolve().then(() => api().aiKeyVaultList()));
export const addApiKey = (payload: { name: string; providerId: string; apiKey: string; baseUrl?: string }) => call<{ id: string; persisted: boolean }>(Promise.resolve().then(() => api().aiKeyVaultAdd(payload)));
export const deleteApiKey = (id: string, confirmation: string) => call<boolean>(Promise.resolve().then(() => api().aiKeyVaultRemove(id, confirmation)));
export const loadAssignedApiKeys = (providerId: string, model: string) => call<{ keyIds: string[] }>(Promise.resolve().then(() => api().aiKeyVaultAssigned(providerId, model)));
export const assignApiKeys = (providerId: string, model: string, keyIds: string[]) => call<{ assigned: number }>(Promise.resolve().then(() => api().aiKeyVaultAssign(providerId, model, keyIds)));
export const setProviderEnabled = (providerId: string, enabled: boolean) => call<{ enabled: boolean }>(Promise.resolve().then(() => api().aiSetProviderEnabled(providerId, enabled)));
export const saveCredentials = (id: string, key: string, baseUrl?: string) => call<{ persisted: boolean }>(Promise.resolve().then(() => api().aiSetCredentials(id, key, baseUrl)));
export const removeCredentials = (id: string) => call<boolean>(Promise.resolve().then(() => api().aiRemoveCredentials(id)));
export const listModels = (id: string, refresh = false) => call<{ models: string[] }>(Promise.resolve().then(() => api().aiListModels(id, refresh)));
export type ModelHealthStatus = "ok" | "listed" | "unavailable" | "blocked" | "unknown";
export type ModelHealthEntry = { status: ModelHealthStatus; detail?: string | null; at?: number };
export const probeModels = (id: string, models: string[]) =>
  call<{
    models: { id: string; status: ModelHealthStatus; detail?: string | null }[];
    liveCatalog: string[];
    health: Record<string, ModelHealthEntry>;
    probedCount: number;
    requestsMade?: number;
    tokensUsed?: number;
    checkType?: string;
    catalogError?: string | null;
  }>(Promise.resolve().then(() => api().aiProbeModels(id, models)));
export const modelHealth = (id: string) =>
  call<{ health: Record<string, ModelHealthEntry> }>(Promise.resolve().then(() => api().aiModelHealth(id)));
export const testProvider = (id: string) => call<{ latencyMs: number; modelCount: number; models: string[] }>(Promise.resolve().then(() => api().aiTest(id)));
export const smokeTestModel = (id: string, model: string) => call<{ success: boolean; latencyMs: number; model: string; providerId: string; response: string; usage: AiUsage; attempts: number }>(Promise.resolve().then(() => api().aiSmokeTest(id, model)));

export interface WebSearchStatus { configured: boolean; persisted: boolean; provider: "tavily" }
export const webSearchStatus = () => call<WebSearchStatus>(Promise.resolve().then(() => api().aiWebSearchStatus()));
export const saveWebSearchKey = (apiKey: string) => call<{ persisted: boolean }>(Promise.resolve().then(() => api().aiSetWebSearchKey(apiKey)));
export const removeWebSearchKey = () => call<boolean>(Promise.resolve().then(() => api().aiRemoveWebSearchKey()));
const cancelledError = () => new AiClientError({ code: "cancelled", message: "Cancelled." });
export function searchWeb(query: string, signal?: AbortSignal) {
  if (signal?.aborted) return Promise.reject(cancelledError());
  const id = rid();
  const onAbort = () => api().aiCancel(id);
  signal?.addEventListener("abort", onAbort, { once: true });
  const work = call<{ sources: WebSearchSource[]; answer?: string | null }>(Promise.resolve().then(() => api().aiWebSearch(query, id)))
    .finally(() => signal?.removeEventListener("abort", onAbort));
  return untilAborted(work, signal, cancelledError);
}
export interface ExtractedZipText { files: Array<{ name: string; text: string; size: number }>; count: number; totalBytes: number; totalChars: number }
export const extractZipText = (fileName: string, data: string) => call<ExtractedZipText>(Promise.resolve().then(() => api().aiExtractZipText(fileName, data)));
export const saveChatArtifact = (payload: { name: string; mime: string; content: string }) => call<{ filePath: string | null }>(Promise.resolve().then(() => api().aiSaveArtifact(payload)));
export const saveChatArtifactsZip = (artifacts: Array<{ name: string; content: string }>) => call<{ filePath: string | null }>(Promise.resolve().then(() => api().aiSaveArtifactsZip(artifacts)));
export const saveChatArtifactPdf = (payload: { name: string; content: string }) => call<{ filePath: string | null }>(Promise.resolve().then(() => api().aiSaveArtifactPdf(payload)));
export const openSourceUrl = (url: string) => call<boolean>(Promise.resolve().then(() => api().aiOpenSource(url)));

export interface DiagStep { id: string; ok: boolean; detail: string; ms?: number }
export const diagnoseProvider = (id: string) => call<{ ok: boolean; code: string | null; steps: DiagStep[] }>(Promise.resolve().then(() => api().aiDiagnose(id)));
export const loadUsage = () => call<Record<string, { requests: number; inputTokens: number; outputTokens: number; errors: number; lastError: { code: string; at: number } | null; lastOkAt: number | null; rateLimit: Record<string, string> | null }>>(Promise.resolve().then(() => api().aiUsage()));

export interface PolicySnapshot { mode: "FREE_ONLY" | "PAID_ENABLED"; attested: []; dailyPageTarget: number; reviewed: string; protection?: string; confirmationRequired?: boolean; confirmationPhrase?: string }
export const loadPolicy = () => call<PolicySnapshot>(Promise.resolve().then(() => api().aiPolicy()));
export const setBillingMode = (mode: "FREE_ONLY" | "PAID_ENABLED", confirmPaid = "") => call<PolicySnapshot>(Promise.resolve().then(() => api().aiSetMode(mode, confirmPaid)));
export const setAttested = (_providerId: string, _model: string, on: boolean) => on ? Promise.reject(new AiClientError({ code: "billing_blocked", message: "Manual free-model claims are disabled. Use the provider's verified free route or enable Paid Mode with explicit confirmation." })) : loadPolicy();
export const openOfficialLink = (url: string) => call<boolean>(Promise.resolve().then(() => api().aiOpenExternal(url)));
export const modelAccess = (providerId: string, model: string) => call<{ access: "free" | "paid" | "unknown"; basis: string; attested: boolean }>(Promise.resolve().then(() => api().aiAccess(providerId, model)));
export interface CatalogRow { id: string; name: string; context: number | null; vision: boolean | "unknown"; inputPerM: number | null; outputPerM: number | null; pricing: "live" | "unavailable"; access: "free" | "paid" | "unknown" | "attested"; basis: string }
export const loadCatalog = (id: string) => call<{ models: CatalogRow[] }>(Promise.resolve().then(() => api().aiCatalog(id)));

export function modelAcceptsImages(meta: ProviderMeta | undefined, model: string): boolean | "unknown" {
  if (!meta) return false;
  const c = meta.capabilities.images;
  if (c === true || c === false) return c;
  const m = model.toLowerCase();
  if (meta.id === "openai") return /gpt-4o|gpt-4\.1|gpt-4-turbo|gpt-5|\bo[134]\b|vision|omni/.test(m);
  if (meta.id === "qwen") return /vl|omni/.test(m);
  return /vision|vl\b|4o|llava|pixtral|gemini|claude/.test(m) ? true : "unknown";
}

/* ---------------------- single in-flight generation ---------------------- */

/**
 * One generation at a time from the renderer. Later calls wait their turn
 * (they can still be cancelled while waiting), which keeps CPU, memory and
 * network use predictable on low-end machines.
 */
let tail: Promise<unknown> = Promise.resolve();
const listeners = new Map<string, (d: string) => void>();
let unsub: (() => void) | null = null;

function ensureChunkListener() {
  if (unsub) return;
  unsub = api().onAiChunk(({ requestId, delta }: { requestId: string; delta: string }) => listeners.get(requestId)?.(delta));
}
function maybeReleaseListener() {
  if (!listeners.size && unsub) { unsub(); unsub = null; }
}

const rid = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

export interface GenerateArgs {
  providerId: string;
  model: string;
  request: NormRequest;
  onChunk?: (delta: string) => void;
  signal?: AbortSignal;
}

export function generate(args: GenerateArgs): Promise<AiResult> {
  const run = async (): Promise<AiResult> => {
    if (args.signal?.aborted) throw new AiClientError({ code: "cancelled", message: "Cancelled." });
    const id = rid();
    ensureChunkListener();
    if (args.onChunk) listeners.set(id, args.onChunk);
    const onAbort = () => { listeners.delete(id); api().aiCancel(id); };
    args.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const work = call<AiResult>(Promise.resolve().then(() => {
        if (args.signal?.aborted) throw cancelledError();
        return api().aiGenerate(id, args.providerId, args.model, args.request);
      }));
      return await untilAborted(work, args.signal, cancelledError);
    } finally {
      args.signal?.removeEventListener("abort", onAbort);
      listeners.delete(id);
      maybeReleaseListener();
    }
  };
  // A Stop must settle at once, including while this call is still queued
  // behind another generation. An aborted call never reaches the provider.
  const before = tail;
  const running = before.then(run, run);
  const p = untilAborted(running, args.signal, cancelledError);
  // Wait for both, so a cancelled queued call does not release the line early.
  tail = Promise.all([before, p.catch(() => undefined)]);
  return p;
}

/* ------------------------- provider choice + fallback ------------------------- */

export interface Candidate { providerId: string; model: string; auto: boolean }

// Keep in sync with electron/ai/freeSafety.js BAZAARLINK_FREE_MODELS.
const BAZAARLINK_FREE_MODELS = new Set([
  "qwen/qwen3.7-flash:free",
  "qwen/qwen3.7-flash",
  "deepseek/deepseek-flash-free:free",
  "deepseek/deepseek-flash-free",
  "nvidia/nemotron-3.5-lightning-free:free",
  "nvidia/nemotron-3.5-lightning-free",
  "stealth/glyph-cluster:free",
  "stealth/glyph-cluster",
  "auto:free",
]);

function isHardFreeCandidate(meta: ProviderMeta, model: string): boolean {
  if (meta.id !== "custom" && meta.id !== "bazaarlink") return false;
  try {
    const url = new URL(meta.status.baseUrl || meta.baseUrl || "");
    if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "api.bazaarlink.ai" || url.port || url.username || url.password || url.search || url.hash || url.pathname.replace(/\/+$/, "") !== "/v1") return false;
    return BAZAARLINK_FREE_MODELS.has(model.trim().toLowerCase());
  } catch {
    return false;
  }
}

export function defaultModelFor(meta: ProviderMeta, settings: AiSettings): string {
  return settings.models[meta.id] || meta.suggestedModels[0] || "";
}

/** Higher = stronger general text/reasoning model (heuristic from model id). */
export function modelPowerScore(model: string): number {
  const m = String(model || "").toLowerCase();
  let score = 10;
  if (/ultra|550b|opus|gpt-5|gpt-6|grok-4|claude-opus|nemotron-3-ultra|v4-pro|glm-5/.test(m)) score += 100;
  else if (/super|120b|70b|31b|pro\b|deepseek-v4|deepseek-flash|gpt-oss-120|qwen3\.8|qwen4|gemini-3\.[6-9]|gemini-3\.7|kimi-k3/.test(m)) score += 70;
  else if (/flash|27b|20b|gpt-oss-20|gemini-3|gemma-4|nemotron-3\.5|qwen3\.7|llama-3\.3|llama-4/.test(m)) score += 45;
  else if (/lite|mini|nano|8b|7b|small|tiny/.test(m)) score += 15;
  else score += 25;
  if (/:free$|_free$|-free$|\/.*free/.test(m)) score += 5;
  if (/embed|tts|whisper|image|video|flux|sdxl/.test(m)) score -= 50;
  return score;
}

function routeEligible(p: ProviderMeta, model: string, settings: AiSettings, opts: { needImages?: boolean }): boolean {
  if (!p.status.configured || p.status.enabled !== true) return false;
  if (!model) return false;
  if (opts.needImages && modelAcceptsImages(p, model) === false) return false;
  // Paid Mode: any connected route is fine.
  if (settings.billingMode === "PAID_ENABLED") return true;
  // Free Only: verified hard-free routes + free-tier providers (rate limits still apply at the API).
  if (isHardFreeCandidate(p, model)) return true;
  const freeish = p.freeTier === "possible" || p.freeTier === "unknown";
  if (freeish) return true;
  // :free / _free model ids on any connected provider
  if (/:free$|_free$|-free$/i.test(model) || /\/.*free/i.test(model)) return true;
  return false;
}

/**
 * Build the try-order of connected providers/models.
 * Order:
 *   1) Active provider (preferredProvider) if usable
 *   2) Explicit providerPriority list (failover order the user set)
 *   3) Remaining usable routes ranked by free-first / model power
 *   4) Legacy fallbacks list
 * When autoSwitchOnLimit is on, every entry is marked auto so limit errors continue down the chain.
 */
export function candidateChain(settings: AiSettings, providers: ProviderMeta[], opts: { needImages?: boolean } = {}): Candidate[] {
  const auto = settings.autoSwitchOnLimit !== false;
  const usable = providers
    .map((p) => {
      const model = defaultModelFor(p, settings);
      return { p, model, ok: routeEligible(p, model, settings, opts) };
    })
    .filter((x) => x.ok);

  const chain: Candidate[] = [];
  const seen = new Set<string>();
  const push = (p: ProviderMeta, model: string) => {
    const key = `${p.id}::${model}`;
    if (seen.has(key)) return;
    seen.add(key);
    chain.push({ providerId: p.id, model, auto });
  };

  if (settings.preferredProvider) {
    const pref = usable.find((x) => x.p.id === settings.preferredProvider);
    if (pref) push(pref.p, pref.model);
  }

  // User-defined priority chain (after active provider)
  const priority = Array.isArray(settings.providerPriority) ? settings.providerPriority : [];
  for (const id of priority) {
    if (id === settings.preferredProvider) continue;
    const hit = usable.find((x) => x.p.id === id);
    if (hit) push(hit.p, hit.model);
  }

  const rest = usable
    .filter((x) => x.p.id !== settings.preferredProvider && !priority.includes(x.p.id))
    .sort((a, b) => {
      // Optional free-first boost among non-preferred routes
      if (settings.freeFirst) {
        const af = isHardFreeCandidate(a.p, a.model) || a.p.freeTier === "possible" ? 1 : 0;
        const bf = isHardFreeCandidate(b.p, b.model) || b.p.freeTier === "possible" ? 1 : 0;
        if (bf !== af) return bf - af;
      }
      const ps = modelPowerScore(b.model) - modelPowerScore(a.model);
      if (ps) return ps;
      return a.p.name.localeCompare(b.p.name);
    });

  for (const x of rest) push(x.p, x.model);

  // Explicit fallback list (legacy) appends after ranked routes
  const byId = new Map(providers.map((p) => [p.id, p]));
  for (const f of settings.fallbacks || []) {
    const p = byId.get(f.providerId);
    if (!p) continue;
    const model = defaultModelFor(p, settings);
    if (!routeEligible(p, model, settings, opts)) continue;
    push(p, model);
  }

  return chain;
}

export interface FallbackHooks {
  /** ask the user whether to continue with another provider; resolve true to switch */
  askSwitch?: (from: Candidate, to: Candidate, error: AiErrorInfo) => Promise<boolean>;
  onSwitched?: (from: Candidate, to: Candidate, error: AiErrorInfo) => void;
}

export interface FallbackResult { result: AiResult; used: Candidate }

/**
 * Try candidates in order. On limit/auth/transient errors, continue to the next
 * when autoSwitchOnLimit is enabled (and confirmSwitch is off), or when the user
 * confirms via askSwitch. Within one provider, Electron still rotates API keys first.
 */
export async function generateWithFallback(
  chain: Candidate[],
  settings: AiSettings,
  build: (c: Candidate) => NormRequest,
  base: { onChunk?: (d: string) => void; signal?: AbortSignal; onAttempt?: (c: Candidate) => void },
  hooks: FallbackHooks = {},
): Promise<FallbackResult> {
  if (!chain.length)
    throw new AiClientError({
      code: "not_configured",
      message: "No connected provider is ready. Enable at least one provider, save an API key, and pick a model.",
    });
  let lastErr: AiClientError | null = null;
  for (let i = 0; i < chain.length; i++) {
    const c = chain[i];
    if (i > 0) {
      const prev = chain[i - 1];
      const mayAuto = settings.autoSwitchOnLimit !== false && c.auto && !settings.confirmSwitch;
      let go = mayAuto;
      if (!go && settings.confirmSwitch) go = hooks.askSwitch ? await hooks.askSwitch(prev, c, lastErr!.info) : false;
      if (!go) throw lastErr!;
      hooks.onSwitched?.(prev, c, lastErr!.info);
    }
    base.onAttempt?.(c);
    try {
      const result = await generate({ providerId: c.providerId, model: c.model, request: build(c), onChunk: base.onChunk, signal: base.signal });
      return { result, used: c };
    } catch (e) {
      if (!(e instanceof AiClientError)) throw e;
      lastErr = e;
      if (e.info.code === "cancelled" || !FALLBACK_CODES.has(e.info.code) || i === chain.length - 1) throw e;
      // If auto-switch is off and user won't be asked, stop on first failure.
      if (settings.autoSwitchOnLimit === false && !settings.confirmSwitch) throw e;
    }
  }
  throw lastErr!;
}
