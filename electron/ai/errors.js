"use strict";
/**
 * Error classification for AI providers. Every failure leaving the main
 * process is a plain object { code, message, retryable, ... } so the renderer
 * can offer the right recovery action. Secrets are scrubbed before anything is
 * returned or logged.
 */

const CODES = [
  "auth", // invalid / expired / missing key
  "forbidden", // key valid but not allowed (region, permissions)
  "rate_limit", // temporary: slow down / retry
  "quota", // free allowance or balance exhausted (not retryable)
  "context_length", // prompt too large for the model
  "unsupported_model", // unknown / unavailable model
  "unsupported_input", // e.g. images on a text-only model
  "bad_request", // malformed request
  "server", // provider outage / 5xx
  "network", // offline / unreachable / connection refused or reset
  "dns", // host name could not be resolved
  "tls", // certificate / secure-connection problem
  "region", // provider says the service is not offered from this region/network
  "busy", // too many AI requests already running locally
  "billing_blocked", // hard-free mode refused a route without no-paid-fallback enforcement
  "free_limit_reached", // provider's free allowance or RPM is exhausted; paid fallback was disabled
  "free_fallback_violation", // provider reported a paid fallback despite the no-fallback request header
  "free_model_mismatch", // gateway resolved to a model other than the approved free model
  "timeout",
  "cancelled",
  "invalid_response", // provider replied with something unusable
  "not_configured",
  "conflict", // remote inventory changed since the user reviewed it
  "provider_error", // provider rejected a validly formed management request
  "unknown",
];

class AiError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = "AiError";
    this.code = code;
    this.retryable = !!extra.retryable;
    this.status = extra.status;
    this.retryAfterMs = extra.retryAfterMs;
    this.providerId = extra.providerId;
  }
  toJSON() {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      status: this.status,
      retryAfterMs: this.retryAfterMs,
      providerId: this.providerId,
    };
  }
}

function scrub(text, secrets = []) {
  let out = String(text == null ? "" : text);
  for (const s of secrets) {
    if (s && s.length >= 6) out = out.split(s).join("[redacted]");
  }
  // generic key shapes (sk-..., AIza..., long tokens after "key=")
  out = out
    .replace(/\bsk-[A-Za-z0-9_\-]{12,}/g, "[redacted]")
    .replace(/\bAIza[0-9A-Za-z_\-]{20,}/g, "[redacted]")
    .replace(/([?&]key=)[^&\s"']+/gi, "$1[redacted]")
    .replace(/(Bearer\s+)[A-Za-z0-9._\-]{12,}/gi, "$1[redacted]");
  return out;
}

function parseRetryAfter(headers) {
  if (!headers || typeof headers.get !== "function") return undefined;
  const MAX_MS = 24 * 60 * 60 * 1000; // up to 24h for display / wait hints
  const trySecs = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return undefined;
    // Some gateways return epoch seconds (10+ digits) instead of delay seconds.
    if (n > 1e9) {
      const ms = n * 1000 - Date.now();
      return ms > 0 ? Math.min(ms, MAX_MS) : undefined;
    }
    return Math.min(n * 1000, MAX_MS);
  };
  const tryDate = (v) => {
    const when = Date.parse(String(v));
    if (!Number.isFinite(when)) return undefined;
    const ms = when - Date.now();
    return ms > 0 ? Math.min(ms, MAX_MS) : undefined;
  };

  const ra = headers.get("retry-after");
  if (ra) {
    const fromSecs = trySecs(ra);
    if (fromSecs != null) return fromSecs;
    const fromDate = tryDate(ra);
    if (fromDate != null) return fromDate;
  }

  // Common provider rate-limit reset headers
  const candidates = [
    "x-ratelimit-reset-requests",
    "x-ratelimit-reset-tokens",
    "x-ratelimit-reset",
    "x-ratelimit-reset-tokens-request",
    "ratelimit-reset",
    "x-ratelimit-reset-ms",
  ];
  for (const name of candidates) {
    const v = headers.get(name);
    if (v == null || v === "") continue;
    // x-ratelimit-reset-ms is already milliseconds
    if (/ms$/i.test(name)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) return Math.min(n, MAX_MS);
      continue;
    }
    const fromSecs = trySecs(v);
    if (fromSecs != null) return fromSecs;
    const fromDate = tryDate(v);
    if (fromDate != null) return fromDate;
  }
  return undefined;
}

function formatWaitMs(ms) {
  if (!ms || ms <= 0) return null;
  const sec = Math.ceil(ms / 1000);
  if (sec < 60) return `${sec} second${sec === 1 ? "" : "s"}`;
  const min = Math.ceil(sec / 60);
  if (min < 60) return `${min} minute${min === 1 ? "" : "s"}`;
  const hr = Math.floor(min / 60);
  const rem = min % 60;
  if (rem === 0) return `${hr} hour${hr === 1 ? "" : "s"}`;
  return `${hr}h ${rem}m`;
}

function extractMessage(bodyText) {
  if (!bodyText) return "";
  try {
    const j = JSON.parse(bodyText);
    const e = j.error || j;
    if (typeof e === "string") return e;
    if (Array.isArray(j) && j[0] && j[0].error) return j[0].error.message || "";
    return String(e.message || e.msg || e.detail || j.message || "");
  } catch {
    return String(bodyText).slice(0, 300);
  }
}

const RX = {
  context:
    /context[ _-]?(length|window)|maximum context|too many tokens|prompt is too long|token limit|exceeds the (maximum|limit)|reduce the length|input is too long|request too large|string too long|max(imum)? (input )?tokens/i,
  quota:
    /insufficient[_ ]quota|exceeded your current quota|billing|insufficient balance|credit balance|out of credits|PerDay|per day|free tier|quota.*(exhaust|exceed)|payment required|usage limit/i,
  image:
    /does not support (image|vision)|image input|multimodal|vision|unsupported.*image|image.*not supported|invalid image|image_url/i,
  model: /model[^.]{0,60}(not found|does not exist|not available|deprecated|decommission)|unknown model|invalid model|no such model/i,
  region:
    /not available in your (country|region|location)|(country|region|location|territory)[^.]{0,40}(is |are )?not (supported|available)|unsupported (country|region|location|territory)|user location is not supported|service is not available (in|from) your|access (is )?denied.{0,30}(region|country)|blocked in your (country|region)/i,
  auth: /api[ _-]?key|unauthori[sz]ed|invalid.*(token|key|credential)|authentication|permission denied.*key|incorrect api key|expired/i,
};

/**
 * @param {number} status HTTP status (0 for transport errors)
 * @param {string} bodyText raw response body (may be "")
 * @param {Headers|null} headers
 * @param {string[]} secrets strings to scrub
 */
function classifyHttp(status, bodyText, headers, secrets = [], providerId) {
  const raw = extractMessage(bodyText) || `HTTP ${status}`;
  const msg = scrub(raw, secrets).slice(0, 300);
  const all = `${raw} ${bodyText || ""}`;
  const retryAfterMs = parseRetryAfter(headers);
  const base = { status, retryAfterMs, providerId };

  if (RX.context.test(all) && (status === 400 || status === 413 || status === 422))
    return new AiError(
      "context_length",
      "The selected pages are too large for this model's context window.",
      base,
    );
  if (status === 451 || ((status === 403 || status === 400 || status === 404) && RX.region.test(all)))
    return new AiError(
      "region",
      "The provider reports that its service is not offered from your current country, region or network. MARGYN cannot change that. Check the provider's supported-regions list or choose another provider.",
      base,
    );
  if (status === 401)
    return new AiError(
      "auth",
      "The API key was rejected. Check that it is correct and still active.",
      base,
    );
  if (status === 402 || (RX.quota.test(all) && status !== 429 && status !== 401)) {
    const wait = formatWaitMs(retryAfterMs);
    const waitHint = wait
      ? ` It may reset in about ${wait}.`
      : " Switch to another free model, or wait until the provider resets the free allowance.";
    return new AiError(
      "quota",
      `This free model has used up its free allowance or balance.${waitHint} Optional: upgrade on the provider's site if you want paid higher limits — MARGYN never bills you.`,
      base,
    );
  }
  if (status === 403) {
    if (RX.auth.test(all))
      return new AiError("auth", "The API key was rejected or lacks access.", base);
    return new AiError(
      "forbidden",
      "The provider refused the request (permissions or region).",
      base,
    );
  }
  if ((status === 404 || status === 400) && RX.model.test(all))
    return new AiError(
      "unsupported_model",
      "The provider explicitly reports that this model is unavailable for the current account. You can still retry after refreshing the provider catalogue.",
      base,
    );
  if (status === 404)
    return new AiError(
      "bad_request",
      "The provider endpoint was not found. Check the base URL or the provider's API compatibility; this does not prove that the selected model is unavailable.",
      base,
    );
  if (status === 429) {
    const wait = formatWaitMs(retryAfterMs);
    const waitHint = wait
      ? ` Free access should open again in about ${wait} (from the provider's rate-limit headers).`
      : " Wait a bit, then retry, or switch to another free model.";
    const upgradeHint =
      " Optional: if you want higher limits without waiting, you can buy a paid plan or subscription from this provider's site — MARGYN never charges you itself.";
    if (RX.quota.test(all))
      return new AiError(
        "quota",
        `This free model hit its allowance or daily quota.${waitHint}${upgradeHint}`,
        base,
      );
    return new AiError(
      "rate_limit",
      `This free model is rate-limited right now.${waitHint} Switch to another free model to keep working, or wait and retry.${upgradeHint}`,
      { ...base, retryable: true },
    );
  }
  if (status === 408)
    return new AiError("timeout", "The provider timed out.", { ...base, retryable: true });
  if (status === 400 || status === 422) {
    if (RX.image.test(all))
      return new AiError(
        "unsupported_input",
        "This model does not accept image input. Choose a vision-capable model.",
        base,
      );
    if (RX.auth.test(all))
      return new AiError("auth", "The API key was rejected.", base);
    return new AiError("bad_request", `The provider rejected the request: ${msg}`, base);
  }
  if (status === 413)
    return new AiError(
      "context_length",
      "The request is too large for this provider.",
      base,
    );
  if (status >= 500 || status === 529)
    return new AiError(
      "server",
      "The provider is having problems right now.",
      { ...base, retryable: true },
    );
  return new AiError("unknown", `Unexpected provider response: ${msg}`, base);
}

const NET_MAP = [
  ["dns", /ENOTFOUND|EAI_AGAIN|EAI_NODATA|ERR_NAME_NOT_RESOLVED|ERR_NAME_RESOLUTION_FAILED/i],
  [
    "tls",
    /CERT_|ERR_CERT|UNABLE_TO_VERIFY|SELF_SIGNED|ERR_TLS|ERR_SSL|SSL_|EPROTO|ALTNAME|certificate|handshake/i,
  ],
  ["timeout", /UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT|ETIMEDOUT|ERR_CONNECTION_TIMED_OUT|ERR_TIMED_OUT/i],
  [
    "network",
    /ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|ENETDOWN|EPIPE|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_CONNECTION_(REFUSED|RESET|CLOSED|FAILED)|ERR_PROXY|ERR_TUNNEL|ERR_ADDRESS_UNREACHABLE|ERR_NETWORK_ACCESS_DENIED|fetch failed|socket hang up|other side closed/i,
  ],
];

const NET_MSG = {
  dns: "The provider's address could not be found (DNS). Check your internet connection, DNS or proxy settings.",
  tls: "A secure (TLS/HTTPS) connection could not be established. A firewall, proxy, antivirus or an incorrect system clock can cause this.",
  timeout: "The provider did not respond in time. The network may be slow or the service overloaded.",
  network: "Could not reach the provider. Check that you are online and that your network or firewall allows this service.",
};

function classifyTransport(err, secrets = [], providerId) {
  if (err instanceof AiError) return err;
  if (err && err.name === "AbortError") return new AiError("cancelled", "Cancelled.", { providerId });
  const parts = [];
  for (let e = err, i = 0; e && i < 4; e = e.cause, i++) {
    if (e.code) parts.push(String(e.code));
    if (e.message) parts.push(String(e.message));
  }
  const hay = parts.join(" ");
  for (const [code, rx] of NET_MAP) {
    if (rx.test(hay))
      return new AiError(code, NET_MSG[code], { retryable: code === "network" || code === "timeout", providerId });
  }
  return new AiError("network", NET_MSG.network, { retryable: true, providerId });
}

module.exports = { AiError, CODES, scrub, classifyHttp, classifyTransport, extractMessage, parseRetryAfter, formatWaitMs };
