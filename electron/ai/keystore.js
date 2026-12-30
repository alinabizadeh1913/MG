"use strict";
/**
 * Main-process credential vault.
 * Persisted API secrets use Electron safeStorage; disk records contain only
 * metadata and ciphertext. Provider runtime credentials stay in the main
 * process. The Personal Key Magazine deliberately returns decrypted values
 * only to the verified local application frame for its view/copy/edit UX.
 */
const fs = require("fs");
const path = require("path");
const { randomUUID, randomInt } = require("crypto");
const { atomicWrite } = require("../projectFileStore");

function createKeystore({ userDataDir, safeStorage }) {
  const legacyFile = path.join(userDataDir, "ai-credentials.json");
  const vaultFile = path.join(userDataDir, "ai-key-vault.json");
  const legacyMem = new Map();
  const keyMem = new Map();
  const toolSecretMem = new Map();
  let legacyDisk = null;
  let vault = null;

  const canEncrypt = () => {
    try {
      if (!safeStorage || !safeStorage.isEncryptionAvailable()) return false;
      // Electron's Linux basic_text backend uses a hard-coded password and
      // does not provide meaningful at-rest protection. Refuse persistence
      // there rather than silently presenting weak encryption as secure.
      if (typeof safeStorage.getSelectedStorageBackend === "function" &&
          safeStorage.getSelectedStorageBackend() === "basic_text") return false;
      return true;
    } catch { return false; }
  };
  // A missing file means "nothing saved yet". A file that exists but cannot be
  // read or parsed must never be treated as empty: the next save would replace
  // every stored key. Keep it untouched and report the problem instead.
  const readStore = (file) => {
    let text;
    try { text = fs.readFileSync(file, "utf8"); }
    catch (error) {
      if (error.code === "ENOENT") return null;
      throw new Error(`MARGYN could not read ${path.basename(file)}. Nothing was changed; close other programs using it and retry.`);
    }
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {}
    throw new Error(`MARGYN's ${path.basename(file)} is damaged. It was left untouched so your keys can be recovered.`);
  };
  const loadLegacy = () => {
    if (legacyDisk) return legacyDisk;
    const parsed = readStore(legacyFile);
    legacyDisk = { v: 1, providers: parsed?.providers || {} };
    return legacyDisk;
  };
  const loadVault = () => {
    if (vault) return vault;
    const parsed = readStore(vaultFile) || {};
    const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
    vault = {
      v: 4,
      keys: record(parsed.keys),
      assignments: record(parsed.assignments),
      providerEnabled: record(parsed.providerEnabled),
      toolSecrets: record(parsed.toolSecrets),
      personalMagazine: record(parsed.personalMagazine),
    };
    return vault;
  };
  // Never falls back to truncating the live file.
  const persistLegacy = () => atomicWrite(legacyFile, JSON.stringify(legacyDisk), fs, path);
  const persistVault = () => atomicWrite(vaultFile, JSON.stringify(vault), fs, path);

  // Unnamed keys imported from the pre-vault credential store receive a
  // cryptographically random, readable 8-character label beginning with a letter.
  const LABEL_FIRST = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  const LABEL_CHARS = LABEL_FIRST + "0123456789";
  function generateKeyLabel(existingNames = new Set()) {
    for (let attempt = 0; attempt < 128; attempt++) {
      let label = LABEL_FIRST[randomInt(0, LABEL_FIRST.length)];
      for (let i = 1; i < 8; i++) label += LABEL_CHARS[randomInt(0, LABEL_CHARS.length)];
      if (!existingNames.has(label)) return label;
    }
    // The random UUID suffix makes this practically unreachable, while keeping
    // the public label at the requested eight characters.
    return `K${randomUUID().replace(/-/g, "").slice(0, 7)}`;
  }

  /**
   * Move credentials created by older app versions into the key vault. The
   * old file already contains OS-encrypted ciphertext, so migration copies
   * ciphertext directly and never needs to expose the secret to the renderer.
   * Imported keys become the provider default so they continue working for
   * existing models without requiring the user to re-enter or reassign them.
   */
  function migrateLegacyKeys() {
    const old = loadLegacy();
    const current = loadVault();
    const existingNames = new Set(Object.values(current.keys).map((r) => String(r && r.name || "")));
    let vaultChanged = false;
    let legacyChanged = false;

    for (const [providerId, rec] of Object.entries(old.providers || {})) {
      if (!rec || typeof rec.key !== "string" || !rec.key.trim()) continue;
      const id = randomUUID();
      const name = generateKeyLabel(existingNames);
      existingNames.add(name);
      const createdAt = Number(rec.updatedAt) || Date.now();
      current.keys[id] = {
        id, name, providerId, baseUrl: rec.baseUrl || undefined,
        secret: rec.key, createdAt, updatedAt: Date.now(), importedLegacy: true,
      };
      if (!current.assignments[providerId]) current.assignments[providerId] = {};
      const defaults = Array.isArray(current.assignments[providerId].__default__)
        ? current.assignments[providerId].__default__ : [];
      if (!defaults.includes(id)) current.assignments[providerId].__default__ = [...defaults, id];

      const decrypted = legacyGet(providerId);
      if (decrypted && decrypted.key) {
        keyMem.set(id, { ...decrypted, id, name, providerId, persisted: true });
      }
      delete old.providers[providerId];
      legacyMem.delete(providerId);
      vaultChanged = true;
      legacyChanged = true;
    }

    // Repair keys stranded by builds that saved them without any assignment.
    // Only providers with no assignment record at all are touched, so a user
    // who deliberately unassigned a key is left alone.
    const stranded = new Map();
    for (const [id, rec] of Object.entries(current.keys)) {
      if (!rec || current.assignments[rec.providerId]) continue;
      const prev = stranded.get(rec.providerId);
      if (!prev || (rec.createdAt || 0) >= prev.createdAt) stranded.set(rec.providerId, { id, createdAt: rec.createdAt || 0 });
    }
    for (const [providerId, { id }] of stranded) {
      current.assignments[providerId] = { __default__: [id] };
      vaultChanged = true;
    }

    if (vaultChanged) persistVault();
    if (legacyChanged) persistLegacy();
  }
  /** The first key saved for a provider becomes its default. */
  function assignFirstDefault(providerId, id) {
    const v = loadVault();
    const byModel = v.assignments[providerId] || (v.assignments[providerId] = {});
    if (!Array.isArray(byModel.__default__) || !byModel.__default__.length) byModel.__default__ = [id];
  }
  // Keys held only in memory (OS encryption unavailable) are not in vault.keys.
  function sessionIds(providerId) {
    return [...keyMem.entries()].filter(([, r]) => r.providerId === providerId && !r.persisted).map(([id]) => id);
  }

  function normalizeBase(u) {
    if (!u) return undefined;
    const s = String(u).trim().replace(/\/+$/, "");
    if (!/^https?:\/\//i.test(s)) throw new Error("Base URL must start with http:// or https://");
    const parsed = new URL(s);
    if (!parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error("Base URL must not contain credentials, query parameters or fragments.");
    const loopback = ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname.toLowerCase());
    if (parsed.protocol === "http:" && !loopback) {
      throw new Error("HTTPS is required for remote AI endpoints so API keys are not sent in clear text. HTTP is allowed only for a local loopback service.");
    }
    return s;
  }
  function validateKey(apiKey) {
    const key = String(apiKey || "").trim();
    if (key.length < 8) throw new Error("That does not look like a valid API key.");
    if (/\s/.test(key)) throw new Error("API keys cannot contain spaces.");
    return key;
  }
  function decryptRecord(id, rec) {
    const cached = keyMem.get(id);
    if (cached) return cached;
    if (!rec || !rec.secret || !canEncrypt()) return null;
    try {
      const key = safeStorage.decryptString(Buffer.from(rec.secret, "base64"));
      const out = { key, persisted: true, baseUrl: rec.baseUrl, providerId: rec.providerId, name: rec.name, id };
      keyMem.set(id, out);
      return out;
    } catch { return null; }
  }
  function getById(id) {
    const cached = keyMem.get(id);
    if (cached) return cached;
    const rec = loadVault().keys[id];
    return decryptRecord(id, rec);
  }
  function legacyGet(providerId) {
    const cached = legacyMem.get(providerId);
    if (cached) return cached;
    const rec = loadLegacy().providers[providerId];
    if (!rec || !rec.key || !canEncrypt()) return null;
    try {
      const key = safeStorage.decryptString(Buffer.from(rec.key, "base64"));
      const out = { key, baseUrl: rec.baseUrl, persisted: true, legacy: true };
      legacyMem.set(providerId, out);
      return out;
    } catch { return null; }
  }
  function selectedIds(providerId, model) {
    const a = loadVault().assignments[providerId] || {};
    const exact = model ? a[model] : null;
    const defaults = a.__default__;
    if (Array.isArray(exact) && exact.length) return exact;
    if (Array.isArray(defaults) && defaults.length) return defaults;
    if (!model) return Object.keys(loadVault().keys).filter((id) => loadVault().keys[id].providerId === providerId);
    return [];
  }

  return {
    canEncrypt,
    set(providerId, apiKey, baseUrl) {
      const key = validateKey(apiKey);
      const base = normalizeBase(baseUrl);
      loadLegacy();
      if (canEncrypt()) {
        legacyDisk.providers[providerId] = { key: safeStorage.encryptString(key).toString("base64"), baseUrl: base, updatedAt: Date.now() };
        persistLegacy();
        legacyMem.set(providerId, { key, baseUrl: base, persisted: true });
        return { persisted: true };
      }
      legacyMem.set(providerId, { key, baseUrl: base, persisted: false });
      return { persisted: false };
    },
    get(providerId) {
      const pool = this.getCredentialPool(providerId, "");
      return pool[0] || legacyGet(providerId);
    },
    getCredentialPool(providerId, model) {
      migrateLegacyKeys();
      const ids = selectedIds(providerId, model);
      const fromVault = ids.map(getById).filter((x) => x && x.key && x.providerId === providerId);
      if (fromVault.length) return fromVault;
      const session = sessionIds(providerId).map(getById);
      if (session.length) return session;
      // An unassigned named key is never silently used for a model. The blank
      // model path is reserved for provider diagnostics/model-catalog calls.
      if (!model) {
        const allIds = Object.keys(loadVault().keys).filter((id) => loadVault().keys[id].providerId === providerId);
        const all = allIds.map(getById).filter((x) => x && x.key && x.providerId === providerId);
        if (all.length) return all;
      }
      const legacy = legacyGet(providerId);
      return legacy ? [legacy] : [];
    },
    addApiKey({ name, providerId, apiKey, baseUrl }) {
      const cleanName = String(name || "").trim().slice(0, 64);
      const existingNames = new Set(Object.values(loadVault().keys).map((r) => String(r && r.name || "")));
      const finalName = cleanName || generateKeyLabel(existingNames);
      const key = validateKey(apiKey);
      const base = normalizeBase(baseUrl);
      const id = randomUUID();
      const createdAt = Date.now();
      if (canEncrypt()) {
        migrateLegacyKeys();
        loadVault().keys[id] = { id, name: finalName, providerId, baseUrl: base, secret: safeStorage.encryptString(key).toString("base64"), createdAt, updatedAt: createdAt };
        assignFirstDefault(providerId, id);
        persistVault();
        keyMem.set(id, { id, name: finalName, providerId, baseUrl: base, key, persisted: true });
        return { id, persisted: true };
      }
      keyMem.set(id, { id, name: finalName, providerId, baseUrl: base, key, persisted: false, createdAt });
      return { id, persisted: false };
    },
    /**
     * Personal API-key magazine. Secret values are encrypted with the OS-backed
     * Electron safeStorage service. Decrypted values are returned only to the
     * trusted renderer when the user opens the magazine (view/copy/edit UX).
     */
    getPersonalKeyMagazine() {
      if (!canEncrypt()) {
        throw new Error("OS secure storage is unavailable. Unlock or configure the operating-system key store before opening saved API keys.");
      }
      const records = loadVault().personalMagazine || {};
      const rows = [];
      for (const [id, rec] of Object.entries(records)) {
        if (!rec || typeof rec !== "object" || typeof rec.secret !== "string") continue;
        let apiKey;
        try {
          apiKey = safeStorage.decryptString(Buffer.from(rec.secret, "base64"));
        } catch {
          throw new Error("A saved Personal API key could not be decrypted. The encrypted vault was left untouched.");
        }
        rows.push({
          id: String(id),
          label: String(rec.label || "").slice(0, 120),
          company: String(rec.company || "Other").slice(0, 80),
          apiKey: String(apiKey || ""),
          baseUrl: String(rec.baseUrl || "").slice(0, 400),
          note: String(rec.note || "").slice(0, 500),
          createdAt: Number(rec.createdAt) || Date.now(),
          updatedAt: Number(rec.updatedAt) || Number(rec.createdAt) || Date.now(),
        });
      }
      return rows.sort((a, b) => b.updatedAt - a.updatedAt);
    },
    savePersonalKeyMagazine(entries) {
      if (!canEncrypt()) {
        throw new Error("OS secure storage is unavailable. Personal API keys were not saved in plaintext.");
      }
      if (!Array.isArray(entries) || entries.length > 500) {
        throw new Error("The Personal API key magazine must contain at most 500 entries.");
      }
      const next = {};
      for (const item of entries) {
        if (!item || typeof item !== "object") throw new Error("Invalid Personal API key entry.");
        const id = String(item.id || randomUUID()).trim();
        const apiKey = String(item.apiKey || "").trim();
        if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new Error("Invalid Personal API key entry identifier.");
        if (!apiKey || apiKey.length > 8192) throw new Error("Each Personal API key must be non-empty and no longer than 8192 characters.");
        if (next[id]) throw new Error("Duplicate Personal API key entry identifier.");
        const createdAt = Number(item.createdAt) || Date.now();
        const updatedAt = Number(item.updatedAt) || createdAt;
        next[id] = {
          id,
          label: String(item.label || "").slice(0, 120),
          company: String(item.company || "Other").slice(0, 80),
          secret: safeStorage.encryptString(apiKey).toString("base64"),
          baseUrl: String(item.baseUrl || "").slice(0, 400),
          note: String(item.note || "").slice(0, 500),
          createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
          updatedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now(),
        };
      }
      const v = loadVault();
      const previous = v.personalMagazine;
      v.personalMagazine = next;
      try {
        persistVault();
      } catch (error) {
        v.personalMagazine = previous;
        throw error;
      }
      return { persisted: true, count: Object.keys(next).length };
    },
    listApiKeys() {
      migrateLegacyKeys();
      const v = loadVault();
      // Also repair vault entries from interim builds that were saved without
      // a label. Keep the generated label persistent so confirmations and
      // model assignments remain stable across restarts.
      const existingNames = new Set(Object.values(v.keys).map((r) => String(r && r.name || "").trim()).filter(Boolean));
      let renamed = false;
      for (const [id, rec] of Object.entries(v.keys)) {
        if (!rec || String(rec.name || "").trim()) continue;
        rec.name = generateKeyLabel(existingNames);
        existingNames.add(rec.name);
        const cached = keyMem.get(id);
        if (cached) cached.name = rec.name;
        renamed = true;
      }
      if (renamed) persistVault();
      const rows = new Map();
      for (const [id, rec] of Object.entries(v.keys)) {
        const usable = !!getById(id);
        rows.set(id, { id, name: String(rec.name || "Unnamed key"), providerId: String(rec.providerId || "custom"), baseUrl: rec.baseUrl || "", createdAt: rec.createdAt || 0, persisted: true, usable, assignments: Object.entries(v.assignments).flatMap(([pid, byModel]) => Object.entries(byModel || {}).filter(([, ids]) => Array.isArray(ids) && ids.includes(id)).map(([model]) => `${pid}:${model}`)) });
      }
      for (const [id, rec] of keyMem.entries()) if (!rows.has(id)) rows.set(id, { id, name: rec.name || "Unnamed key", providerId: rec.providerId, baseUrl: rec.baseUrl || "", createdAt: rec.createdAt || 0, persisted: !!rec.persisted, usable: true, assignments: [] });
      return Array.from(rows.values()).sort((a, b) => b.createdAt - a.createdAt);
    },
    removeApiKey(id) {
      keyMem.delete(id);
      loadVault();
      delete vault.keys[id];
      for (const byModel of Object.values(vault.assignments)) for (const [model, ids] of Object.entries(byModel || {})) {
        if (Array.isArray(ids)) byModel[model] = ids.filter((x) => x !== id);
      }
      persistVault();
      return true;
    },
    assignApiKeys(providerId, model, keyIds) {
      const v = loadVault();
      const target = String(model || "__default__").trim().slice(0, 200) || "__default__";
      if (!Array.isArray(keyIds) || keyIds.length > 50) throw new Error("Choose a valid API-key list.");
      const unique = [...new Set(keyIds.map(String))];
      for (const id of unique) {
        const rec = v.keys[id] || keyMem.get(id);
        if (!rec || rec.providerId !== providerId || !getById(id)) throw new Error("A selected API key is unavailable or belongs to another provider.");
      }
      if (!v.assignments[providerId]) v.assignments[providerId] = {};
      if (unique.length) v.assignments[providerId][target] = unique;
      else delete v.assignments[providerId][target];
      persistVault();
      return { assigned: unique.length };
    },
    assignedApiKeys(providerId, model) { migrateLegacyKeys(); return selectedIds(providerId, model).slice(); },
    setProviderEnabled(providerId, enabled) {
      loadVault();
      vault.providerEnabled[providerId] = enabled === true;
      persistVault();
      return enabled === true;
    },
    isProviderEnabled(providerId) {
      // Providers are opt-in. A provider stays off until the user explicitly
      // turns its switch on, including on a fresh install and after migration.
      return loadVault().providerEnabled[providerId] === true;
    },
    remove(providerId) {
      migrateLegacyKeys();
      legacyMem.delete(providerId);
      loadLegacy(); loadVault();
      let vaultChanged = false;
      for (const [id, rec] of Object.entries(vault.keys)) {
        if (rec && rec.providerId === providerId) {
          delete vault.keys[id]; keyMem.delete(id); vaultChanged = true;
        }
      }
      if (vault.assignments[providerId]) { delete vault.assignments[providerId]; vaultChanged = true; }
      if (vaultChanged) persistVault();
      if (legacyDisk.providers[providerId]) { delete legacyDisk.providers[providerId]; persistLegacy(); }
    },
    status(providerId) {
      const pool = this.getCredentialPool(providerId, "");
      const legacy = legacyGet(providerId);
      const first = pool[0] || legacy;
      const vaultMeta = this.listApiKeys().filter((x) => x.providerId === providerId);
      const anyVaultAvailable = vaultMeta.some((x) => x.usable);
      const rec = loadLegacy().providers[providerId];
      return {
        configured: !!first || anyVaultAvailable,
        persisted: first ? first.persisted : vaultMeta.some((x) => x.persisted && x.usable),
        stale: !!(rec && !legacy) || vaultMeta.some((x) => !x.usable),
        baseUrl: (first && first.baseUrl) || (rec && rec.baseUrl) || (vaultMeta[0] && vaultMeta[0].baseUrl) || undefined,
        enabled: this.isProviderEnabled(providerId),
        keyCount: vaultMeta.length + (legacy ? 1 : 0),
      };
    },
    setToolSecret(toolId, secret) {
      const id = String(toolId || "").trim();
      if (!/^[a-z0-9_-]{2,40}$/i.test(id)) throw new Error("Invalid tool identifier.");
      const key = validateKey(secret);
      if (canEncrypt()) {
        const v = loadVault();
        v.toolSecrets[id] = { secret: safeStorage.encryptString(key).toString("base64"), updatedAt: Date.now() };
        persistVault();
        toolSecretMem.set(id, { key, persisted: true });
        return { persisted: true };
      }
      toolSecretMem.set(id, { key, persisted: false });
      return { persisted: false };
    },
    getToolSecret(toolId) {
      const id = String(toolId || "").trim();
      const cached = toolSecretMem.get(id);
      if (cached) return cached;
      const rec = loadVault().toolSecrets[id];
      if (!rec || !rec.secret || !canEncrypt()) return null;
      try {
        const key = safeStorage.decryptString(Buffer.from(rec.secret, "base64"));
        const out = { key, persisted: true };
        toolSecretMem.set(id, out);
        return out;
      } catch { return null; }
    },
    toolSecretStatus(toolId) {
      const id = String(toolId || "").trim();
      const inMemory = toolSecretMem.get(id);
      const rec = loadVault().toolSecrets[id];
      const usable = !!(inMemory && inMemory.key) || !!(rec && rec.secret && canEncrypt() && this.getToolSecret(id));
      return { configured: usable, persisted: !!(inMemory ? inMemory.persisted : rec && rec.secret && canEncrypt()), provider: id };
    },
    removeToolSecret(toolId) {
      const id = String(toolId || "").trim();
      toolSecretMem.delete(id);
      const v = loadVault();
      if (v.toolSecrets[id]) { delete v.toolSecrets[id]; persistVault(); }
      return true;
    },
    clearMemory() { legacyMem.clear(); keyMem.clear(); toolSecretMem.clear(); },
    // Reset only in-memory caches here; dataLifecycle removes the encrypted
    // files in one staged operation. Nulling parsed documents prevents stale
    // credentials from being served after the renderer reloads.
    resetMemory() {
      legacyMem.clear();
      keyMem.clear();
      toolSecretMem.clear();
      legacyDisk = null;
      vault = null;
    },
  };
}

module.exports = { createKeystore };
