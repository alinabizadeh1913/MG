"use client";
import { BrandIcon } from "./BrandIcon";
import ModelPicker from "./ModelPicker";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity, BadgeCheck, CheckCircle2, ChevronDown, ChevronRight, CircleHelp,
  ClipboardList, Eye, EyeOff, Info, KeyRound, LockKeyhole, Plus, RefreshCw,
  ShieldAlert, ShieldCheck, Trash2, WalletCards, X,
} from "lucide-react";
import type { AiErrorInfo, ProviderMeta } from "@/ai/types";
import {
  addApiKey, AiClientError, assignApiKeys, deleteApiKey, diagnoseProvider,
  listApiKeys, listModels, loadAssignedApiKeys, loadPolicy, loadUsage,
  modelAccess, openOfficialLink, setBillingMode,
  setProviderEnabled, smokeTestModel, testProvider, type ApiKeyMeta, type DiagStep,
  type PolicySnapshot,
} from "@/ai/client";
import registryJson from "../../../electron/ai/registry.json";
import { saveApiKeyVaultMetadata, loadPersonalKeyMagazine, type PersonalKeyEntry } from "@/db/ai";
import { useAi } from "./aiContext";
import { Btn, Chip, Field, Input, Select, Spinner, Toggle, cx } from "./ui";
import { ErrorBanner } from "./ErrorBanner";
import { ProviderUsagePanel } from "./ProviderUsagePanel";
import { ActiveProviderHub, classifyModelTier } from "./ActiveProviderHub";

const PAID_CONFIRMATION = "I UNDERSTAND API CALLS MAY COST MONEY AND I ACCEPT ALL CHARGES";
const DELETE_PREFIX = "DELETE ";
const reg = registryJson as unknown as { providers: Record<string, { links?: Record<string, string>; free?: { policy?: string; models?: string[]; dataUse?: string; limits?: string }; paid?: Array<{ id: string }>; note?: string }> };
const LINK_LABEL: Record<string, string> = { getKey: "Get API key", pricing: "Pricing", billing: "Billing", credits: "Buy credits", rateLimits: "Rate limits", site: "Provider website" };


const MAGAZINE_COMPANY_TO_PROVIDER: Record<string, string> = {
  "Google Gemini": "gemini",
  "Groq": "groq",
  "Cloudflare Workers AI": "cloudflare",
  "Requesty": "requesty",
  "BazaarLink.ai": "bazaarlink",
  "OpenRouter": "openrouter",
  "OpenAI": "openai",
  "Anthropic": "anthropic",
  "DeepSeek": "deepseek",
  "NVIDIA NIM": "custom",
  "AMD Radeon": "custom",
  "Other": "custom",
};

function orderProviders(providers: ProviderMeta[]) {
  return [...providers].sort((a, b) => a.id === "custom" ? -1 : b.id === "custom" ? 1 : a.name.localeCompare(b.name));
}

/** Official links and the longer provider/free-tier text stay collapsed by default. */
function ProviderDetails({ providerId }: { providerId: string }) {
  const links = reg.providers[providerId]?.links ?? {};
  const meta = reg.providers[providerId];
  const keys = Object.keys(links);
  if (!keys.length && !meta?.free?.dataUse && !meta?.free?.limits && !meta?.note) return null;
  return (
    <details className="rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface-2)] px-3 py-2">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-[11px] font-medium text-[var(--mg-muted)]">
        <CircleHelp size={13} /> Pricing, free-tier notes & official links <ChevronDown size={12} className="ml-auto" />
      </summary>
      <div className="mt-2 space-y-2">
        {keys.length > 0 && <div className="flex flex-wrap gap-1.5">{keys.map((k) => <Btn key={k} size="sm" variant="soft" onClick={() => void openOfficialLink(links[k]).catch(() => {})}>{LINK_LABEL[k] ?? k}</Btn>)}</div>}
        {meta?.free?.dataUse && <p className="text-[11px] leading-relaxed text-amber-400">{meta.free.dataUse}</p>}
        {meta?.free?.limits && <p className="text-[11px] leading-relaxed text-[var(--mg-muted)]">{meta.free.limits}</p>}
        {meta?.note && <p className="text-[11px] leading-relaxed text-[var(--mg-muted)]">{meta.note}</p>}
      </div>
    </details>
  );
}

export function BillingMode() {
  const ai = useAi();
  const [policy, setPolicy] = useState<PolicySnapshot | null>(null);
  const [phrase, setPhrase] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showPhrase, setShowPhrase] = useState(false);
  const refresh = useCallback(() => {
    loadPolicy().then((snapshot) => { setPolicy(snapshot); void ai.updateSettings({ billingMode: snapshot.mode }); })
      .catch(() => setPolicy({ mode: "FREE_ONLY", attested: [], dailyPageTarget: 40, reviewed: "built-in", protection: "EXPLICIT_BILLING_MODE" }));
  }, [ai.updateSettings]);
  useEffect(() => { refresh(); }, [refresh]);
  const paid = policy?.mode === "PAID_ENABLED";
  const activatePaid = async () => {
    setBusy(true); setError("");
    try { const snapshot = await setBillingMode("PAID_ENABLED", phrase); setPolicy(snapshot); void ai.updateSettings({ billingMode: snapshot.mode }); setPhrase(""); }
    catch (e) { setError(e instanceof AiClientError ? e.info.message : "Could not enable Paid Mode."); }
    finally { setBusy(false); }
  };
  const activateFree = async () => {
    setBusy(true); setError("");
    try { const snapshot = await setBillingMode("FREE_ONLY"); setPolicy(snapshot); void ai.updateSettings({ billingMode: snapshot.mode }); setPhrase(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not enable Free Mode."); }
    finally { setBusy(false); }
  };
  return (
    <section className={cx("relative overflow-hidden rounded-2xl border p-3.5", paid ? "border-amber-500/35 bg-[linear-gradient(135deg,rgba(245,158,11,.10),var(--mg-surface))]" : "border-emerald-500/25 bg-[linear-gradient(135deg,rgba(16,185,129,.10),var(--mg-surface))]")}>
      <div className="flex items-center gap-2">
        <span className={cx("flex h-9 w-9 items-center justify-center rounded-xl", paid ? "bg-amber-500/15 text-amber-400" : "bg-emerald-500/15 text-emerald-400")}>{paid ? <WalletCards size={17} /> : <ShieldCheck size={17} />}</span>
        <div className="min-w-0 flex-1"><div className="text-[13px] font-semibold text-[var(--mg-text)]">API billing mode</div><div className="text-[10.5px] text-[var(--mg-muted)]">{paid ? "Paid API usage is enabled" : "Free-only protection is active by default"}</div></div>
        <Chip tone={paid ? "warn" : "ok"}>{paid ? "PAID ENABLED" : "FREE ONLY"}</Chip>
      </div>
      {paid ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/5 p-2.5">
          <p className="text-[11px] leading-relaxed text-[var(--mg-muted)]">Paid and unverified routes may incur provider charges. The app will still never override provider-side billing controls.</p>
          <Btn size="sm" variant="soft" onClick={activateFree} disabled={busy}>{busy ? <Spinner /> : <ShieldCheck size={13} />}Switch back to Free Only</Btn>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          <p className="text-[11px] leading-relaxed text-[var(--mg-muted)]">Free Only allows exact models listed as free and routes with a verified no-paid-fallback guarantee. Other models stay visible in All but require Paid Mode. A provider's model list cannot reveal whether your account is on its free or paid plan; verify account billing before use.</p>
          <button type="button" onClick={() => setDetailsOpen((v) => !v)} className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--mg-muted)] hover:text-[var(--mg-text)]"><Info size={12} />Show paid-usage confirmation <ChevronDown size={12} className={detailsOpen ? "rotate-180" : ""} /></button>
          {detailsOpen && <div className="space-y-2 rounded-xl border border-amber-500/20 bg-amber-500/5 p-3">
            <p className="text-[11px] leading-relaxed text-amber-300">Enabling this mode may cause real charges on any provider account connected to a paid model. MARGYN cannot cap or guarantee upstream spending. Check model pricing and provider billing limits first.</p>
            <Field label="Type the full confirmation phrase to enable Paid Mode" hint="The phrase must match exactly. Paid Mode is never enabled by a normal click.">
              <div className="flex gap-2"><Input value={phrase} onChange={(e) => setPhrase(e.target.value)} type={showPhrase ? "text" : "password"} autoComplete="off" placeholder={PAID_CONFIRMATION} /><Btn size="sm" variant="soft" onClick={() => setShowPhrase((v) => !v)} aria-label="Show confirmation phrase">{showPhrase ? <EyeOff size={13} /> : <Eye size={13} />}</Btn></div>
            </Field>
            <Btn variant="primary" onClick={activatePaid} disabled={busy || phrase.trim() !== PAID_CONFIRMATION}>{busy ? <Spinner /> : <WalletCards size={13} />}Enable Paid Mode</Btn>
          </div>}
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-[11px] text-red-400">{error}</p>}
      <details className="mt-3 border-t border-[var(--mg-border)] pt-2">
        <summary className="cursor-pointer list-none text-[10.5px] text-[var(--mg-muted)]">Advanced billing and safety notes</summary>
        <p className="mt-2 text-[10.5px] leading-relaxed text-[var(--mg-muted)]">Free Only permits exact allow-listed models and verified no-paid-fallback routes. It cannot detect a provider account's billing tier; the same model may be free on one account plan and paid on another. Paid Mode permits paid and unknown routes after explicit confirmation. For the BazaarLink free route MARGYN continues sending <code className="rounded bg-black/20 px-1 py-0.5 text-emerald-300">X-Free-Fallback: false</code> and rejects reported paid downgrades. A gateway's own implementation and pricing terms remain authoritative.</p>
      </details>
    </section>
  );
}

function ApiKeyVault({ providers, keys, onRefresh, onProvidersRefresh }: { providers: ProviderMeta[]; keys: ApiKeyMeta[]; onRefresh: () => Promise<void>; onProvidersRefresh: () => Promise<void> }) {
  const ordered = orderProviders(providers);
  const [name, setName] = useState("");
  const [providerId, setProviderId] = useState(ordered[0]?.id || "custom");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("https://api.bazaarlink.ai/v1");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deletePhrase, setDeletePhrase] = useState("");
  const [showNewKey, setShowNewKey] = useState(false);
  const [magazine, setMagazine] = useState<PersonalKeyEntry[]>([]);
  const [magazinePick, setMagazinePick] = useState("");
  const selected = providers.find((p) => p.id === providerId);
  const pendingDelete = keys.find((k) => k.id === deleteId);
  const matchingPhrase = pendingDelete ? `${DELETE_PREFIX}${pendingDelete.name.toUpperCase()}` : "";

  useEffect(() => {
    void loadPersonalKeyMagazine().then(setMagazine).catch(() => setMagazine([]));
  }, []);

  const applyMagazineEntry = (id: string) => {
    setMagazinePick(id);
    if (!id) return;
    const entry = magazine.find((m) => m.id === id);
    if (!entry) return;
    setApiKey(entry.apiKey || "");
    if (entry.label) setName(entry.label);
    const mapped = MAGAZINE_COMPANY_TO_PROVIDER[entry.company] || "";
    if (mapped && providers.some((p) => p.id === mapped)) {
      setProviderId(mapped);
      if (mapped === "cloudflare") {
        setBaseUrl(entry.baseUrl?.trim() || "https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1");
      } else if (mapped === "custom" || mapped === "bazaarlink") {
        setBaseUrl(entry.baseUrl?.trim() || (mapped === "bazaarlink" ? "https://api.bazaarlink.ai/v1" : entry.baseUrl || ""));
      }
      // customBase providers need base URL from entry when available
      const meta = providers.find((p) => p.id === mapped);
      if (meta?.customBase && entry.baseUrl?.trim()) setBaseUrl(entry.baseUrl.trim());
    } else if (entry.baseUrl?.trim()) {
      // Unknown company with a base URL → prefer Custom and fill URL
      if (providers.some((p) => p.id === "custom")) {
        setProviderId("custom");
        setBaseUrl(entry.baseUrl.trim());
      }
    }
    setShowNewKey(true);
  };

  const save = async () => {
    setBusy(true); setMessage(""); setError("");
    try {
      const r = await addApiKey({ name, providerId, apiKey, baseUrl: selected?.customBase ? baseUrl : undefined });
      setName(""); setApiKey(""); setMagazinePick("");
      setMessage(r.persisted ? `API key encrypted and saved in the local vault.${selected?.status.enabled ? "" : " Now switch this provider On under Provider availability."}` : "Secure OS encryption is unavailable; this key is available for this session only and was not written in plain text.");
      await onRefresh(); await onProvidersRefresh();
    } catch (e) { setError(e instanceof AiClientError ? e.info.message : "Could not save API key."); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!deleteId) return;
    setBusy(true); setError("");
    try {
      await deleteApiKey(deleteId, "CONFIRM");
      setDeleteId(null);
      setDeletePhrase("");
      await onRefresh();
      await onProvidersRefresh();
    } catch (e) {
      setError(e instanceof AiClientError ? e.info.message : "Could not delete API key.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="overflow-hidden rounded-2xl border border-[var(--mg-border)] bg-[linear-gradient(145deg,var(--mg-surface),var(--mg-surface-2))] shadow-[0_12px_35px_rgba(0,0,0,.16)]">
      <div className="flex items-center gap-3 border-b border-[var(--mg-border)] px-3.5 py-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--mg-accent)]/15 text-[var(--mg-accent)]"><KeyRound size={18} /></span>
        <div className="min-w-0 flex-1"><div className="text-[13px] font-semibold text-[var(--mg-text)]">API Key Vault</div><div className="text-[10.5px] text-[var(--mg-muted)]">Named keys · reusable across models · encrypted at rest</div></div>
        <Chip tone="accent">{keys.length} saved</Chip>
      </div>
      <div className="space-y-3 p-3.5">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Field label="Key name (optional)" hint="Leave blank to generate a random 8-character label (letters and numbers)."><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. OpenAI Main · Backup 01 (optional)" /></Field>
          <Field label="Provider"><Select value={providerId} onChange={(e) => {
            const id = e.target.value;
            setProviderId(id);
            if (id === "cloudflare") setBaseUrl("https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1");
            else if (id === "custom") setBaseUrl("https://api.bazaarlink.ai/v1");
            else setBaseUrl("");
          }}>
            {ordered.map((p) => <option key={p.id} value={p.id}>{p.id === "custom" ? "Custom / OpenAI-compatible" : p.name}</option>)}
          </Select></Field>
        </div>
        {selected?.customBase && (
          <Field
            label="Base URL"
            hint={providerId === "cloudflare"
              ? "Replace YOUR_ACCOUNT_ID with your Cloudflare Account ID from the dashboard URL."
              : "OpenAI-compatible base URL ending in /v1"}
          >
            <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={providerId === "cloudflare" ? "https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1" : "https://api.example.com/v1"} spellCheck={false} />
            <div className="mt-1 flex flex-wrap items-center gap-2 text-[10.5px]">
              {providerId === "cloudflare" ? (
                <>
                  <a href="https://dash.cloudflare.com" target="_blank" rel="noreferrer" className="text-[var(--mg-accent)] underline">dash.cloudflare.com</a>
                  <button type="button" onClick={() => setBaseUrl("https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1")} className="text-[var(--mg-muted)] hover:text-[var(--mg-text)]">Reset Cloudflare template</button>
                </>
              ) : (
                <>
                  <a href="https://bazaarlink.ai" target="_blank" rel="noreferrer" className="text-[var(--mg-accent)] underline">bazaarlink.ai</a>
                  <button type="button" onClick={() => setBaseUrl("https://api.bazaarlink.ai/v1")} className="text-[var(--mg-muted)] hover:text-[var(--mg-text)]">Use BazaarLink API endpoint</button>
                </>
              )}
            </div>
          </Field>
        )}
        <Field
          label="From personal magazine"
          hint={magazine.length ? "Pick a key you saved under AI Settings → Personal API key magazine." : "Magazine is empty. Add keys in AI Settings → Personal API key magazine first."}
        >
          <Select value={magazinePick} onChange={(e) => applyMagazineEntry(e.target.value)} disabled={!magazine.length}>
            <option value="">{magazine.length ? "Select a saved key…" : "No keys in magazine"}</option>
            {magazine.map((m) => (
              <option key={m.id} value={m.id}>{m.label || m.company} · {m.company}</option>
            ))}
          </Select>
        </Field>
        <Field label="API key" hint="Paste manually or select from the magazine above. The secret is sent only to the Electron main process and never returned to this screen.">
          <div className="flex gap-2"><Input type={showNewKey ? "text" : "password"} autoComplete="new-password" spellCheck={false} value={apiKey} onChange={(e) => { setApiKey(e.target.value); setMagazinePick(""); }} placeholder="Paste API key" /><Btn size="sm" variant="soft" onClick={() => setShowNewKey((v) => !v)} aria-label="Show API key">{showNewKey ? <EyeOff size={13} /> : <Eye size={13} />}</Btn></div>
        </Field>
        <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-[10.5px] text-[var(--mg-muted)]">No fixed key limit. Add as many named keys as needed.</p><Btn variant="primary" onClick={save} disabled={busy || !apiKey.trim() || (selected?.customBase && !baseUrl.trim())}>{busy ? <Spinner /> : <Plus size={14} />}Save key to vault</Btn></div>
        {message && <p className="text-[11px] text-emerald-400">{message}</p>}
        {error && <p role="alert" className="text-[11px] text-red-400">{error}</p>}
        <div className="border-t border-[var(--mg-border)] pt-3">
          <div className="mb-2 flex items-center justify-between gap-2"><div className="text-[11.5px] font-semibold text-[var(--mg-text)]">Your saved API keys</div><Btn size="sm" variant="ghost" onClick={() => void onRefresh()}><RefreshCw size={12} />Refresh</Btn></div>
          {keys.length === 0 ? <div className="rounded-xl border border-dashed border-[var(--mg-border)] px-3 py-5 text-center"><LockKeyhole size={19} className="mx-auto mb-1 text-[var(--mg-muted)]" /><p className="text-[11px] text-[var(--mg-muted)]">Your vault is empty. Add an API key above; its name is optional.</p></div> :
            <div className="space-y-2">
              {keys.map((k) => {
                const p = providers.find((x) => x.id === k.providerId);
                return <div key={k.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)] px-3 py-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--mg-surface-2)] text-[var(--mg-muted)]"><BrandIcon providerId={p?.id || k.providerId} size={21} framed={false} /></span>
                  <div className="min-w-0 flex-1"><div className="truncate text-[11.5px] font-semibold text-[var(--mg-text)]">{k.name}</div><div className="truncate text-[10px] text-[var(--mg-muted)]">{p?.name || k.providerId}{k.baseUrl ? ` · ${k.baseUrl}` : ""}</div></div>
                  <Chip tone={k.usable ? (k.persisted ? "ok" : "warn") : "bad"}>{!k.usable ? "Locked" : k.persisted ? "Encrypted" : "Session only"}</Chip>
                  <Btn size="sm" variant="danger" onClick={() => { setDeleteId(k.id); setDeletePhrase(""); }}><Trash2 size={12} />Delete</Btn>
                  {deleteId === k.id && (
                    <div className="basis-full rounded-lg border border-red-500/25 bg-red-500/5 p-2.5">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <p className="text-[11px] font-medium text-red-300">
                          Delete &ldquo;{k.name}&rdquo; permanently? This cannot be undone.
                        </p>
                        <button
                          type="button"
                          onClick={() => { setDeleteId(null); setDeletePhrase(""); }}
                          aria-label="Cancel delete"
                        >
                          <X size={13} />
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Btn size="sm" variant="danger" onClick={remove} disabled={busy}>
                          {busy ? <Spinner /> : <Trash2 size={12} />}
                          Yes, delete
                        </Btn>
                        <Btn size="sm" onClick={() => { setDeleteId(null); setDeletePhrase(""); }}>
                          Cancel
                        </Btn>
                      </div>
                    </div>
                  )}
                </div>;
              })}
            </div>}
        </div>
        <div className="flex items-start gap-2 rounded-xl bg-[var(--mg-surface-2)] px-3 py-2.5 text-[10.5px] leading-relaxed text-[var(--mg-muted)]"><LockKeyhole size={13} className="mt-0.5 shrink-0 text-emerald-400" />Secrets are encrypted by Electron safeStorage and the operating system keychain/DPAPI. Ciphertext and key metadata are kept in the local app-data vault; raw API keys are never written to SQLite, exports, renderer state after save, or logs. If OS encryption is unavailable, new keys stay in memory for this session only.</div>
      </div>
    </section>
  );
}

function ProviderSwitchboard({ providers, onRefresh }: { providers: ProviderMeta[]; onRefresh: () => Promise<void> }) {
  const ai = useAi();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const ordered = orderProviders(providers);
  const update = async (id: string, enabled: boolean) => {
    setBusyId(id); setError("");
    try {
      await setProviderEnabled(id, enabled);
      await onRefresh();
      await ai.updateSettings({
        providerAvailability: { [id]: enabled },
        ...(!enabled && ai.settings.preferredProvider === id ? { preferredProvider: null } : {}),
      });
    }
    catch (e) { setError(e instanceof AiClientError ? e.info.message : "Could not update provider."); }
    finally { setBusyId(null); }
  };
  return <section className="rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-3">
    <div className="mb-2 flex items-center gap-2"><ClipboardList size={15} className="text-[var(--mg-accent)]" /><div className="text-[12px] font-semibold text-[var(--mg-text)]">Provider availability</div><span className="ml-auto text-[10px] text-[var(--mg-muted)]">All providers start OFF · enable only the services you use</span></div>
    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">{ordered.map((p) => <div key={p.id} className="flex items-center justify-between gap-2 rounded-lg bg-[var(--mg-surface-2)] px-2.5 py-2"><div className="min-w-0"><div className="truncate text-[11px] font-medium text-[var(--mg-text)]">{p.id === "custom" ? "Custom / OpenAI-compatible" : p.name}</div><div className="text-[9.5px] text-[var(--mg-muted)]">{p.status.configured ? `${p.status.keyCount || 1} key(s) available` : "No key connected"}</div></div>{busyId === p.id ? <Spinner /> : <Toggle checked={p.status.enabled === true} onChange={(v) => void update(p.id, v)} label={p.status.enabled === true ? "On" : "Off"} />}</div>)}</div>
    {error && <p role="alert" className="mt-2 text-[10.5px] text-red-400">{error}</p>}
  </section>;
}

function AccessRow({ providerId, model }: { providerId: string; model: string }) {
  const [access, setAccess] = useState<{ access: "free" | "paid" | "unknown"; basis: string } | null>(null);
  const [paidEnabled, setPaidEnabled] = useState(false);
  useEffect(() => {
    let live = true;
    setAccess(null);
    Promise.all([modelAccess(providerId, model), loadPolicy()]).then(([a, p]) => {
      if (!live) return;
      setAccess(a); setPaidEnabled(p.mode === "PAID_ENABLED");
    }).catch(() => { if (live) { setAccess({ access: "unknown", basis: "guard-unavailable" }); setPaidEnabled(false); } });
    return () => { live = false; };
  }, [providerId, model]);
  if (!model) return null;
  const isFree = access?.access === "free";
  const allowed = isFree || paidEnabled;
  const label = isFree
    ? "Free-plan eligible"
    : access?.access === "paid"
      ? "Paid model"
      : "Pricing not verified";
  return <div className="rounded-xl border border-[var(--mg-border)] bg-[linear-gradient(135deg,var(--mg-surface-2),var(--mg-bg))] px-3 py-2.5">
    <div className="flex flex-wrap items-center gap-1.5"><Chip tone={isFree ? "ok" : allowed ? "warn" : "bad"}>{label}</Chip><Chip tone={allowed ? "ok" : "bad"}>{allowed ? "Available in current billing mode" : "Blocked in Free Only"}</Chip></div>
    <p className="mt-1.5 text-[10.5px] leading-relaxed text-[var(--mg-muted)]">{isFree
      ? `${reg.providers[providerId]?.free?.limits || "This exact model is listed as free-tier eligible."} MARGYN cannot inspect the account billing tier; the same model may be billable on a paid plan.`
      : allowed
        ? "Paid Mode is explicitly enabled. This model may incur charges under the provider's current pricing and account settings."
        : "This route is marked paid or has no free-tier record. Pick an explicitly listed free route, or enable Paid Mode above if you accept charges."}</p>
  </div>;
}

type Usage = Awaited<ReturnType<typeof loadUsage>>;
function ProviderCard({ p, usage, keys, onKeysRefresh }: { p: ProviderMeta; usage?: Usage[string]; keys: ApiKeyMeta[]; onKeysRefresh: () => Promise<void> }) {
  const ai = useAi();
  const [open, setOpen] = useState(p.id === "custom" || (!p.status.configured && ai.providers.every((x) => !x.status.configured)));
  const [busy, setBusy] = useState<null | "test" | "diag" | "models" | "assign" | "smoke">(null);
  const [err, setErr] = useState<AiErrorInfo | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const [steps, setSteps] = useState<DiagStep[] | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [manualModel, setManualModel] = useState(p.suggestedModels.length === 0);
  const [assignedIds, setAssignedIds] = useState<string[]>([]);
  const model = ai.settings.models[p.id] || p.suggestedModels[0] || "";
  const modelKeys = useMemo(() => keys.filter((k) => k.providerId === p.id && k.usable), [keys, p.id]);
  const isActive = ai.settings.preferredProvider === p.id;
  const [modelTab, setModelTab] = useState<"all" | "free" | "paid">("all");
  const fail = (e: unknown) => setErr(e instanceof AiClientError ? e.info : { code: "unknown", message: "Unexpected error." });
  const setModel = (m: string) => {
    void ai.updateSettings({ models: { [p.id]: m } }).then((saved) => {
      if (saved) {
        window.dispatchEvent(new CustomEvent("margyn-ai-settings-changed", {
          detail: { modelProvider: p.id },
        }));
      }
    });
  };
  const fetchModels = async () => { setBusy("models"); setErr(null); try { setModels((await listModels(p.id, true)).models); setManualModel(false); } catch (e) { fail(e); } finally { setBusy(null); } };
  const test = async () => { setBusy("test"); setErr(null); setOkMsg(null); setSteps(null); try { const r = await testProvider(p.id); setModels(r.models); setOkMsg(`Connected in ${r.latencyMs} ms · ${r.modelCount} models available. This test makes no generation request.`); } catch (e) { fail(e); } finally { setBusy(null); } };
  const smoke = async () => {
    if (!model.trim()) { setErr({ code: "unsupported_model", message: "Choose a model first." }); return; }
    if (typeof window !== "undefined" && !window.confirm(`Send one real, short request to ${p.name} using ${model}? This may consume API quota or incur a charge under your provider account.`)) return;
    setBusy("smoke"); setErr(null); setOkMsg(null); setSteps(null);
    try {
      const r = await smokeTestModel(p.id, model);
      setOkMsg(`Real response successful · ${r.latencyMs} ms · ${r.model} · response: ${r.response}`);
    } catch (e) { fail(e); } finally { setBusy(null); }
  };
  const diag = async () => { setBusy("diag"); setErr(null); setOkMsg(null); try { setSteps((await diagnoseProvider(p.id)).steps); } catch (e) { fail(e); } finally { setBusy(null); } };
  useEffect(() => {
    let live = true;
    loadAssignedApiKeys(p.id, model).then((r) => { if (live) setAssignedIds(r.keyIds); }).catch(() => { if (live) setAssignedIds([]); });
    return () => { live = false; };
  }, [p.id, model, keys.length]);
  const changeAssigned = async (id: string, checked: boolean) => {
    const next = checked ? [...assignedIds, id] : assignedIds.filter((x) => x !== id);
    setAssignedIds(next); setBusy("assign"); setErr(null);
    try { await assignApiKeys(p.id, model, next); await onKeysRefresh(); }
    catch (e) { fail(e); setAssignedIds(assignedIds); }
    finally { setBusy(null); }
  };
  const modelOptions = Array.from(new Set([
    model,
    ...p.suggestedModels,
    ...models,
    ...(reg.providers[p.id]?.free?.models || []),
    ...(reg.providers[p.id]?.paid || []).map((x) => x.id),
  ].filter(Boolean)));
  const freeOptions = modelOptions.filter((m) => classifyModelTier(p.id, m) === "free");
  const paidOptions = modelOptions.filter((m) => classifyModelTier(p.id, m) === "paid");
  const tabOptions = modelTab === "all" ? modelOptions : modelTab === "free" ? freeOptions : paidOptions;
  return <section className={cx("rounded-xl border bg-[var(--mg-surface)]", isActive ? "border-[var(--mg-accent)]/50 ring-1 ring-[var(--mg-accent)]/20" : "border-[var(--mg-border)]", p.status.enabled === false && "opacity-65")}>
    <div className="flex items-center gap-2 px-3 py-2.5">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-[var(--mg-accent)]">
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <BrandIcon providerId={p.id} size={22} /><span className="truncate text-[12.5px] font-semibold text-[var(--mg-text)]">{p.id === "custom" ? "Custom (OpenAI-compatible)" : p.name}</span>
        {isActive && <Chip tone="ok">Active</Chip>}
        {p.id === "custom" && !isActive && <Chip tone="accent">OpenAI-compatible</Chip>}
        {p.status.configured ? <Chip tone={p.status.persisted ? "ok" : "warn"}>{p.status.persisted ? "Connected" : "Session only"}</Chip> : p.status.stale ? <Chip tone="warn">Re-enter key</Chip> : <Chip>Not connected</Chip>}
      </button>
      {p.status.enabled === false && <Chip tone="bad">Disabled</Chip>}
      <span className="text-[10px] text-[var(--mg-muted)]">{p.status.keyCount || 0} keys</span>
    </div>
    {open && <div className="space-y-3 border-t border-[var(--mg-border)] px-3 py-3">
      <p className="text-[11px] leading-relaxed text-[var(--mg-muted)]">{p.id === "custom" ? "Connect an OpenAI-compatible endpoint. BazaarLink.ai is supported through https://api.bazaarlink.ai/v1; you can also use another compatible service or gateway." : p.note}</p>
      <ProviderDetails providerId={p.id} />
      {p.status.configured && <>
        <div className="mb-1 grid grid-cols-3 gap-1 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface-2)] p-1">
          <button type="button" onClick={() => setModelTab("all")} className={cx("flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-medium transition", modelTab === "all" ? "bg-[var(--mg-bg)] text-[var(--mg-text)] shadow-sm" : "text-[var(--mg-muted)] hover:text-[var(--mg-text)]")}>
            All <span className="tabular-nums opacity-70">({modelOptions.length})</span>
          </button>
          <button type="button" onClick={() => setModelTab("free")} className={cx("flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-medium transition", modelTab === "free" ? "bg-[var(--mg-bg)] text-[var(--mg-text)] shadow-sm" : "text-[var(--mg-muted)] hover:text-[var(--mg-text)]")}>
            Free <span className="tabular-nums opacity-70">({freeOptions.length})</span>
          </button>
          <button type="button" onClick={() => setModelTab("paid")} className={cx("flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-medium transition", modelTab === "paid" ? "bg-[var(--mg-bg)] text-[var(--mg-text)] shadow-sm" : "text-[var(--mg-muted)] hover:text-[var(--mg-text)]")}>
            Paid / unverified <span className="tabular-nums opacity-70">({paidOptions.length})</span>
          </button>
        </div>
        <Field label="Model" hint={modelTab === "all" ? "Every returned, saved and suggested model. Unknown pricing never hides a model." : modelTab === "free" ? "Explicitly listed free routes; provider account tier and limits still apply." : "Paid or not-confirmed-free models remain visible here."}>
          <div className="flex items-center gap-2">
            {manualModel ? <div className="flex min-w-0 flex-1 gap-1.5"><Input value={model} onChange={(e) => void setModel(e.target.value)} placeholder="provider/model-id" spellCheck={false} /><Btn size="sm" variant="soft" onClick={() => setManualModel(false)}>List</Btn></div> : <ModelPicker providerId={p.id} value={model} options={tabOptions} onChange={setModel} className="flex-1" />}
            <Btn onClick={fetchModels} disabled={busy !== null} aria-label="Load models from provider" title="Load the live model list">{busy === "models" ? <Spinner /> : <RefreshCw size={13} />}</Btn>
          </div>
        </Field>
        <AccessRow providerId={p.id} model={model} />
        <Toggle
          checked={isActive}
          onChange={(v) => {
            const preferred = v ? p.id : null;
            void ai.updateSettings({ preferredProvider: preferred }).then((saved) => {
              if (!saved) return;
              window.dispatchEvent(new CustomEvent("margyn-ai-settings-changed"));
            });
          }}
          label="Use as active provider"
          hint="Lesson, quiz and chat will use this provider's saved model first."
        />
        <div className="rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface-2)] p-3">
          <div className="mb-1 flex items-center justify-between gap-2"><div className="text-[11.5px] font-semibold text-[var(--mg-text)]">Key rotation order for this model</div><Chip tone="accent">Multi-key</Chip></div>
          <p className="mb-2 text-[10.5px] leading-relaxed text-[var(--mg-muted)]">Select multiple saved keys. MARGYN tries them in this order and moves to the next one on authentication, quota or rate-limit errors before any answer text is streamed.</p>
          {modelKeys.length ? <div className="space-y-1.5">{modelKeys.map((k) => <label key={k.id} className="flex cursor-pointer items-center gap-2 rounded-lg bg-[var(--mg-bg)] px-2.5 py-2"><input type="checkbox" checked={assignedIds.includes(k.id)} onChange={(e) => void changeAssigned(k.id, e.target.checked)} disabled={busy === "assign"} className="accent-[var(--mg-accent)]" /><span className="min-w-0 flex-1 truncate text-[11px] text-[var(--mg-text)]">{k.name}</span>{assignedIds.includes(k.id) && <span className="text-[9.5px] text-[var(--mg-muted)]">Order {assignedIds.indexOf(k.id) + 1}</span>}{!k.persisted && <Chip tone="warn">Session</Chip>}</label>)}</div> : <p className="rounded-lg border border-dashed border-[var(--mg-border)] px-3 py-3 text-center text-[10.5px] text-[var(--mg-muted)]">No saved keys for this provider yet. Add them in the API Key Vault above.</p>}
          {busy === "assign" && <p className="mt-1 text-[10px] text-[var(--mg-muted)]">Saving key order…</p>}
        </div>
        <div className="flex flex-wrap gap-1.5"><Btn variant="soft" onClick={test} disabled={busy !== null}>{busy === "test" ? <Spinner /> : <CheckCircle2 size={13} />}Test connection</Btn><Btn variant="soft" onClick={smoke} disabled={busy !== null || !model.trim()}>{busy === "smoke" ? <Spinner /> : <CheckCircle2 size={13} />}Test real response</Btn><Btn variant="soft" onClick={diag} disabled={busy !== null}>{busy === "diag" ? <Spinner /> : <Activity size={13} />}Diagnose</Btn></div>
      </>}
      {!p.status.configured && <p className="text-[10.5px] text-[var(--mg-muted)]">Add a named key in the API Key Vault above and select this provider.</p>}
      {!p.status.persisted && p.status.configured && <div className="flex items-start gap-1.5 text-[10.5px] text-amber-400"><ShieldAlert size={13} className="mt-0.5 shrink-0" />At least one key is available only for this session because secure OS encryption is unavailable or the selected key is session-only.</div>}
      {okMsg && <p className="text-[11px] text-emerald-400">{okMsg}</p>}
      {err && <ErrorBanner error={err} handlers={{ diagnose: diag, retry: test, openProviders: () => setOpen(true) }} onDismiss={() => setErr(null)} />}
      {steps && <ul className="space-y-1 rounded-lg bg-[var(--mg-bg)] p-2.5 text-[11px]">{steps.map((s, i) => <li key={i} className={cx("flex gap-2", s.ok ? "text-emerald-400" : "text-red-400")}><span>{s.ok ? "✓" : "✗"}</span><span className="text-[var(--mg-muted)]">{s.detail}</span></li>)}</ul>}
      {usage && usage.requests > 0 && <div className="text-[10.5px] text-[var(--mg-muted)]">This session: {usage.requests} request(s), ~{usage.inputTokens.toLocaleString()} input / {usage.outputTokens.toLocaleString()} output tokens{usage.errors ? `, ${usage.errors} error(s)` : ""}.</div>}
    </div>}
  </section>;
}

export function ProviderSetup() {
  const ai = useAi();
  const [usage, setUsage] = useState<Usage>({});
  const [keys, setKeys] = useState<ApiKeyMeta[]>([]);
  const refreshUsage = useCallback(() => { loadUsage().then(setUsage).catch(() => {}); }, []);
  const refreshKeys = useCallback(async () => { try { const rows = (await listApiKeys()).keys; setKeys(rows); await saveApiKeyVaultMetadata(rows); } catch {} }, []);
  const refreshProviders = useCallback(async () => { await ai.refreshProviders(); }, [ai.refreshProviders]);
  useEffect(() => { refreshUsage(); }, [refreshUsage, ai.providers]);
  useEffect(() => { void refreshKeys(); }, [refreshKeys]);
  const providers = useMemo(() => orderProviders(ai.providers), [ai.providers]);
  return <div className="space-y-3 p-3">
    {/* 1) Active provider first — clearest entry point for route choice */}
    <ActiveProviderHub />
    <BillingMode />
    <ProviderUsagePanel providers={providers} />
    <ApiKeyVault providers={providers} keys={keys} onRefresh={refreshKeys} onProvidersRefresh={refreshProviders} />
    <ProviderSwitchboard providers={providers} onRefresh={refreshProviders} />
    <div className="rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] px-3 py-3">
      <div className="mb-2 text-[12px] font-semibold text-[var(--mg-text)]">Generation preferences</div>
      <Field label="Default output language" hint="Leave empty to follow the language of the PDF."><Input value={ai.settings.language} onChange={(e) => void ai.updateSettings({ language: e.target.value })} placeholder="e.g. Persian, English" /></Field>
    </div>
    <div className="flex items-center gap-2 px-1">
      <BadgeCheck size={14} className="text-[var(--mg-accent)]" />
      <span className="text-[11px] font-semibold text-[var(--mg-text)]">Provider details & keys</span>
      <span className="ml-auto text-[10px] text-[var(--mg-muted)]">Connect keys, test, assign rotation</span>
    </div>
    {providers.map((p) => <ProviderCard key={p.id} p={p} usage={usage[p.id]} keys={keys} onKeysRefresh={refreshKeys} />)}
    {!ai.secureStorage && <div className="flex items-start gap-1.5 rounded-xl border border-amber-500/25 bg-amber-500/5 p-3 text-[10.5px] leading-relaxed text-amber-300"><ShieldAlert size={13} className="mt-0.5 shrink-0" />Secure storage is unavailable on this system. API key secrets are not persisted in plaintext; newly added keys stay in memory only until the app closes.</div>}
  </div>;
}
