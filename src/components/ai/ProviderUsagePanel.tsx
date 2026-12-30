"use client";
/**
 * Live provider capacity panel.
 * Sources (all real, never invented quotas):
 *  1. Session counters from the Electron AI engine (requests / tokens / errors / last rate-limit headers).
 *  2. Durable daily rows from ai_usage (written after successful generations).
 *  3. Provider context window from the static provider catalog.
 * When a provider does not expose rate-limit headers, the UI says so instead of faking numbers.
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, Clock3, Gauge, RefreshCw, Server } from "lucide-react";
import type { ProviderMeta } from "@/ai/types";
import { loadUsage } from "@/ai/client";
import { listUsage } from "@/db/ai";
import { BrandIcon } from "./BrandIcon";
import { useAi } from "./aiContext";
import { Btn, Chip, Select, Spinner, cx } from "./ui";

type SessionUsage = Awaited<ReturnType<typeof loadUsage>>;
type DayRow = Awaited<ReturnType<typeof listUsage>>[number];

function Ring({
  pct, label, sub, tone = "accent", size = 72,
}: {
  pct: number | null; label: string; sub?: string; tone?: "accent" | "warn" | "bad" | "muted"; size?: number;
}) {
  const stroke = 5.5;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const known = pct != null && Number.isFinite(pct);
  const clamped = known ? Math.max(0, Math.min(100, pct!)) : 0;
  const offset = c - (clamped / 100) * c;
  const color =
    tone === "bad" ? "text-rose-400" :
    tone === "warn" ? "text-amber-400" :
    tone === "muted" ? "text-[var(--mg-muted)]" :
    "text-[var(--mg-accent)]";
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-[var(--mg-border)]" />
          <circle
            cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke}
            strokeLinecap="round" stroke="currentColor" className={color}
            strokeDasharray={c} strokeDashoffset={known ? offset : c}
            style={{ transition: "stroke-dashoffset 320ms ease" }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className={cx("text-[13px] font-bold tabular-nums", color)}>
            {known ? `${Math.round(clamped)}%` : "—"}
          </span>
        </div>
      </div>
      <div className="text-center">
        <div className="text-[11px] font-semibold text-[var(--mg-text)]">{label}</div>
        {sub && <div className="mt-0.5 max-w-[110px] text-[9.5px] leading-snug text-[var(--mg-muted)]">{sub}</div>}
      </div>
    </div>
  );
}

function MiniBars({ days }: { days: { day: string; tokens: number; requests: number }[] }) {
  const max = Math.max(1, ...days.map((d) => d.tokens));
  return (
    <div className="flex h-[72px] items-end gap-1">
      {days.map((d) => {
        const h = Math.max(4, Math.round((d.tokens / max) * 64));
        return (
          <div key={d.day} className="group relative flex min-w-0 flex-1 flex-col items-center justify-end">
            <div
              className="w-full rounded-t-md bg-[rgb(var(--nm-accent)/0.55)] transition-colors group-hover:bg-[var(--mg-accent)]"
              style={{ height: h }}
              title={`${d.day}: ${d.requests} req · ~${d.tokens.toLocaleString()} tokens`}
            />
            <span className="mt-1 text-[8px] tabular-nums text-[var(--mg-muted)]">{d.day.slice(5)}</span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Resolve a provider reset header into an absolute epoch-ms timestamp.
 * Relative values (seconds, "5s", "1h2m3s") are anchored to `capturedAt`
 * — the moment the engine stored the headers — so the countdown does not
 * restart every render. Absolute values (unix seconds/ms, ISO) are used as-is.
 */
function parseResetAbsolute(
  value: string | null | undefined,
  capturedAt: number | null,
): number | null {
  if (!value) return null;
  const v = value.trim();
  const base = typeof capturedAt === "number" && capturedAt > 0 ? capturedAt : Date.now();

  // Pure number: unix ms, unix seconds, or relative seconds-until-reset
  if (/^\d+(\.\d+)?$/.test(v)) {
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    // Relative seconds (OpenAI/Groq often send remaining window as a small number)
    if (n < 1e9) return base + n * 1000;
    // Unix milliseconds
    if (n > 1e12) return n;
    // Unix seconds
    return n * 1000;
  }

  // ISO / RFC timestamp (Anthropic: anthropic-ratelimit-*-reset)
  const t = Date.parse(v);
  if (!Number.isNaN(t)) return t;

  // Duration like "1s", "6m0s", "1h2m3s", "2d3h"
  const dur = parseDuration(v);
  if (dur != null) return base + dur;

  return null;
}

function parseDuration(s: string): number | null {
  // Support d/h/m/s combinations used by various gateways
  const m = s.match(/^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/i);
  if (!m) return null;
  const d = Number(m[1] || 0), h = Number(m[2] || 0), min = Number(m[3] || 0), sec = Number(m[4] || 0);
  if (!d && !h && !min && !sec) return null;
  return ((d * 86400) + (h * 3600) + (min * 60) + sec) * 1000;
}

/** Live countdown from an absolute epoch-ms. Uses `now` so the UI ticks every second. */
function formatCountdown(at: number, now: number): string {
  const ms = at - now;
  if (ms <= 0) return "Available now";
  let sec = Math.floor(ms / 1000);
  const days = Math.floor(sec / 86400);
  sec -= days * 86400;
  const hours = Math.floor(sec / 3600);
  sec -= hours * 3600;
  const minutes = Math.floor(sec / 60);
  sec -= minutes * 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (days > 0 || hours > 0) parts.push(`${hours}h`);
  if (days > 0 || hours > 0 || minutes > 0) parts.push(`${minutes}m`);
  parts.push(`${sec}s`);
  return parts.join(" ");
}

function pickHeader(rl: Record<string, string> | null | undefined, keys: string[]): string | undefined {
  if (!rl) return undefined;
  for (const k of keys) {
    const hit = Object.entries(rl).find(([name]) => name.toLowerCase() === k.toLowerCase());
    if (hit) return hit[1];
  }
  return undefined;
}

function numOrNull(v?: string): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function ProviderUsagePanel({ providers }: { providers: ProviderMeta[] }) {
  const ai = useAi();
  const preferredId = ai.settings.preferredProvider;
  const active = useMemo(
    () => providers.filter((p) => p.status.configured && p.status.enabled === true),
    [providers],
  );
  const [providerId, setProviderId] = useState("");
  const [session, setSession] = useState<SessionUsage>({});
  const [history, setHistory] = useState<DayRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());

  // Prefer the Active Provider when set; otherwise keep a valid connected selection.
  useEffect(() => {
    if (preferredId && active.some((p) => p.id === preferredId)) {
      setProviderId(preferredId);
      return;
    }
    if (!providerId && active[0]) setProviderId(active[0].id);
    else if (providerId && active.length && !active.some((p) => p.id === providerId)) {
      setProviderId(active[0]?.id || "");
    }
  }, [active, providerId, preferredId]);

  const refresh = useCallback(async () => {
    setBusy(true); setError("");
    try {
      const [u, h] = await Promise.all([
        loadUsage().catch(() => ({}) as SessionUsage),
        listUsage(14).catch(() => [] as DayRow[]),
      ]);
      setSession(u);
      setHistory(h);
      setNow(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load usage.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh, providers]);
  // Keep reset ETAs ticking while a limit is active.
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const selected = providers.find((p) => p.id === providerId) || null;
  const u = providerId ? session[providerId] : undefined;
  const rl = u?.rateLimit || null;
  // rateLimit is stored as { at, ...headers } from the engine
  const headers = rl ? { ...rl } : null;
  if (headers && "at" in headers) delete (headers as any).at;
  const capturedAt = typeof rl?.at === "number" ? rl.at : null;

  // Absolute reset times — relative header values are anchored to capture time
  // so the live countdown actually decreases every second.
  const resetReqAt = parseResetAbsolute(
    pickHeader(headers, [
      "x-ratelimit-reset-requests",
      "anthropic-ratelimit-requests-reset",
    ]),
    capturedAt,
  );
  const resetTokAt = parseResetAbsolute(
    pickHeader(headers, [
      "x-ratelimit-reset-tokens",
      "anthropic-ratelimit-tokens-reset",
    ]),
    capturedAt,
  );
  const retryAfterAt = parseResetAbsolute(pickHeader(headers, ["retry-after"]), capturedAt);

  // Once a known reset window has elapsed, remaining counters from that
  // capture are stale — treat them as unknown until the next live response.
  const headersWindowExpired =
    (resetReqAt != null && resetReqAt <= now) ||
    (resetTokAt != null && resetTokAt <= now) ||
    (retryAfterAt != null && retryAfterAt <= now);

  const remReqRaw = numOrNull(pickHeader(headers, [
    "x-ratelimit-remaining-requests",
    "anthropic-ratelimit-requests-remaining",
  ]));
  const remTokRaw = numOrNull(pickHeader(headers, [
    "x-ratelimit-remaining-tokens",
    "anthropic-ratelimit-tokens-remaining",
  ]));
  const remReq = headersWindowExpired ? null : remReqRaw;
  const remTok = headersWindowExpired ? null : remTokRaw;
  const limReq = numOrNull(pickHeader(headers, [
    "x-ratelimit-limit-requests",
    "anthropic-ratelimit-requests-limit",
  ]));
  const limTok = numOrNull(pickHeader(headers, [
    "x-ratelimit-limit-tokens",
    "anthropic-ratelimit-tokens-limit",
  ]));

  const reqPct = limReq != null && limReq > 0 && remReq != null
    ? ((limReq - remReq) / limReq) * 100
    : null;
  const tokPct = limTok != null && limTok > 0 && remTok != null
    ? ((limTok - remTok) / limTok) * 100
    : null;

  const contextTokens = selected?.contextTokens || 0;
  const sessionTokens = (u?.inputTokens || 0) + (u?.outputTokens || 0);
  // Session share of context is only meaningful as a relative gauge, not a quota.
  const sessionVsContext = contextTokens > 0
    ? Math.min(100, (sessionTokens / contextTokens) * 100)
    : null;

  const providerHistory = useMemo(() => {
    const byDay = new Map<string, { day: string; tokens: number; requests: number }>();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000);
      const key = d.toISOString().slice(0, 10);
      byDay.set(key, { day: key, tokens: 0, requests: 0 });
    }
    for (const row of history) {
      if (row.provider !== providerId) continue;
      const cur = byDay.get(row.day);
      if (!cur) continue;
      cur.tokens += row.inputTokens + row.outputTokens;
      cur.requests += row.requests;
    }
    return [...byDay.values()];
  }, [history, providerId]);

  const todayKey = new Date().toISOString().slice(0, 10);
  const today = providerHistory.find((d) => d.day === todayKey) || { day: todayKey, tokens: 0, requests: 0 };

  // Absolute time when capacity is expected to free (nearest known reset).
  const nextFree = (() => {
    const candidates = [resetReqAt, resetTokAt, retryAfterAt].filter(
      (x): x is number => typeof x === "number" && Number.isFinite(x),
    );
    if (!candidates.length) return null;
    return Math.min(...candidates);
  })();

  const resetStillActive = nextFree != null && nextFree > now;
  const remainingExhausted =
    (remReq != null && remReq <= 0) ||
    (remTok != null && remTok <= 0);
  const errorSaysLimited =
    u?.lastError?.code === "rate_limit" ||
    u?.lastError?.code === "free_limit_reached" ||
    u?.lastError?.code === "quota";
  // A successful call after the error means the limit is no longer in force.
  const errorStillRelevant =
    errorSaysLimited &&
    typeof u?.lastError?.at === "number" &&
    !(typeof u?.lastOkAt === "number" && u.lastOkAt > u.lastError.at) &&
    // If we know when the window resets, hide the banner once that moment has passed.
    (nextFree == null || resetStillActive);

  // Show the limit banner only while a real limit is still in effect:
  // remaining counters at zero (and reset not yet due), or a still-relevant rate-limit error.
  const limited =
    (remainingExhausted && (nextFree == null || resetStillActive)) ||
    errorStillRelevant;

  const resetReqLabel = resetReqAt != null ? formatCountdown(resetReqAt, now) : "Unknown";
  const resetTokLabel = resetTokAt != null ? formatCountdown(resetTokAt, now) : "Unknown";
  const nextFreeLabel = nextFree != null ? formatCountdown(nextFree, now) : null;

  // When the live countdown hits zero, re-fetch session stats so remaining
  // counters / lastError can clear without waiting for a manual Refresh.
  useEffect(() => {
    if (!limited || nextFree == null) return;
    const ms = nextFree - Date.now();
    if (ms > 60_000) return; // only schedule a near-term auto-refresh
    const delay = Math.max(250, Math.min(ms + 400, 60_000));
    const t = window.setTimeout(() => { void refresh(); }, delay);
    return () => window.clearTimeout(t);
  }, [limited, nextFree, refresh]);

  return (
    <section className="overflow-hidden rounded-2xl border border-[var(--mg-border)] bg-[linear-gradient(160deg,var(--mg-surface),var(--mg-surface-2))] shadow-[0_12px_35px_rgba(0,0,0,.12)]">
      <div className="flex flex-wrap items-center gap-3 border-b border-[var(--mg-border)] px-3.5 py-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[rgb(var(--nm-accent)/0.14)] text-[var(--mg-accent)]">
          <Gauge size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-[var(--mg-text)]">Live capacity & usage</div>
          <div className="text-[10.5px] text-[var(--mg-muted)]">
            Real session counters, response rate-limit headers, and durable daily totals — never estimated quotas
          </div>
        </div>
        <Btn size="sm" variant="soft" onClick={() => void refresh()} disabled={busy}>
          {busy ? <Spinner /> : <RefreshCw size={13} />}
          Refresh
        </Btn>
      </div>

      <div className="space-y-3 p-3.5">
        {active.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[var(--mg-border)] px-3 py-4 text-center text-[11px] text-[var(--mg-muted)]">
            Enable at least one provider below to inspect its live capacity.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
              <div>
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--mg-muted)]">Provider</div>
                <Select value={providerId} onChange={(e) => setProviderId(e.target.value)}>
                  {active.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </Select>
              </div>
              {selected && (
                <div className="flex items-center gap-2 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)] px-2.5 py-2">
                  <BrandIcon providerId={selected.id} model={ai.settings.models[selected.id]} size={22} />
                  <div className="min-w-0">
                    <div className="truncate text-[11px] font-semibold text-[var(--mg-text)]">{selected.name}</div>
                    <div className="truncate text-[9.5px] text-[var(--mg-muted)]">
                      {ai.settings.models[selected.id]
                        ? <>Model · <span className="font-medium text-[var(--mg-text)]">{ai.settings.models[selected.id]}</span></>
                        : null}
                      {ai.settings.models[selected.id] ? " · " : ""}
                      Context · {selected.contextTokens.toLocaleString()} tokens
                      {preferredId === selected.id ? " · Active" : ""}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {error && <p className="text-[11px] text-rose-400">{error}</p>}

            {limited && (
              <div
                className="flex items-start gap-2 rounded-xl border px-3 py-2.5 text-[11px]"
                style={{
                  borderColor: "color-mix(in srgb, var(--nm-warning-strong) 55%, var(--mg-border))",
                  background: "color-mix(in srgb, #f59e0b 18%, var(--mg-surface))",
                  color: "var(--mg-text)",
                }}
              >
                <Clock3 size={14} className="mt-0.5 shrink-0" style={{ color: "var(--nm-warning-strong)" }} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold" style={{ color: "var(--mg-text)" }}>Limit signal detected</span>
                    {nextFreeLabel && nextFree != null && nextFree > now && (
                      <span
                        className="rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums"
                        style={{
                          background: "color-mix(in srgb, var(--nm-warning-strong) 22%, transparent)",
                          color: "var(--nm-warning-strong)",
                        }}
                      >
                        {nextFreeLabel}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[10.5px] leading-relaxed" style={{ color: "var(--mg-muted)" }}>
                    {nextFree != null && nextFree > now
                      ? `From the provider’s last rate-limit headers (captured ${capturedAt ? new Date(capturedAt).toLocaleTimeString() : "this session"}), capacity should free in ${nextFreeLabel}. Countdown is live.`
                      : nextFree != null && nextFree <= now
                        ? "The reported reset window has elapsed. Refreshing session counters…"
                        : u?.lastError?.code === "free_limit_reached"
                          ? "The provider reported free-quota exhaustion. No reset timestamp was returned — wait for that provider’s daily or minute window; MARGYN does not invent a timer."
                          : "A rate-limit or quota error was recorded without a usable reset header. Check the provider console or try again after their documented window."}
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Ring
                pct={reqPct}
                label="Request budget"
                sub={
                  limReq != null && remReq != null
                    ? `${remReq.toLocaleString()} / ${limReq.toLocaleString()} left`
                    : "No request limit headers yet"
                }
                tone={reqPct != null && reqPct >= 90 ? "bad" : reqPct != null && reqPct >= 75 ? "warn" : "accent"}
              />
              <Ring
                pct={tokPct}
                label="Token budget"
                sub={
                  limTok != null && remTok != null
                    ? `${remTok.toLocaleString()} / ${limTok.toLocaleString()} left`
                    : "No token limit headers yet"
                }
                tone={tokPct != null && tokPct >= 90 ? "bad" : tokPct != null && tokPct >= 75 ? "warn" : "accent"}
              />
              <Ring
                pct={sessionVsContext}
                label="Session vs context"
                sub={
                  contextTokens
                    ? `~${sessionTokens.toLocaleString()} tok this session / ${contextTokens.toLocaleString()} window`
                    : "Context size unknown"
                }
                tone="muted"
              />
              <div className="flex flex-col justify-center gap-1.5 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)]/70 px-3 py-2">
                <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--mg-muted)]">
                  <Activity size={12} /> This session
                </div>
                <div className="text-[12px] text-[var(--mg-text)]">
                  <span className="font-semibold tabular-nums">{u?.requests || 0}</span> requests
                </div>
                <div className="text-[10.5px] text-[var(--mg-muted)]">
                  in {(u?.inputTokens || 0).toLocaleString()} · out {(u?.outputTokens || 0).toLocaleString()}
                </div>
                <div className="text-[10.5px] text-[var(--mg-muted)]">
                  errors <span className="tabular-nums">{u?.errors || 0}</span>
                  {u?.lastOkAt ? ` · last OK ${new Date(u.lastOkAt).toLocaleTimeString()}` : ""}
                </div>
                {capturedAt && (
                  <div className="text-[9.5px] text-[var(--mg-muted)]">
                    Headers captured {new Date(capturedAt).toLocaleTimeString()}
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)]/60 px-3 py-2.5">
                <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--mg-muted)]">
                  <Clock3 size={12} /> Reset signals
                </div>
                <div className="space-y-1 text-[11px] text-[var(--mg-text)]">
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--mg-muted)]">Requests window</span>
                    <span className="font-medium tabular-nums">{resetReqLabel}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--mg-muted)]">Tokens window</span>
                    <span className="font-medium tabular-nums">{resetTokLabel}</span>
                  </div>
                </div>
                {!pickHeader(headers, ["x-ratelimit-reset-requests", "anthropic-ratelimit-requests-reset", "x-ratelimit-reset-tokens", "anthropic-ratelimit-tokens-reset"]) && (
                  <p className="mt-2 text-[10px] leading-relaxed text-[var(--mg-muted)]">
                    This provider has not returned rate-limit reset headers in this session. Many OpenAI-compatible gateways omit them; daily free quotas are only known when the provider reports them.
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)]/60 px-3 py-2.5">
                <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--mg-muted)]">
                  <Server size={12} /> Today (durable log)
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Chip tone="accent">{today.requests} requests</Chip>
                  <Chip>~{today.tokens.toLocaleString()} tokens</Chip>
                </div>
                <p className="mt-2 text-[10px] leading-relaxed text-[var(--mg-muted)]">
                  Counted from successful generations stored in MARGYN’s local usage table for this provider — not a vendor dashboard mirror.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)]/50 px-3 py-2.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--mg-muted)]">
                  Last 14 days · token volume
                </div>
                <span className="text-[9.5px] text-[var(--mg-muted)]">Hover a bar for exact totals</span>
              </div>
              <MiniBars days={providerHistory} />
            </div>
          </>
        )}
      </div>
    </section>
  );
}
