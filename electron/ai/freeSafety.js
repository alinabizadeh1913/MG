"use strict";

/**
 * Hard, provider-specific zero-cost routes.
 *
 * A model name by itself is never proof of a free route. BazaarLink documents
 * X-Free-Fallback: false as the server-side switch that returns 429 instead of
 * routing an exhausted free request to paid infrastructure. MARGYN combines
 * that header with an exact host + allow-list check.
 *
 * This is intentionally conservative. Other cloud providers remain blocked in
 * hard-free mode until they expose an equivalent enforceable no-paid-fallback
 * contract. A local model server can be added as a separate trusted profile.
 */
const BAZAARLINK_HOST = "api.bazaarlink.ai";
// Only the exact :free route supplied and tested by the user is approved.
// Do not expand this list from a provider's general catalogue: a model name
// or a "free" label is not sufficient proof that billing cannot occur.
// Exact no-fallback route ids only. Keep the provider's explicit :free route
// suffix; a similar model slug without that suffix is not treated as safe.
const BAZAARLINK_FREE_MODELS = Object.freeze([
  "qwen/qwen3.7-flash:free",
  "deepseek/deepseek-flash-free:free",
  "nvidia/nemotron-3.5-lightning-free:free",
  "stealth/glyph-cluster:free",
  "auto:free",
]);

function parseBaseUrl(baseUrl) {
  try {
    const u = new URL(String(baseUrl || ""));
    if (u.protocol !== "https:") return null;
    return u;
  } catch {
    return null;
  }
}

function isBazaarLinkBaseUrl(baseUrl) {
  const u = parseBaseUrl(baseUrl);
  return !!u && u.hostname.toLowerCase() === BAZAARLINK_HOST && !u.port && !u.username && !u.password && !u.search && !u.hash && u.pathname.replace(/\/+$/, "") === "/v1";
}

function canonicalFreeModel(model) {
  return String(model || "").trim().replace(/:free$/i, "").toLowerCase();
}

function isBazaarLinkFreeModel(model) {
  return BAZAARLINK_FREE_MODELS.includes(String(model || "").trim().toLowerCase());
}

function isHardFreeRoute(providerId, model, baseUrl) {
  return (providerId === "custom" || providerId === "bazaarlink") && isBazaarLinkBaseUrl(baseUrl) && isBazaarLinkFreeModel(model);
}

function addNoPaidFallbackHeader(headers, baseUrl) {
  if (isBazaarLinkBaseUrl(baseUrl)) headers["X-Free-Fallback"] = "false";
  return headers;
}

function sameFreeModel(a, b) {
  return canonicalFreeModel(a) === canonicalFreeModel(b);
}

module.exports = {
  BAZAARLINK_HOST,
  BAZAARLINK_FREE_MODELS,
  isBazaarLinkBaseUrl,
  isBazaarLinkFreeModel,
  isHardFreeRoute,
  addNoPaidFallbackHeader,
  sameFreeModel,
};
