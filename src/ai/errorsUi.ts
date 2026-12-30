import type { AiErrorInfo } from "./types";

export type RecoveryAction =
  | "retry" | "switch-provider" | "change-model" | "reduce-pages" | "open-providers"
  | "diagnose" | "shorten" | "use-text" | "wait";

export interface ErrorView { title: string; message: string; actions: RecoveryAction[] }

function formatRetryDelay(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds < 60) return `${seconds} second${seconds === 1 ? "" : "s"}`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.ceil(minutes / 60);
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

/** Honest, specific wording per failure layer. Never calls a connection failure a quota problem. */
export function describeError(e: AiErrorInfo | { code: string; message: string }): ErrorView {
  const m = e.message;
  switch (e.code) {
    case "billing_blocked": return { title: "Blocked by Zero-Cost Lock", message: m, actions: ["open-providers", "change-model"] };
    case "free_limit_reached": return { title: "Free allowance reached", message: `${m} No paid fallback was requested. MARGYN stopped here; retry after the provider resets the free allowance.`, actions: ["wait", "open-providers"] };
    case "free_fallback_violation": return { title: "Provider safety check failed", message: `${m} Do not retry with this key until the provider confirms why the no-paid-fallback instruction was ignored.`, actions: ["open-providers", "diagnose"] };
    case "free_model_mismatch": return { title: "Unexpected model route", message: `${m} The answer was discarded and no automatic alternative will be used.`, actions: ["open-providers"] };
    case "not_configured": return { title: "Provider not connected", message: m, actions: ["open-providers"] };
    case "auth": return { title: "API key rejected", message: m, actions: ["open-providers", "diagnose"] };
    case "forbidden": return { title: "Access refused", message: m, actions: ["open-providers", "diagnose"] };
    case "region": return { title: "Not available from your region or network", message: m, actions: ["switch-provider", "diagnose"] };
    case "rate_limit": {
      const retryAfterMs = "retryAfterMs" in e && typeof e.retryAfterMs === "number" && e.retryAfterMs > 0
        ? e.retryAfterMs
        : 0;
      const retryHint = retryAfterMs > 0
        ? ` The provider indicated a retry window of about ${formatRetryDelay(retryAfterMs)}.`
        : "";
      return {
        title: "This free model is rate-limited",
        message: `${m}${retryHint} Switch to another free model to keep working, or wait and retry. Buying a plan is optional — only if you want higher limits.`,
        actions: ["wait", "retry", "switch-provider", "change-model"],
      };
    }
    case "quota": return { title: "Free allowance used up for this model", message: `${m} Other free models stay available. Paid Mode is only needed for paid models, not for waiting out a free limit.`, actions: ["switch-provider", "change-model", "open-providers"] };
    case "context_length": return { title: "Too much content for this model", message: m, actions: ["reduce-pages", "shorten", "change-model"] };
    case "unsupported_model": return { title: "Model unavailable", message: m, actions: ["change-model", "open-providers"] };
    case "unsupported_input": return { title: "Images not supported here", message: m, actions: ["use-text", "change-model", "open-providers"] };
    case "bad_request": return { title: "Request rejected", message: m, actions: ["shorten", "change-model", "retry"] };
    case "server": return { title: "Provider is having problems", message: m, actions: ["retry", "diagnose"] };
    case "network": return { title: "Cannot reach the provider", message: m, actions: ["retry", "diagnose"] };
    case "dns": return { title: "Address not found (DNS)", message: m, actions: ["diagnose", "retry"] };
    case "tls": return { title: "Secure connection failed", message: m, actions: ["diagnose", "retry"] };
    case "timeout": return { title: "The provider took too long", message: m, actions: ["retry", "reduce-pages"] };
    case "busy": return { title: "Another request is running", message: m, actions: ["wait"] };
    case "invalid_response": return { title: "Unusable response", message: m, actions: ["retry", "change-model"] };
    case "cancelled": return { title: "Cancelled", message: "Generation stopped.", actions: [] };
    default: return { title: "Something went wrong", message: m, actions: ["retry"] };
  }
}

/** Errors for which trying the next provider/model in the chain is sensible. */
export const FALLBACK_CODES = new Set([
  "rate_limit",
  "quota",
  "free_limit_reached",
  "auth",
  "forbidden",
  "server",
  "network",
  "dns",
  "tls",
  "timeout",
  "busy",
  "invalid_response",
  "unsupported_model",
]);
