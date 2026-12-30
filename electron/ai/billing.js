"use strict";
/** Cost guard. FREE_ONLY is the default. It allows exact allow-listed free
 * routes and verified no-paid-fallback routes. Unknown and paid models require
 * PAID_ENABLED after the user types the confirmation phrase. Provider account
 * billing tiers remain upstream and cannot be inferred from model catalogues. */
const fs = require("fs");
const path = require("path");
const { AiError } = require("./errors");
const registry = require("./registry.json");
const { isHardFreeRoute } = require("./freeSafety");

const MODES = Object.freeze(["FREE_ONLY", "PAID_ENABLED"]);
const PAID_CONFIRMATION = "I UNDERSTAND API CALLS MAY COST MONEY AND I ACCEPT ALL CHARGES";

/**
 * Free access is granted only for an exact model allow-list, an OpenRouter
 * zero-cost route, or the hard no-paid-fallback gateway. A provider merely
 * advertising a free tier is not enough: the same model can be billable on a
 * paid account tier, and a /models catalogue does not reveal the account plan.
 */

function loadPolicyFile(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    return {
      mode: j.mode === "PAID_ENABLED" ? "PAID_ENABLED" : "FREE_ONLY",
      dailyPageTarget: Number.isInteger(j.dailyPageTarget) ? Math.min(Math.max(j.dailyPageTarget, 1), 1000) : 40,
    };
  } catch {
    return { mode: "FREE_ONLY", dailyPageTarget: 40 };
  }
}

function createGuard({ userDataDir, registryOverride } = {}) {
  const reg = registryOverride || registry;
  const file = userDataDir ? path.join(userDataDir, "ai-policy.json") : null;
  let policy = file ? loadPolicyFile(file) : { mode: "FREE_ONLY", dailyPageTarget: 40 };
  const persist = () => {
    if (!file) return;
    const tmp = `${file}.tmp-${process.pid}`;
    const data = JSON.stringify({
      ...policy,
      mode: policy.mode === "PAID_ENABLED" ? "PAID_ENABLED" : "FREE_ONLY",
    });
    fs.writeFileSync(tmp, data, { mode: 0o600 });
    try {
      fs.renameSync(tmp, file);
    } catch {
      fs.writeFileSync(file, data, { mode: 0o600 });
      try {
        fs.unlinkSync(tmp);
      } catch {}
    }
  };

  function isExplicitPaid(p, model) {
    if (!p || !Array.isArray(p.paid)) return false;
    const mid = String(model || "").trim().toLowerCase();
    return p.paid.some((x) => String(x.id || "").toLowerCase() === mid);
  }

  function isListedFree(p, model) {
    if (!p || !Array.isArray(p.free?.models)) return false;
    const mid = String(model || "").trim().toLowerCase();
    return p.free.models.some((x) => String(x).toLowerCase() === mid);
  }

  function isOpenRouterFree(providerId, model) {
    const m = String(model || "").trim().toLowerCase();
    return providerId === "openrouter" && (m === "openrouter/free" || /:free$/.test(m));
  }

  /**
   * Classify a route for the Free Only gate.
   * free  → allowed in FREE_ONLY (no charge expected; rate limits still apply)
   * paid  → blocked until PAID_ENABLED
   * unknown → blocked in FREE_ONLY (conservative for pure paid providers)
   */
  function accessOf(providerId, model, options = {}) {
    if (isHardFreeRoute(providerId, model, options.baseUrl)) {
      return { access: "free", basis: "bazaarlink-no-paid-fallback" };
    }

    // OpenRouter's :free variants and openrouter/free router are documented
    // zero-price routes. Do not apply suffix heuristics to arbitrary providers.
    if (isOpenRouterFree(providerId, model)) return { access: "free", basis: "openrouter-free-route" };

    const p = reg.providers[providerId];
    if (!p) return { access: "unknown", basis: "unknown-provider" };

    if (isExplicitPaid(p, model)) return { access: "paid", basis: "registry-paid-list" };

    if (isListedFree(p, model)) return { access: "free", basis: "registry-free-list" };

    const freePolicy = String(p.free?.policy || "");

    // A provider-level free plan is not an allow-list: the same model may be
    // billable after an account upgrades. Keep unknown models visible, but do
    // not silently pass them through the Free Only cost gate.
    if (freePolicy === "exact-no-paid-fallback-allow-list") {
      return { access: "unknown", basis: "outside-free-allow-list" };
    }

    return { access: "unknown", basis: "unverified-model-pricing" };
  }

  function check(providerId, model, options = {}) {
    const a = accessOf(providerId, model, options);
    if (a.access === "free") return { allowed: true, mode: policy.mode, ...a };
    if (policy.mode === "PAID_ENABLED") return { allowed: true, mode: policy.mode, ...a };
    const why =
      a.access === "paid"
        ? "is listed as a paid model"
        : "has no free-tier route on record for this provider";
    throw new AiError(
      "billing_blocked",
      `Blocked by Free Mode: ${model} ${why}. Switch to another free model, or enable Paid Mode if you accept charges.`,
      { providerId },
    );
  }

  return {
    check,
    accessOf,
    attested: () => false,
    snapshot: () => ({
      mode: policy.mode,
      attested: [],
      dailyPageTarget: policy.dailyPageTarget,
      reviewed: reg.reviewed,
      protection: "EXPLICIT_BILLING_MODE",
      confirmationRequired: policy.mode !== "PAID_ENABLED",
      confirmationPhrase: PAID_CONFIRMATION,
    }),
    setMode(mode, confirmation) {
      if (!MODES.includes(mode)) throw new AiError("bad_request", "Unknown billing mode.");
      if (mode === "PAID_ENABLED" && confirmation !== PAID_CONFIRMATION) {
        throw new AiError(
          "billing_blocked",
          `Paid Mode requires typing this exact phrase: ${PAID_CONFIRMATION}`,
        );
      }
      policy.mode = mode;
      persist();
      return this.snapshot();
    },
    setAttested(_providerId, _model, on) {
      if (on) {
        throw new AiError(
          "billing_blocked",
          "Manual free-model claims are disabled. Only exact allow-listed free models and verified no-paid-fallback routes are allowed in Free Only.",
        );
      }
      return this.snapshot();
    },
    setDailyTarget(n) {
      policy.dailyPageTarget = Math.min(Math.max(parseInt(n, 10) || 40, 1), 1000);
      persist();
    },
    // Called only by the explicit full-data reset. The persisted policy file
    // is removed by dataLifecycle; do not write a replacement during reset.
    reset() { policy = { mode: "FREE_ONLY", dailyPageTarget: 40 }; },
    recordLivePricing() {},
    registry: reg,
  };
}

module.exports = { createGuard, MODES, PAID_CONFIRMATION };
