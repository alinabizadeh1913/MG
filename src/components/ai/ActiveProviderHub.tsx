"use client";

import { readModelFilter, writeModelFilter, type ModelFilter } from "@/lib/modelFilter";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowDown, ArrowUp, CheckCircle2, Crown, RefreshCw, Save, Sparkles, Zap,
} from "lucide-react";
import type { ProviderMeta } from "@/ai/types";
import { modelAccess, probeModels, modelHealth as loadModelHealth, type ModelHealthEntry } from "@/ai/client";
import registryJson from "../../../electron/ai/registry.json";
import { useAi } from "./aiContext";
import { BrandIcon } from "./BrandIcon";
import ModelPicker from "./ModelPicker";
import ProviderPicker from "./ProviderPicker";
import { Btn, Chip, Field, Spinner, Toggle, cx } from "./ui";

/** Keep in sync with client.ts / freeSafety.js BazaarLink free allow-list. */
const BAZAARLINK_FREE = new Set([
  "qwen/qwen3.7-flash:free",
  "deepseek/deepseek-flash-free:free",
  "nvidia/nemotron-3.5-lightning-free:free",
  "stealth/glyph-cluster:free",
  "auto:free",
]);

type RegProvider = {
  free?: { policy?: string; models?: string[]; rule?: string; dataUse?: string; limits?: string };
  paid?: Array<{ id: string; name?: string }>;
  note?: string;
};

const reg = registryJson as unknown as { providers: Record<string, RegProvider> };

/** Heuristic free vs paid classification for the model hub tabs.
 * Mirrors electron/ai/billing.js free-tier rules so the Free tab matches what Free Only allows. */
export function classifyModelTier(providerId: string, model: string): "free" | "paid" {
  const m = String(model || "").trim().toLowerCase();
  if (!m) return "paid";
  if (providerId === "openrouter" && (m === "openrouter/free" || /:free$/.test(m))) return "free";
  if (providerId === "bazaarlink" && BAZAARLINK_FREE.has(m)) return "free";
  const p = reg.providers[providerId];
  const freeList = (p?.free?.models || []).map((x) => x.toLowerCase());
  if (freeList.includes(m)) return "free";
  const paidList = (p?.paid || []).map((x) => String(x.id || "").toLowerCase());
  if (paidList.includes(m)) return "paid";
  // Unknown/plan-dependent routes remain visible under All, but are not
  // presented as definitely free. A provider-level free plan does not prove
  // that every model or every account tier is non-billable.
  return "paid";
}

function providerLabel(p: ProviderMeta) {
  return p.id === "custom" ? "Custom (OpenAI-compatible)" : p.name;
}

/**
 * Active Provider hub — primary control for which provider+model powers
 * lesson, quiz and chat, plus an explicit failover priority list.
 */
export function ActiveProviderHub({
  compact = false,
  className = "",
}: {
  /** When true, omit the long failover explanation (for Settings tab). */
  compact?: boolean;
  className?: string;
}) {
  const ai = useAi();
  const connected = useMemo(
    () => ai.providers.filter((p) => p.status.configured && p.status.enabled === true),
    [ai.providers],
  );

  const activeId = ai.settings.preferredProvider;
  const activeProvider = connected.find((p) => p.id === activeId) ?? null;

  // Local draft so user can pick provider + model then Save.
  const [draftProviderId, setDraftProviderId] = useState<string>(activeId || connected[0]?.id || "");
  const [draftModel, setDraftModel] = useState<string>("");
  const [modelTab, setModelTabState] = useState<ModelFilter>(readModelFilter);
  const setModelTab = (value: ModelFilter) => { setModelTabState(value); writeModelFilter(value); };
  const [liveModels, setLiveModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelHealth, setModelHealth] = useState<Record<string, ModelHealthEntry>>({});
  const [probingModels, setProbingModels] = useState(false);
  const lastProbeAtRef = React.useRef(0);
  const [savedFlash, setSavedFlash] = useState(false);
  const [access, setAccess] = useState<{ access: "free" | "paid" | "unknown"; basis: string } | null>(null);

  const draftProvider = connected.find((p) => p.id === draftProviderId) ?? null;

  // Sync draft when settings or connected list changes.
  useEffect(() => {
    const nextId = activeId && connected.some((p) => p.id === activeId)
      ? activeId
      : connected[0]?.id || "";
    setDraftProviderId(nextId);
  }, [activeId, connected]);

  useEffect(() => {
    if (!draftProvider) {
      setDraftModel("");
      return;
    }
    const saved = ai.settings.models[draftProvider.id] || draftProvider.suggestedModels[0] || "";
    setDraftModel(saved);
  }, [draftProvider?.id, ai.settings.models, draftProvider]);

  const allModels = useMemo(() => {
    if (!draftProvider) return [] as string[];
    const set = new Set<string>();
    const push = (m?: string) => { if (m && m.trim()) set.add(m.trim()); };
    push(draftModel);
    for (const m of draftProvider.suggestedModels || []) push(m);
    for (const m of liveModels) push(m);
    for (const m of reg.providers[draftProvider.id]?.free?.models || []) push(m);
    for (const row of reg.providers[draftProvider.id]?.paid || []) push(row.id);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [draftProvider, liveModels, draftModel]);

  const freeModels = useMemo(
    () => allModels.filter((m) => classifyModelTier(draftProvider?.id || "", m) === "free"),
    [allModels, draftProvider?.id],
  );
  const paidModels = useMemo(
    () => allModels.filter((m) => classifyModelTier(draftProvider?.id || "", m) === "paid"),
    [allModels, draftProvider?.id],
  );
  const tabModels = modelTab === "all" ? allModels : modelTab === "free" ? freeModels : paidModels;

  // The model check is a metadata-only GET /models (or provider equivalent).
  // It never generates a completion and therefore consumes zero prompt/output tokens.
  const refreshModels = useCallback(async () => {
    if (!draftProvider) {
      setLiveModels([]);
      return;
    }
    setLoadingModels(true);
    try {
      const known = [
        ...(draftProvider.suggestedModels || []),
        ...(reg.providers[draftProvider.id]?.free?.models || []),
        ...(reg.providers[draftProvider.id]?.paid || []).map((x) => x.id),
        draftModel,
      ].filter((x): x is string => !!x);
      const r = await probeModels(draftProvider.id, known);
      // A failed catalogue request is not an empty catalogue. Keep the last
      // successful list so a transient outage never hides previously visible models.
      if (!r.catalogError) setLiveModels(r.liveCatalog || []);
      setModelHealth((prev) => ({ ...prev, ...(r.health || {}) }));
      lastProbeAtRef.current = Date.now();
    } catch {
      // Keep the previous catalogue and health; a network failure is not a
      // reason to hide models or mark them as unavailable.
    } finally {
      setLoadingModels(false);
    }
  }, [draftProvider, draftModel]);

  useEffect(() => {
    void refreshModels();
  }, [refreshModels]);

  // Load the saved health map while the current provider's live catalogue loads.
  useEffect(() => {
    lastProbeAtRef.current = 0;
    if (!draftProvider?.id) { setModelHealth({}); return; }
    let live = true;
    loadModelHealth(draftProvider.id)
      .then((r) => { if (live) setModelHealth((prev) => ({ ...r.health, ...prev })); })
      .catch(() => { if (live) setModelHealth({}); });
    return () => { live = false; };
  }, [draftProvider?.id]);

  // Access chip for selected model.
  useEffect(() => {
    if (!draftProvider || !draftModel) {
      setAccess(null);
      return;
    }
    let live = true;
    modelAccess(draftProvider.id, draftModel)
      .then((a) => { if (live) setAccess(a); })
      .catch(() => { if (live) setAccess({ access: "unknown", basis: "unavailable" }); });
    return () => { live = false; };
  }, [draftProvider?.id, draftModel]);

  // All is the default so no model disappears because its pricing tier is
  // unknown or account-specific. Free/Paid are convenience classifications only.
  const runProbe = useCallback(async () => {
    if (!draftProvider || probingModels) return;
    // Avoid repeated GETs from opening/closing the picker; the Refresh button
    // always bypasses this interval and checks again immediately.
    if (Date.now() - lastProbeAtRef.current < 15_000) return;
    setProbingModels(true);
    try {
      const r = await probeModels(draftProvider.id, allModels);
      if (!r.catalogError) setLiveModels(r.liveCatalog || []);
      setModelHealth((prev) => ({ ...prev, ...(r.health || {}) }));
      lastProbeAtRef.current = Date.now();
    } catch {
      // Preserve existing information; transient errors are not NO ACCESS.
    } finally {
      setProbingModels(false);
    }
  }, [draftProvider, allModels, probingModels]);

  // Priority list: user-ordered, excluding active; then remaining connected.
  const priority = useMemo(() => {
    const raw = Array.isArray(ai.settings.providerPriority) ? ai.settings.providerPriority : [];
    const ids = connected.map((p) => p.id);
    const ordered: string[] = [];
    for (const id of raw) {
      if (ids.includes(id) && id !== activeId && !ordered.includes(id)) ordered.push(id);
    }
    for (const id of ids) {
      if (id !== activeId && !ordered.includes(id)) ordered.push(id);
    }
    return ordered;
  }, [ai.settings.providerPriority, connected, activeId]);

  const movePriority = async (id: string, dir: -1 | 1) => {
    const idx = priority.indexOf(id);
    if (idx < 0) return;
    const next = [...priority];
    const j = idx + dir;
    if (j < 0 || j >= next.length) return;
    [next[idx], next[j]] = [next[j], next[idx]];
    await ai.updateSettings({ providerPriority: next });
  };

  const saveActive = async () => {
    if (!draftProviderId || !draftModel) return;
    const nextPriority = (ai.settings.providerPriority || []).filter((id) => id !== draftProviderId);
    const saved = await ai.updateSettings({
      preferredProvider: draftProviderId,
      models: { [draftProviderId]: draftModel },
      providerPriority: nextPriority,
    });
    if (!saved) return;
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1600);
    window.dispatchEvent(new CustomEvent("margyn-ai-settings-changed", {
      detail: { preferredProvider: draftProviderId, model: draftModel },
    }));
  };

  const clearActive = async () => {
    const saved = await ai.updateSettings({ preferredProvider: null });
    if (!saved) return;
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1600);
    window.dispatchEvent(new CustomEvent("margyn-ai-settings-changed", {
      detail: { preferredProvider: null, model: "", models: ai.settings.models },
    }));
  };

  const dirty =
    draftProviderId !== (activeId || "") ||
    (draftProvider && draftModel !== (ai.settings.models[draftProvider.id] || draftProvider.suggestedModels[0] || ""));

  const paidMode = ai.settings.billingMode === "PAID_ENABLED";

  return (
    <section className={cx("rounded-2xl border border-[var(--mg-accent)]/35 bg-[linear-gradient(160deg,rgb(var(--nm-accent)/.08),var(--mg-surface))] p-3.5 shadow-[0_0_0_1px_rgb(var(--nm-accent)/.06)]", className)}>
      {/* Header */}
      <div className="mb-3 flex flex-wrap items-start gap-2">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--mg-accent)]/15 text-[var(--mg-accent)]">
          <Crown size={16} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-[13px] font-semibold tracking-tight text-[var(--mg-text)]">Active Provider</h3>
            {activeProvider ? (
              <Chip tone="ok">In use</Chip>
            ) : (
              <Chip tone="warn">Automatic ranking</Chip>
            )}
            {paidMode ? <Chip tone="accent">Paid Mode</Chip> : <Chip tone="ok">Free Only</Chip>}
          </div>
          <p className="mt-0.5 text-[10.5px] leading-relaxed text-[var(--mg-muted)]">
            The provider and model chosen here power <strong className="font-medium text-[var(--mg-text)]">lesson</strong>,{" "}
            <strong className="font-medium text-[var(--mg-text)]">quiz</strong> and{" "}
            <strong className="font-medium text-[var(--mg-text)]">chat</strong> everywhere in the app.
            {!compact && " Set a priority list below so limit errors fall through to the next provider in order."}
          </p>
        </div>
      </div>

      {/* Current live status strip */}
      <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)]/70 px-3 py-2">
        {activeProvider ? (
          <>
            <BrandIcon providerId={activeProvider.id} model={ai.settings.models[activeProvider.id]} size={22} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12px] font-semibold text-[var(--mg-text)]">{providerLabel(activeProvider)}</div>
              <div className="truncate text-[10px] text-[var(--mg-muted)]">
                {ai.settings.models[activeProvider.id] || activeProvider.suggestedModels[0] || "No model saved"}
              </div>
            </div>
            <Chip tone="ok"><CheckCircle2 size={11} className="mr-0.5 inline" />Active</Chip>
          </>
        ) : (
          <>
            <Sparkles size={16} className="text-[var(--mg-muted)]" />
            <div className="min-w-0 flex-1 text-[11px] text-[var(--mg-muted)]">
              No fixed active provider — routes are ranked automatically among connected services.
            </div>
          </>
        )}
      </div>

      {!connected.length ? (
        <div className="rounded-xl border border-dashed border-[var(--mg-border)] px-3 py-6 text-center text-[11px] text-[var(--mg-muted)]">
          Connect and enable at least one provider with an API key before choosing an active route.
        </div>
      ) : (
        <div className="space-y-3">
          {/* Free / Paid tabs first — choose tier, then provider + model */}
          <div>
            <div className="mb-1.5 grid grid-cols-3 gap-1 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface-2)] p-1">
              <button
                type="button"
                onClick={() => setModelTab("all")}
                className={cx(
                  "flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-medium transition",
                  modelTab === "all"
                    ? "bg-[var(--mg-bg)] text-[var(--mg-text)] shadow-sm"
                    : "text-[var(--mg-muted)] hover:text-[var(--mg-text)]",
                )}
              >
                <Sparkles size={12} />
                All
                <span className="tabular-nums text-[10px] opacity-70">({allModels.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setModelTab("free")}
                className={cx(
                  "flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-medium transition",
                  modelTab === "free"
                    ? "bg-[var(--mg-bg)] text-[var(--mg-text)] shadow-sm"
                    : "text-[var(--mg-muted)] hover:text-[var(--mg-text)]",
                )}
              >
                <Zap size={12} />
                Free
                <span className="tabular-nums text-[10px] opacity-70">({freeModels.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setModelTab("paid")}
                className={cx(
                  "flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-medium transition",
                  modelTab === "paid"
                    ? "bg-[var(--mg-bg)] text-[var(--mg-text)] shadow-sm"
                    : "text-[var(--mg-muted)] hover:text-[var(--mg-text)]",
                )}
              >
                <Crown size={12} />
                Paid / subscription
                <span className="tabular-nums text-[10px] opacity-70">({paidModels.length})</span>
              </button>
            </div>
            <p className="mb-1.5 text-[10px] leading-relaxed text-[var(--mg-muted)]">
              {modelTab === "all"
                ? "Complete provider catalogue plus saved and recommended model IDs. Models are never hidden just because pricing or account access is unknown."
                : modelTab === "free"
                  ? "Models explicitly listed as free by the registry or marked with a :free route. Provider account tier and limits still apply."
                  : "Known paid models and models not confirmed as free for this account. They remain visible; Free Only may block unverified billing routes."}
            </p>
          </div>

          {/* Provider + model pickers */}
          <div className="grid gap-2.5 sm:grid-cols-2">
            <Field label="Provider">
              <ProviderPicker
                providers={connected}
                value={draftProviderId}
                onChange={(id) => setDraftProviderId(id)}
              />
            </Field>
            <Field
              label="Model"
              hint={modelTab === "all"
                ? "All models returned by the provider, including unclassified or account-specific models."
                : modelTab === "free"
                  ? "Explicitly listed free-tier models and no-cost routes; limits still apply."
                  : "Paid or not-confirmed-free models. Paid Mode requires explicit confirmation."}
            >
              <div className="flex items-center gap-1.5">
                <div className="min-w-0 flex-1">
                  <ModelPicker
                    providerId={draftProviderId || "custom"}
                    value={draftModel}
                    options={tabModels}
                    onChange={setDraftModel}
                    placeholder={loadingModels ? "Loading models…" : "Select a model"}
                    disabled={!draftProvider}
                    health={modelHealth}
                    probing={probingModels}
                    onOpenProbe={() => { void runProbe(); }}
                  />
                </div>
                <Btn
                  size="sm"
                  variant="soft"
                  onClick={() => void refreshModels()}
                  disabled={!draftProvider || loadingModels}
                  title="Refresh model catalogue (zero generation tokens)"
                  aria-label="Refresh models"
                >
                  {loadingModels ? <Spinner /> : <RefreshCw size={13} />}
                </Btn>
              </div>
            </Field>
          </div>

          {tabModels.length === 0 && (
            <div className="rounded-lg border border-dashed border-[var(--mg-border)] px-3 py-3 text-center text-[10.5px] text-[var(--mg-muted)]">
              {loadingModels
                ? "Loading models…"
                : modelTab === "all"
                  ? "No models returned yet. Refresh the provider catalogue or enter a model ID manually."
                  : modelTab === "free"
                    ? "No explicitly listed free models for this provider yet. Check All to see every available model."
                    : "No paid or unverified models listed yet. Check All or enter a model ID manually."}
            </div>
          )}

          {/* Access status for selected model */}
          {draftModel && access && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Chip tone={access.access === "free" ? "ok" : access.access === "paid" ? "warn" : "neutral"}>
                {access.access === "free" ? "Free-plan eligible" : access.access === "paid" ? "Paid model" : "Pricing not verified"}
              </Chip>
              {!paidMode && access.access !== "free" && (
                <Chip tone="bad">Not confirmed free — blocked by Free Only billing protection</Chip>
              )}
              {access.access === "free" && (
                <span className="text-[10px] text-[var(--mg-muted)]">Check the provider account tier; the same model may be billed on a paid plan.</span>
              )}
            </div>
          )}

          {/* Save actions */}
          <div className="flex flex-wrap items-center gap-2">
            <Btn variant="primary" onClick={() => void saveActive()} disabled={!draftProviderId || !draftModel}>
              <Save size={13} />
              {savedFlash ? "Saved" : dirty ? "Save as active" : "Save active provider"}
            </Btn>
            {activeId && (
              <Btn variant="soft" onClick={() => void clearActive()}>
                Clear · use automatic
              </Btn>
            )}
            {dirty && <span className="text-[10px] text-amber-400">Unsaved changes</span>}
          </div>

          {/* Failover priority */}
          <div className="rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface-2)]/80 px-3 py-2.5">
            <div className="mb-1 flex items-center gap-2">
              <div className="text-[11.5px] font-semibold text-[var(--mg-text)]">Failover priority</div>
              <span className="text-[10px] text-[var(--mg-muted)]">After the active provider hits a limit</span>
            </div>
            {!compact && (
              <p className="mb-2 text-[10.5px] leading-relaxed text-[var(--mg-muted)]">
                Order below is the next providers MARGYN tries when the active route is rate-limited, out of quota, or the key fails.
                Within one provider, assigned API keys still rotate first.
              </p>
            )}
            {priority.length === 0 ? (
              <p className="text-[10.5px] text-[var(--mg-muted)]">Only one connected provider — nothing to fall through to yet.</p>
            ) : (
              <ol className="space-y-1">
                {priority.map((id, i) => {
                  const p = connected.find((x) => x.id === id);
                  if (!p) return null;
                  const model = ai.settings.models[id] || p.suggestedModels[0] || "";
                  return (
                    <li
                      key={id}
                      className="flex items-center gap-2 rounded-lg border border-[var(--mg-border)] bg-[var(--mg-bg)] px-2 py-1.5"
                    >
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--mg-surface-2)] text-[10px] font-semibold tabular-nums text-[var(--mg-muted)]">
                        {i + 1}
                      </span>
                      <BrandIcon providerId={id} model={model} size={18} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[11px] font-medium text-[var(--mg-text)]">{providerLabel(p)}</div>
                        <div className="truncate text-[9.5px] text-[var(--mg-muted)]">{model || "Default model"}</div>
                      </div>
                      <div className="flex shrink-0 gap-0.5">
                        <button
                          type="button"
                          aria-label="Move up"
                          disabled={i === 0}
                          onClick={() => void movePriority(id, -1)}
                          className="rounded-md p-1 text-[var(--mg-muted)] hover:bg-[var(--mg-surface-2)] hover:text-[var(--mg-text)] disabled:opacity-30"
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          type="button"
                          aria-label="Move down"
                          disabled={i === priority.length - 1}
                          onClick={() => void movePriority(id, 1)}
                          className="rounded-md p-1 text-[var(--mg-muted)] hover:bg-[var(--mg-surface-2)] hover:text-[var(--mg-text)] disabled:opacity-30"
                        >
                          <ArrowDown size={13} />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}

            <div className="mt-2.5 space-y-1.5 border-t border-[var(--mg-border)] pt-2">
              <Toggle
                checked={ai.settings.autoSwitchOnLimit !== false}
                onChange={(value) => void ai.updateSettings({
                  autoSwitchOnLimit: value,
                  confirmSwitch: value ? false : ai.settings.confirmSwitch,
                })}
                label="Automatic switch on limit"
                hint="On: try the next provider in priority without asking."
              />
              <Toggle
                checked={!!ai.settings.confirmSwitch}
                onChange={(value) => void ai.updateSettings({
                  confirmSwitch: value,
                  autoSwitchOnLimit: value ? false : ai.settings.autoSwitchOnLimit,
                })}
                label="Ask before switching"
                hint="Confirm dialog before moving to the next route."
              />
              <Toggle
                checked={ai.settings.freeFirst !== false}
                onChange={(value) => void ai.updateSettings({ freeFirst: value })}
                label="Prefer free-tier providers in automatic ranking"
                hint="When routes are not in your priority list, boost free-capable providers."
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
