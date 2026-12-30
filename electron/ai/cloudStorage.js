"use strict";

const { AiError } = require("./errors");

const MAX_CREDENTIALS = 20;
const MAX_PAGES = 60;
const MAX_ITEMS = 5000;
const REQUEST_TIMEOUT_MS = 25000;
const MAX_SNAPSHOT_ITEMS = 5000;

const CAPABILITIES = Object.freeze({
  openai: [
    { id: "files", title: "Cloud files", description: "Files stored in this OpenAI API account. Deleting a file also removes it from vector stores that reference it.", confirm: "DELETE CLOUD FILES" },
    { id: "vector_stores", title: "Vector stores", description: "OpenAI-hosted vector indexes. Removing a vector store does not mean all standalone File objects are deleted.", confirm: "DELETE VECTOR STORES" },
  ],
  gemini: [
    { id: "files", title: "Uploaded files", description: "Files uploaded to the Gemini Files API. These are provider-side file objects, not MARGYN chat history.", confirm: "DELETE CLOUD FILES" },
    { id: "cached_contents", title: "Explicit cached content", description: "Gemini cachedContents resources created through the API. This does not clear ordinary prompt history or implicit caching.", confirm: "DELETE CACHED CONTENT" },
  ],
  anthropic: [
    { id: "files", title: "Claude Files", description: "Files stored through the Anthropic Files API for this API workspace.", confirm: "DELETE CLOUD FILES" },
  ],
  groq: [
    { id: "files", title: "Groq batch files", description: "Files stored for Groq Batch API jobs (input/output).", confirm: "DELETE CLOUD FILES" },
  ],
});

const PROVIDER_NAMES = {
  openai: "OpenAI",
  gemini: "Google Gemini",
  anthropic: "Anthropic Claude",
  groq: "Groq",
};

function safeText(value, max = 180) {
  return String(value == null ? "" : value).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
}

function safeId(value) {
  const id = String(value || "");
  return /^[A-Za-z0-9_.:-]{1,240}$/.test(id) ? id : null;
}

function safeGeminiName(value, prefix) {
  const name = String(value || "");
  const expression = prefix === "files" ? /^files\/[A-Za-z0-9_-]{1,180}$/ : /^cachedContents\/[A-Za-z0-9_-]{1,180}$/;
  return expression.test(name) ? name : null;
}

function credentialIdentity(credential, index) {
  return {
    keyId: safeText(credential && credential.id || `legacy-${index + 1}`, 100),
    keyName: safeText(credential && credential.name || (index === 0 ? "Default API key" : `API key ${index + 1}`), 64),
    key: String(credential && credential.key || ""),
  };
}

function uniqueCredentialPool(pool) {
  const seen = new Set();
  const out = [];
  for (const credential of (Array.isArray(pool) ? pool : []).slice(0, MAX_CREDENTIALS)) {
    if (!credential || typeof credential.key !== "string" || credential.key.length < 8 || seen.has(credential.key)) continue;
    seen.add(credential.key);
    out.push(credential);
  }
  return out;
}

function makeUrl(base, path, params = {}) {
  const url = new URL(path, base);
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
  return url;
}

function createCloudStorageService({ getCredentialPool, fetchImpl = globalThis.fetch, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  if (typeof getCredentialPool !== "function") throw new TypeError("getCredentialPool is required");
  if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl is required");

  function capabilities(providerId) {
    const categories = CAPABILITIES[providerId];
    return {
      providerId: String(providerId || ""),
      providerName: PROVIDER_NAMES[providerId] || String(providerId || "Provider"),
      supported: !!categories,
      categories: categories ? categories.map((item) => ({ ...item })) : [],
      scopeNote: categories ? "Remote storage is scoped to the connected provider API key/account, not to an individual model. MARGYN scans only keys assigned to the currently selected model." : "This provider does not expose a supported remote file/cache deletion API in MARGYN's current integration.",
    };
  }

  function headersFor(providerId, credential, extra = {}) {
    if (providerId === "gemini") return { "x-goog-api-key": credential.key, ...extra };
    if (providerId === "anthropic") return { Authorization: `Bearer ${credential.key}`, "anthropic-version": "2026-10-21", ...extra };
    return { Authorization: `Bearer ${credential.key}`, ...extra };
  }

  async function request(providerId, credential, url, method = "GET", extraHeaders = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(String(url), {
        method,
        headers: headersFor(providerId, credential, extraHeaders),
        redirect: "error",
        cache: "no-store",
        signal: controller.signal,
      });
      const raw = await response.text().catch(() => "");
      let body = null;
      if (raw) { try { body = JSON.parse(raw); } catch { body = null; } }
      if (!response.ok) {
        const status = Number(response.status) || 0;
        let reason = `HTTP ${status || "error"}`;
        const code = body && body.error && (body.error.code || body.error.type);
        if (typeof code === "string" && /^[A-Za-z0-9_.-]{1,80}$/.test(code)) reason += ` (${code})`;
        throw new AiError(status === 401 || status === 403 ? "auth" : status === 429 ? "rate_limit" : "provider_error", `${PROVIDER_NAMES[providerId]} rejected the storage request: ${reason}.`);
      }
      return body || {};
    } catch (error) {
      if (error instanceof AiError) throw error;
      if (error && error.name === "AbortError") throw new AiError("timeout", `${PROVIDER_NAMES[providerId]} storage request timed out. Try again.`);
      throw new AiError("network", `Could not reach ${PROVIDER_NAMES[providerId]} storage API. Check the connection and try again.`);
    } finally {
      clearTimeout(timer);
    }
  }

  async function collectPaged({ providerId, credential, category, listPage }) {
    const items = [];
    let cursor = "";
    let complete = true;
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = await listPage(cursor);
      const current = Array.isArray(result.items) ? result.items : [];
      for (const item of current) {
        if (items.length >= MAX_ITEMS) { complete = false; break; }
        items.push(item);
      }
      if (complete === false || !result.next) break;
      if (String(result.next) === cursor) { complete = false; break; }
      cursor = String(result.next);
      if (page === MAX_PAGES - 1) complete = false;
    }
    return { items, complete, category };
  }

  async function listOpenAi(providerId, credential, category) {
    const vector = category === "vector_stores";
    const path = vector ? "/v1/vector_stores" : "/v1/files";
    const header = vector ? { "OpenAI-Beta": "assistants=v2" } : {};
    return collectPaged({ providerId, credential, category, listPage: async (cursor) => {
      const url = makeUrl("https://api.openai.com", path, vector ? { limit: 100, after: cursor || undefined } : { limit: 100, after: cursor || undefined });
      const body = await request(providerId, credential, url, "GET", header);
      const data = Array.isArray(body.data) ? body.data : [];
      const next = body.has_more === true ? (body.last_id || data[data.length - 1]?.id || "") : "";
      return { items: data.map((item) => normalizeOpenAiItem(item, vector)).filter(Boolean), next };
    }});
  }

  function normalizeOpenAiItem(item, vector) {
    const id = safeId(item && item.id);
    if (!id) return null;
    const counts = item && item.file_counts;
    return {
      id,
      name: safeText(vector ? (item.name || id) : (item.filename || id), 220),
      detail: vector ? `${Number(item.usage_bytes || 0).toLocaleString()} bytes · ${Number(counts && counts.total || 0)} files` : `${Number(item.bytes || 0).toLocaleString()} bytes · ${safeText(item.purpose || "file", 40)}`,
      createdAt: Number(item.created_at || 0) || null,
      purpose: safeText(item.purpose || (vector ? "vector_store" : "file"), 60),
    };
  }

  async function listGemini(credential, category) {
    const files = category === "files";
    const prefix = files ? "files" : "cachedContents";
    return collectPaged({ providerId: "gemini", credential, category, listPage: async (cursor) => {
      const url = makeUrl("https://generativelanguage.googleapis.com", `/v1beta/${prefix}`, { pageSize: 100, pageToken: cursor || undefined });
      const body = await request("gemini", credential, url);
      const data = Array.isArray(body[prefix]) ? body[prefix] : [];
      return {
        items: data.map((item) => normalizeGeminiItem(item, prefix)).filter(Boolean),
        next: body.nextPageToken || "",
      };
    }});
  }

  function normalizeGeminiItem(item, prefix) {
    const name = safeGeminiName(item && item.name, prefix);
    if (!name) return null;
    const size = Number(item.sizeBytes || item.size_bytes || 0);
    const model = item.model ? ` · ${safeText(item.model, 80)}` : "";
    return {
      id: name,
      name: safeText(item.displayName || item.display_name || name, 220),
      detail: prefix === "files" ? `${size.toLocaleString()} bytes · ${safeText(item.mimeType || item.mime_type || "file", 60)}` : `${safeText(item.ttl || item.expireTime || "cached content", 70)}${model}`,
      createdAt: item.createTime ? Date.parse(item.createTime) || null : null,
      purpose: prefix === "files" ? "uploaded_file" : "cached_content",
    };
  }

  async function listAnthropic(credential) {
    return collectPaged({ providerId: "anthropic", credential, category: "files", listPage: async (cursor) => {
      const url = makeUrl("https://api.anthropic.com", "/v1/files", { limit: 1000, page: cursor || undefined });
      const body = await request("anthropic", credential, url);
      return {
        items: (Array.isArray(body.data) ? body.data : []).map((item) => {
          const id = safeId(item && item.id);
          if (!id) return null;
          return { id, name: safeText(item.filename || id, 220), detail: `${Number(item.size_bytes || 0).toLocaleString()} bytes · ${safeText(item.mime_type || "file", 60)}`, createdAt: item.created_at ? Date.parse(item.created_at) || null : null, purpose: "file" };
        }).filter(Boolean),
        next: body.next_page || "",
      };
    }});
  }

  async function listGroq(credential) {
    return collectPaged({ providerId: "groq", credential, category: "files", listPage: async (cursor) => {
      const url = makeUrl("https://api.groq.com", "/openai/v1/files", cursor ? { after: cursor, limit: 100 } : { limit: 100 });
      const body = await request("groq", credential, url);
      const data = Array.isArray(body.data) ? body.data : [];
      const next = body.has_more === true ? (body.last_id || data[data.length - 1]?.id || "") : "";
      return { items: data.map((item) => {
        const id = safeId(item && item.id);
        if (!id) return null;
        return { id, name: safeText(item.filename || id, 220), detail: `${Number(item.bytes || 0).toLocaleString()} bytes · ${safeText(item.purpose || "batch file", 50)}`, createdAt: Number(item.created_at || 0) ? Number(item.created_at) * 1000 : null, purpose: safeText(item.purpose || "batch", 50) };
      }).filter(Boolean), next };
    }});
  }

  async function listCategory(providerId, credential, category) {
    if (providerId === "openai") return listOpenAi(providerId, credential, category);
    if (providerId === "gemini") return listGemini(credential, category);
    if (providerId === "anthropic") return listAnthropic(credential);
    if (providerId === "groq") return listGroq(credential);
    throw new AiError("bad_request", "This provider does not expose a supported cloud storage API in MARGYN.");
  }

  function deleteUrl(providerId, category, id) {
    if (providerId === "openai") {
      const safe = safeId(id);
      if (!safe) throw new AiError("bad_request", "Invalid remote resource identifier.");
      return category === "vector_stores"
        ? `https://api.openai.com/v1/vector_stores/${encodeURIComponent(safe)}`
        : `https://api.openai.com/v1/files/${encodeURIComponent(safe)}`;
    }
    if (providerId === "gemini") {
      const prefix = category === "cached_contents" ? "cachedContents" : "files";
      const safe = safeGeminiName(id, prefix);
      if (!safe) throw new AiError("bad_request", "Invalid Gemini resource identifier.");
      return `https://generativelanguage.googleapis.com/v1beta/${safe.split("/").map(encodeURIComponent).join("/")}`;
    }
    if (providerId === "anthropic") {
      const safe = safeId(id);
      if (!safe) throw new AiError("bad_request", "Invalid Anthropic file identifier.");
      return `https://api.anthropic.com/v1/files/${encodeURIComponent(safe)}`;
    }
    if (providerId === "groq") {
      const safe = safeId(id);
      if (!safe) throw new AiError("bad_request", "Invalid Groq file identifier.");
      return `https://api.groq.com/openai/v1/files/${encodeURIComponent(safe)}`;
    }
    throw new AiError("bad_request", "Unsupported provider resource.");
  }

  async function scan(providerId, model) {
    const caps = capabilities(providerId);
    if (!caps.supported) return { ...caps, model: safeText(model, 200), scannedAt: Date.now(), accounts: [], complete: true, counts: {} };
    const pool = uniqueCredentialPool(getCredentialPool(providerId, String(model || "")) || []);
    if (!pool.length) throw new AiError("not_configured", "No usable API key is assigned to the selected provider/model.");

    const accounts = [];
    const categoryComplete = Object.fromEntries(caps.categories.map((spec) => [spec.id, true]));
    const categoryErrors = Object.fromEntries(caps.categories.map((spec) => [spec.id, []]));
    for (let index = 0; index < pool.length; index++) {
      const credential = credentialIdentity(pool[index], index);
      const categories = {};
      const categoryStatus = {};
      const errors = [];
      for (const spec of caps.categories) {
        try {
          const result = await listCategory(providerId, credential, spec.id);
          categories[spec.id] = result.items.map((item) => ({ ...item, keyId: credential.keyId, keyName: credential.keyName }));
          categoryStatus[spec.id] = result.complete === true;
          if (!result.complete) {
            const message = `${credential.keyName}: ${spec.title} inventory exceeded the safe scan limit.`;
            errors.push(message);
            categoryErrors[spec.id].push(message);
            categoryComplete[spec.id] = false;
          }
        } catch (error) {
          categories[spec.id] = [];
          categoryStatus[spec.id] = false;
          const message = `${credential.keyName}: ${spec.title}: ${error instanceof Error ? error.message : "Could not scan this category."}`;
          errors.push(message);
          categoryErrors[spec.id].push(message);
          categoryComplete[spec.id] = false;
        }
      }
      accounts.push({ keyId: credential.keyId, keyName: credential.keyName, categories, categoryStatus, complete: errors.length === 0, errors });
    }

    const counts = {};
    for (const spec of caps.categories) counts[spec.id] = accounts.reduce((sum, account) => sum + (account.categories[spec.id] || []).length, 0);
    return {
      ...caps,
      model: safeText(model, 200),
      scannedAt: Date.now(),
      accounts,
      categoryComplete,
      categoryErrors,
      complete: Object.values(categoryComplete).every(Boolean),
      counts,
    };
  }

  async function deleteCategory(providerId, model, category, confirmation, expectedItems) {
    const caps = capabilities(providerId);
    if (!caps.supported) throw new AiError("bad_request", "This provider has no supported remote cleanup actions.");
    const spec = caps.categories.find((entry) => entry.id === category);
    if (!spec) throw new AiError("bad_request", "This cloud storage category is not supported for the selected provider.");
    if (String(confirmation || "") !== spec.confirm) throw new AiError("forbidden", `Type ${spec.confirm} exactly to confirm this deletion.`);
    if (!Array.isArray(expectedItems) || expectedItems.length > MAX_SNAPSHOT_ITEMS) throw new AiError("bad_request", "Refresh the cloud inventory before deleting resources.");

    const fresh = await scan(providerId, model);
    if (!fresh.categoryComplete || fresh.categoryComplete[category] !== true) {
      throw new AiError("conflict", "This category could not be fully verified across every assigned API key. Nothing was deleted; refresh and resolve this category's scan errors first.");
    }

    const liveItems = fresh.accounts.flatMap((account) => account.categories[category] || []);
    const snapshotKey = (item) => `${String(item && item.keyId || "")}:${String(item && item.id || "")}`;
    const snapshot = expectedItems.map(snapshotKey).sort();
    const live = liveItems.map(snapshotKey).sort();
    if (snapshot.length !== live.length || snapshot.some((id, index) => id !== live[index])) {
      throw new AiError("conflict", "Cloud storage changed since the last scan. Nothing was deleted. Refresh the inventory and review it again.");
    }
    if (!liveItems.length) return { providerId, category, deleted: 0, failed: 0, total: 0, results: [] };

    const pool = uniqueCredentialPool(getCredentialPool(providerId, String(model || "")) || []);
    const byKey = new Map(pool.map((credential, index) => [String(credential.id || `legacy-${index + 1}`), credentialIdentity(credential, index)]));
    let deleted = 0;
    let failed = 0;
    const results = [];
    for (const item of liveItems) {
      const credential = byKey.get(String(item.keyId));
      if (!credential) { failed++; results.push({ id: item.id, name: item.name, status: "failed", error: "The API key assignment changed. Refresh the inventory." }); continue; }
      try {
        const url = deleteUrl(providerId, category, item.id);
        const headers = providerId === "openai" && category === "vector_stores" ? { "OpenAI-Beta": "assistants=v2" } : {};
        const body = await request(providerId, credential, url, "DELETE", headers);
        if (providerId === "openai" || providerId === "groq") {
          if (body && body.deleted === false) throw new AiError("provider_error", "The provider did not confirm deletion.");
        }
        if (providerId === "anthropic" && body && body.type && body.type !== "file_deleted") throw new AiError("provider_error", "The provider returned an unexpected deletion result.");
        deleted++;
        results.push({ id: item.id, name: item.name, status: "deleted" });
      } catch (error) {
        failed++;
        results.push({ id: item.id, name: item.name, status: "failed", error: error instanceof Error ? error.message : "Deletion failed." });
      }
    }
    return { providerId, category, deleted, failed, total: liveItems.length, results };
  }

  return { capabilities, scan, deleteCategory };
}

module.exports = { createCloudStorageService, CAPABILITIES, PROVIDER_NAMES, MAX_ITEMS, MAX_PAGES };
