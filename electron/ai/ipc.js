"use strict";
/**
 * IPC surface of the AI subsystem. Everything returns { ok, data } or
 * { ok:false, error:{code,message,...} } because Electron drops custom
 * properties of thrown errors. Secrets never cross this boundary outward.
 */
const { createKeystore } = require("./keystore");
const { createGuard } = require("./billing");
const { createAiDbStore } = require("./aidb");
const { createEngine } = require("./engine");
const { PROVIDERS, publicMeta } = require("./providers");
const { AiError, classifyTransport } = require("./errors");
const fs = require("fs");
const path = require("path");
const nodeNet = require("node:net");
const { createZip, sanitizeName, MAX_FILE_BYTES, MAX_TOTAL_BYTES, writeBridgeZipFile, verifyBridgeZipFile } = require("./artifacts");
const { createWindowsFileClipboardWriter } = require("./windowsClipboard");
const { extractZipTextBase64, MAX_ARCHIVE_BYTES } = require("./zipText");
const { createCloudStorageService } = require("./cloudStorage");

const MAX_ACTIVE = 2; // never more than 2 in-flight AI calls (low-end hardware)
const MAX_MESSAGES = 200;
const MAX_IMAGES = 8;
const MAX_IMAGE_B64 = 7 * 1024 * 1024;
const MAX_TOTAL_CHARS = 6 * 1024 * 1024;
const MODEL_RX = /^[\w.\-:/@+ ]{1,200}$/;
const FLUSH_MS = 40;

function validateRequest(r) {
  const bad = (m) => new AiError("bad_request", m);
  if (!r || typeof r !== "object") throw bad("Invalid request.");
  if (!Array.isArray(r.messages) || r.messages.length < 1 || r.messages.length > MAX_MESSAGES)
    throw bad("Invalid message list.");
  let chars = typeof r.system === "string" ? r.system.length : 0;
  let images = 0;
  const messages = r.messages.map((m) => {
    if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.text !== "string")
      throw bad("Invalid message.");
    chars += m.text.length;
    const imgs = [];
    for (const im of m.images || []) {
      if (!im || typeof im.data !== "string" || !/^image\/(png|jpeg|webp|gif)$/.test(im.mime))
        throw bad("Invalid image.");
      if (im.data.length > MAX_IMAGE_B64) throw bad("An image is too large. Reduce its resolution.");
      images++;
      chars += im.data.length;
      imgs.push({ mime: im.mime, data: im.data });
    }
    return imgs.length ? { role: m.role, text: m.text, images: imgs } : { role: m.role, text: m.text };
  });
  if (images > MAX_IMAGES) throw bad("Too many images in one request.");
  if (chars > MAX_TOTAL_CHARS)
    throw new AiError("context_length", "The request is too large. Select fewer pages.");
  const num = (v, lo, hi) => (typeof v === "number" && Number.isFinite(v) ? Math.min(Math.max(v, lo), hi) : undefined);
  return {
    system: typeof r.system === "string" ? r.system : undefined,
    messages,
    json: !!r.json,
    stream: r.stream !== false,
    maxOutputTokens: num(r.maxOutputTokens, 16, 65536),
    temperature: num(r.temperature, 0, 2),
    thinking: r.thinking === true,
    reasoningEffort: ["low", "medium", "high"].includes(r.reasoningEffort) ? r.reasoningEffort : undefined,
    webSearchMode: r.webSearchMode === "native" ? "native" : undefined,
  };
}

function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (nodeNet.isIP(host) === 6) {
    return host === "::" || host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:") || host.startsWith("::ffff:127.") || host.startsWith("::ffff:10.") || host.startsWith("::ffff:192.168.");
  }
  if (nodeNet.isIP(host) === 4) {
    const [a, b] = host.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  return false;
}

function registerAiIpc({ ipcMain, app, safeStorage, getWindow, net, shell, dialog, clipboard, BrowserWindow, engineOverride, keystoreOverride, guardOverride, aidbOverride, cloudStorageOverride }) {
  const fileClipboard = createWindowsFileClipboardWriter();
  const keystore =
    keystoreOverride || createKeystore({ userDataDir: app.getPath("userData"), safeStorage });
  const guard = guardOverride || createGuard({ userDataDir: app.getPath("userData") });
  const aidb = aidbOverride || createAiDbStore({ userDataDir: app.getPath("userData") });
  const providerFetch = net && net.fetch ? (u, i) => net.fetch(u, i) : globalThis.fetch;
  const engine =
    engineOverride ||
    createEngine({
      guard,
      getCredentials: (id) => keystore.get(id),
      getCredentialPool: (id, model) => keystore.getCredentialPool(id, model),
      getToolSecret: (id) => keystore.getToolSecret(id),
      isProviderEnabled: (id) => keystore.isProviderEnabled(id),
      // Chromium's network stack: honours the user's system proxy and certificate
      // store (standard, supported connectivity; nothing is routed around restrictions).
      fetchImpl: providerFetch,
      userDataDir: app.getPath("userData"),
    });
  const cloudStorage = cloudStorageOverride || createCloudStorageService({
    getCredentialPool: (id, model) => keystore.getCredentialPool(id, model),
    fetchImpl: providerFetch,
  });
  /** @type {Map<string, AbortController>} */
  const active = new Map();
  /** @type {Map<string, AbortController>} */
  const searches = new Map();

  const ok = (data) => ({ ok: true, data });
  const fail = (e, providerId) => {
    // Only classify as transport/network/provider errors when a provider was involved.
    // Bridge clipboard / offline paths must never surface "provider" or "network" wording.
    let err;
    if (e instanceof AiError) {
      err = e;
    } else if (providerId) {
      err = classifyTransport(e, [], providerId);
    } else {
      const msg = e && e.message ? String(e.message) : "Unexpected error.";
      err = new AiError("unknown", msg);
    }
    return { ok: false, error: err.toJSON ? err.toJSON() : { code: "unknown", message: "Unexpected error." } };
  };
  const trusted = (event) => {
    const w = getWindow && getWindow();
    if (!w || w.isDestroyed() || event.sender !== w.webContents) return false;
    // IPC from child frames is never needed by MARGYN. Electron 44 exposes
    // senderFrame for every IPC event; retain the sender-only fallback for
    // unit-test doubles and older embedded test harnesses.
    if (event.senderFrame && event.sender.mainFrame && event.senderFrame !== event.sender.mainFrame) return false;
    if (event.senderFrame && typeof event.senderFrame.url === "string") {
      try {
        const u = new URL(event.senderFrame.url);
        const packaged = u.protocol === "app:" && u.hostname === "bundle";
        const localDev = u.protocol === "http:" && ["localhost", "127.0.0.1", "::1"].includes(u.hostname.toLowerCase().replace(/^\[|\]$/g, ""));
        if (!packaged && !localDev) return false;
      } catch { return false; }
    }
    return true;
  };
  const guard_ = (fn) => async (event, payload) => {
    try {
      if (!trusted(event)) throw new AiError("forbidden", "Untrusted caller.");
      return await fn(event, payload || {});
    } catch (e) {
      return fail(e, payload && payload.providerId);
    }
  };
  const needProvider = (id) => {
    if (typeof id !== "string" || !PROVIDERS[id]) throw new AiError("bad_request", "Unknown provider.");
    return PROVIDERS[id];
  };

  ipcMain.handle(
    "ai:providers",
    guard_(async () =>
      ok({
        secureStorage: keystore.canEncrypt(),
        providers: Object.keys(PROVIDERS).map((id) => publicMeta(id, keystore.status(id))),
      }),
    ),
  );

  ipcMain.handle(
    "ai:set-credentials",
    guard_(async (_e, { providerId, apiKey, baseUrl }) => {
      const p = needProvider(providerId);
      if (p.customBase && !baseUrl) throw new AiError("bad_request", "Enter the base URL of the service.");
      if (!p.customBase && baseUrl) baseUrl = undefined;
      try {
        const r = keystore.set(providerId, apiKey, baseUrl);
        try { engine.invalidateModelHealth(providerId); } catch {}
        return ok({ persisted: r.persisted });
      } catch (e) {
        throw new AiError("bad_request", String(e && e.message ? e.message : "Could not save the key."));
      }
    }),
  );

  ipcMain.handle(
    "ai:remove-credentials",
    guard_(async (_e, { providerId }) => {
      needProvider(providerId);
      keystore.remove(providerId);
      try { engine.invalidateModelHealth(providerId); } catch {}
      return ok(true);
    }),
  );

  ipcMain.handle("ai:cloud-storage-capabilities", guard_(async (_e, { providerId }) => {
    needProvider(providerId);
    return ok(cloudStorage.capabilities(providerId));
  }));
  ipcMain.handle("ai:cloud-storage-scan", guard_(async (_e, { providerId, model }) => {
    needProvider(providerId);
    if (typeof model !== "string" || model.length > 200 || (model && !MODEL_RX.test(model))) throw new AiError("bad_request", "Invalid model identifier.");
    return ok(await cloudStorage.scan(providerId, model));
  }));
  ipcMain.handle("ai:cloud-storage-delete", guard_(async (_e, { providerId, model, category, confirmation, expectedItems }) => {
    needProvider(providerId);
    if (typeof model !== "string" || model.length > 200 || (model && !MODEL_RX.test(model))) throw new AiError("bad_request", "Invalid model identifier.");
    return ok(await cloudStorage.deleteCategory(providerId, model, category, confirmation, expectedItems));
  }));

  ipcMain.handle("ai:personal-key-magazine-list", guard_(async () => {
    try { return ok({ entries: keystore.getPersonalKeyMagazine() }); }
    catch (e) { throw new AiError("not_configured", String(e && e.message || "Secure storage is unavailable.")); }
  }));
  ipcMain.handle("ai:personal-key-magazine-save", guard_(async (_e, { entries }) => {
    try { return ok(keystore.savePersonalKeyMagazine(entries)); }
    catch (e) { throw new AiError("bad_request", String(e && e.message || "Could not securely save the Personal API key magazine.")); }
  }));
  ipcMain.handle("ai:key-vault-list", guard_(async () => ok({ keys: keystore.listApiKeys() })));
  ipcMain.handle("ai:key-vault-add", guard_(async (_e, { name, providerId, apiKey, baseUrl }) => {
    const p = needProvider(providerId);
    if (p.customBase && !baseUrl) throw new AiError("bad_request", "Enter the custom provider base URL.");
    if (!p.customBase) baseUrl = undefined;
    try {
      const row = keystore.addApiKey({ name, providerId, apiKey, baseUrl });
      try { engine.invalidateModelHealth(providerId); } catch {}
      return ok(row);
    }
    catch (e) { throw new AiError("bad_request", String(e && e.message || "Could not save this API key.")); }
  }));
  ipcMain.handle("ai:key-vault-remove", guard_(async (_e, { keyId, confirmation }) => {
    const row = keystore.listApiKeys().find((x) => x.id === keyId);
    if (!row) throw new AiError("not_configured", "API key was not found.");
    // Explicit UI confirmation is enough; accept CONFIRM or the legacy typed phrase.
    const phrase = String(confirmation || "").trim();
    const legacy = `DELETE ${String(row.name).toUpperCase()}`;
    if (phrase !== "CONFIRM" && phrase !== legacy) {
      throw new AiError("forbidden", "Confirm deletion to permanently remove this API key.");
    }
    keystore.removeApiKey(keyId);
    try { if (row && row.providerId) engine.invalidateModelHealth(row.providerId); } catch {}
    return ok(true);
  }));
  ipcMain.handle("ai:key-vault-assigned", guard_(async (_e, { providerId, model }) => {
    needProvider(providerId);
    return ok({ keyIds: keystore.assignedApiKeys(providerId, String(model || "")) });
  }));
  ipcMain.handle("ai:key-vault-assign", guard_(async (_e, { providerId, model, keyIds }) => {
    needProvider(providerId);
    try {
      const r = keystore.assignApiKeys(providerId, String(model || "__default__"), keyIds);
      try { engine.invalidateModelHealth(providerId); } catch {}
      return ok(r);
    }
    catch (e) { throw new AiError("bad_request", String(e && e.message || "Could not assign API keys.")); }
  }));
  ipcMain.handle("ai:provider-enabled", guard_(async (_e, { providerId, enabled }) => {
    needProvider(providerId);
    return ok({ enabled: keystore.setProviderEnabled(providerId, enabled === true) });
  }));

  // External web search uses a dedicated encrypted tool secret. The key never leaves main.
  ipcMain.handle("ai:web-search-status", guard_(async () => ok(keystore.toolSecretStatus("tavily"))));
  ipcMain.handle("ai:web-search-key-set", guard_(async (_e, { apiKey }) => {
    try { return ok(keystore.setToolSecret("tavily", apiKey)); }
    catch (e) { throw new AiError("bad_request", String(e && e.message || "Could not save the Web Search key.")); }
  }));
  ipcMain.handle("ai:web-search-key-remove", guard_(async () => ok(keystore.removeToolSecret("tavily"))));
  ipcMain.handle("ai:web-search", guard_(async (_e, { query, requestId }) => {
    const id = typeof requestId === "string" && requestId.length <= 64 ? requestId : null;
    const ctrl = new AbortController();
    if (id) searches.set(id, ctrl);
    try { return ok(await engine.searchWeb(query, ctrl.signal)); }
    finally { if (id) searches.delete(id); }
  }));
  ipcMain.handle("ai:open-source", guard_(async (_e, { url }) => {
    if (typeof url !== "string" || url.length > 2048) throw new AiError("forbidden", "Invalid source URL.");
    let parsed;
    try { parsed = new URL(url); } catch { throw new AiError("forbidden", "Invalid source URL."); }
    const host = parsed.hostname.toLowerCase();
    if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password || isPrivateOrLocalHost(host)) {
      throw new AiError("forbidden", "Only public HTTP/HTTPS source links can be opened.");
    }
    if (!shell || typeof shell.openExternal !== "function") throw new AiError("unknown", "Cannot open source links here.");
    await shell.openExternal(parsed.href);
    return ok(true);
  }));

  const saveBytesWithDialog = async (bytes, defaultName, filterName, extensions) => {
    if (!dialog || typeof dialog.showSaveDialog !== "function") throw new AiError("unknown", "The save dialog is unavailable.");
    const win = getWindow && getWindow();
    const options = { title: "Save AI-generated file", defaultPath: path.join(app.getPath("downloads"), defaultName), filters: [{ name: filterName, extensions }] };
    const result = win && !win.isDestroyed() ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (!result || result.canceled || !result.filePath) return null;
    const filePath = result.filePath;
    const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
    try {
      await fs.promises.writeFile(tempPath, bytes, { flag: "wx" });
      await fs.promises.rename(tempPath, filePath);
      return filePath;
    } catch (e) {
      try { await fs.promises.unlink(tempPath); } catch {}
      throw new AiError("unknown", `Could not save the generated file: ${String(e && e.message || "write failed")}`);
    }
  };

  ipcMain.handle("ai:extract-zip-text", guard_(async (_e, { fileName, data }) => {
    if (typeof fileName !== "string" || !/\.zip$/i.test(fileName)) throw new AiError("bad_request", "Choose a ZIP archive.");
    if (typeof data !== "string" || data.length > Math.ceil(MAX_ARCHIVE_BYTES * 4 / 3) + 8) throw new AiError("context_length", "The ZIP attachment exceeds the 12 MB compressed limit.");
    try { return ok(extractZipTextBase64(data)); }
    catch (error) { throw new AiError("bad_request", String(error && error.message || "Could not safely read this ZIP archive.")); }
  }));

  ipcMain.handle("ai:save-artifact", guard_(async (_e, { name, mime, content }) => {
    if (typeof content !== "string" || !content.length) throw new AiError("bad_request", "The generated file is empty.");
    const fileName = sanitizeName(name, "margyn-artifact.txt");
    const bytes = Buffer.from(content, "utf8");
    if (bytes.length > MAX_FILE_BYTES) throw new AiError("context_length", "The generated file exceeds the 1.5 MB save limit.");
    const ext = fileName.split(".").pop().toLowerCase();
    const filePath = await saveBytesWithDialog(bytes, fileName, `${String(mime || "Text file").slice(0, 48)}`, [ext]);
    return ok({ filePath });
  }));
  ipcMain.handle("ai:save-artifacts-zip", guard_(async (_e, { artifacts }) => {
    if (!Array.isArray(artifacts) || artifacts.length < 1 || artifacts.length > 5) throw new AiError("bad_request", "Choose between 1 and 5 generated files.");
    let total = 0;
    const safeFiles = artifacts.map((item, index) => {
      const name = sanitizeName(item && item.name, `artifact-${index + 1}.txt`);
      const content = String(item && item.content || "");
      const size = Buffer.byteLength(content, "utf8");
      if (!content || size > MAX_FILE_BYTES) throw new AiError("context_length", `${name} is empty or too large.`);
      total += size;
      if (total > MAX_TOTAL_BYTES) throw new AiError("context_length", "The generated ZIP exceeds the 7 MB limit.");
      return { name, content };
    });
    const bytes = createZip(safeFiles);
    const filePath = await saveBytesWithDialog(bytes, "margyn-ai-artifacts.zip", "ZIP archive", ["zip"]);
    return ok({ filePath });
  }));
  // Lazy STA clipboard worker: prewarming overlaps its cold start with PDF capture,
  // while the warm process is reused for ZIP copies and exits shortly after idle.
  ipcMain.handle("ai:bridge-clipboard-prewarm", guard_(async () => ok(await fileClipboard.prewarm())));
  const copyFileReferenceToClipboard = (filePath) => fileClipboard.copyFileReferenceToClipboard(filePath);
  const placePackageFile = async (tempPath, filePath) => {
    try {
      await fs.promises.rename(tempPath, filePath);
      return;
    } catch (renameError) {
      if (process.platform !== "win32") throw renameError;
      // Windows can reject rename-over-existing. Move the prior valid package to
      // a same-directory backup first, then restore it if the replacement fails.
      // Unlike unlink-then-rename, this never discards the last good ZIP on error.
      const backupPath = `${filePath}.replace-${process.pid}-${Date.now()}.bak`;
      let backedUp = false;
      try {
        await fs.promises.rename(filePath, backupPath);
        backedUp = true;
      } catch (backupError) {
        if (backupError && backupError.code !== "ENOENT") throw backupError;
      }
      try {
        await fs.promises.rename(tempPath, filePath);
      } catch (replaceError) {
        if (backedUp) {
          try { await fs.promises.rename(backupPath, filePath); }
          catch (restoreError) {
            replaceError.message = `${replaceError.message} The previous ZIP is preserved at ${backupPath}; restoration failed: ${String(restoreError && restoreError.message || restoreError)}`;
          }
        }
        throw replaceError;
      }
      if (backedUp) { try { await fs.promises.rm(backupPath, { force: true }); } catch { /* replacement is already live; a stale backup is safer than failing export */ } }
    }
  };

  // Exports run one at a time: they share one folder and one system clipboard.
  let bridgeExportQueue = Promise.resolve();
  const saveBridgePackage = async (files, kind) => {
    const result = bridgeExportQueue.then(() => writeBridgePackage(files, kind));
    bridgeExportQueue = result.then(() => undefined, () => undefined);
    return result;
  };
  const writeBridgePackage = async (files, kind) => {
    const packageDir = path.join(app.getPath("userData"), "ai-bridge");
    const filePath = path.join(packageDir, `${kind}.zip`);
    await fs.promises.mkdir(packageDir, { recursive: true });
    // Remove partial files left by an export that was interrupted by a crash.
    try {
      for (const name of await fs.promises.readdir(packageDir)) {
        if (name.startsWith(`${kind}.zip.tmp-`)) await fs.promises.rm(path.join(packageDir, name), { force: true });
      }
    } catch { /* housekeeping only */ }
    const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
    let packageBytes = 0;
    try {
      const info = await writeBridgeZipFile(files, tempPath);
      packageBytes = info.bytes;
      // Only a package that reads back correctly may replace the previous one.
      await verifyBridgeZipFile(tempPath, info.written);
      await placePackageFile(tempPath, filePath);
    } catch (error) {
      try { await fs.promises.unlink(tempPath); } catch {}
      throw new AiError("bad_request", String(error && error.message || "Could not build the AI Bridge package."));
    }

    try {
      const copied = await copyFileReferenceToClipboard(filePath);
      // Never infer success from a resolved Promise alone: the clipboard layer
      // must explicitly confirm that the exact ZIP path was written and read back.
      if (copied !== true) throw new Error("Windows did not verify the ZIP file reference on the clipboard.");
      return ok({ filePath, clipboardCopied: true, clipboardMode: "file", bytes: packageBytes, kind, replaced: true });
    } catch (error) {
      // The ZIP is already complete and atomically installed. Clipboard failure
      // must never discard it: open the shared ai-bridge folder automatically so
      // the user can attach the saved package manually.
      let revealed = false;
      let revealError = "";
      if (shell && typeof shell.openPath === "function") {
        try {
          const openError = await shell.openPath(packageDir);
          if (openError) throw new Error(openError);
          revealed = true;
        } catch (openError) {
          revealError = String(openError && openError.message || openError || "Could not open the AI Bridge folder.");
        }
      }
      // If opening the folder itself fails (or is unavailable), reveal the ZIP
      // with Explorer's select-file action as an independent second attempt.
      if (!revealed && shell && typeof shell.showItemInFolder === "function") {
        try {
          shell.showItemInFolder(filePath);
          revealed = true;
          revealError = "";
        } catch (openError) {
          revealError = String(openError && openError.message || openError || revealError || "Could not reveal the AI Bridge ZIP.");
        }
      }
      if (!revealed && !revealError) revealError = "Windows Explorer could not be opened by this application runtime.";
      return ok({
        filePath,
        clipboardCopied: false,
        revealed,
        clipboardError: String(error && error.message || "clipboard failed"),
        revealError,
        bytes: packageBytes,
        kind,
        replaced: true,
      });
    }
  };

  ipcMain.handle("ai:bridge-save-package", guard_(async (_e, { files, kind }) => {
    if (!["lesson", "quiz", "player-audio"].includes(kind)) throw new AiError("bad_request", "Invalid AI Bridge package type.");
    return saveBridgePackage(files, kind);
  }));

  // Dedicated Player route: the renderer does not supply a package type, so an
  // out-of-date type allow-list can never reject the audio lesson ZIP.
  ipcMain.handle("ai:bridge-save-player-audio-package", guard_(async (_e, { files }) => {
    return saveBridgePackage(files, "player-audio");
  }));
  ipcMain.handle("ai:bridge-read-clipboard", guard_(async () => {
    if (!clipboard || typeof clipboard.readText !== "function") {
      throw new AiError("unknown", "The operating-system clipboard is unavailable.");
    }
    let text;
    try {
      text = clipboard.readText();
      // Another program may hold the clipboard for a moment, which reads as empty.
      for (let attempt = 0; attempt < 4 && text === ""; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 75));
        text = clipboard.readText();
      }
    } catch (readErr) {
      throw new AiError(
        "unknown",
        `Could not read the system clipboard: ${String(readErr && readErr.message || "read failed")}`,
      );
    }
    // Electron's clipboard.readText is synchronous and returns a string.
    // Guard against accidental non-string values and the classic
    // String(promise) artifact so the renderer never stores "[object Promise]".
    if (text != null && typeof text !== "string") {
      if (text && typeof text.then === "function") {
        try {
          text = await text;
        } catch (e) {
          throw new AiError("unknown", "Could not resolve clipboard content.");
        }
      }
      text = text == null ? "" : String(text);
    }
    text = text == null ? "" : String(text);
    if (!text.trim()) {
      throw new AiError("bad_request", "The clipboard is empty. Copy the generated Lesson or Quiz response first.");
    }
    if (text === "[object Promise]" || text === "[object Object]") {
      throw new AiError(
        "bad_request",
        "Clipboard contained an invalid value. Copy the text again from the external AI, then retry.",
      );
    }
    if (Buffer.byteLength(text, "utf8") > 1_500_000) {
      throw new AiError("context_length", "Clipboard content exceeds the 1.5 MB import limit.");
    }
    return ok({ text });
  }));

  ipcMain.handle("ai:save-artifact-pdf", guard_(async (_e, { name, content }) => {
    if (typeof content !== "string" || !content.length) throw new AiError("bad_request", "The generated text file is empty.");
    if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) throw new AiError("context_length", "The generated file exceeds the 1.5 MB PDF export limit.");
    if (typeof BrowserWindow !== "function") throw new AiError("unknown", "PDF export is unavailable in this runtime.");
    const originalName = sanitizeName(name, "margyn-ai-file.txt");
    const baseName = originalName.replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(0, 90) || "margyn-ai-file";
    const escapeHtml = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\"/g, "&quot;").replace(/'/g, "&#39;");
    const lines = content.replace(/\r\n?/g, "\n").split("\n");
    let inCode = false;
    let inList = false;
    const body = [];
    const closeList = () => { if (inList) { body.push("</ul>"); inList = false; } };
    for (const line of lines) {
      const codeFence = line.trim().startsWith("```");
      if (codeFence) {
        closeList();
        if (inCode) { body.push("</code></pre>"); inCode = false; }
        else { body.push('<pre class="code"><code>'); inCode = true; }
        continue;
      }
      if (inCode) { body.push(escapeHtml(line) + "\n"); continue; }
      const heading = /^(#{1,3})\s+(.+)$/.exec(line);
      const bullet = /^\s*[-*]\s+(.+)$/.exec(line);
      if (heading) {
        closeList();
        const level = Math.min(3, heading[1].length);
        body.push(`<h${level}>${escapeHtml(heading[2])}</h${level}>`);
      } else if (bullet) {
        if (!inList) { body.push("<ul>"); inList = true; }
        body.push(`<li>${escapeHtml(bullet[1])}</li>`);
      } else if (!line.trim()) {
        closeList();
        body.push('<div class="spacer"></div>');
      } else {
        closeList();
        body.push(`<p dir="auto">${escapeHtml(line)}</p>`);
      }
    }
    closeList();
    if (inCode) body.push("</code></pre>");
    const html = `<!doctype html><html lang="und"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';"><title>${escapeHtml(baseName)}</title><style>
      @page { size: A4; margin: 18mm 17mm; }
      * { box-sizing: border-box; }
      body { color: #172033; background: #fff; font-family: "Segoe UI", Tahoma, Arial, sans-serif; font-size: 10.5pt; line-height: 1.65; overflow-wrap: anywhere; }
      h1,h2,h3 { color: #18395d; line-height: 1.25; margin: 1.2em 0 .45em; page-break-after: avoid; }
      h1 { font-size: 22pt; } h2 { font-size: 17pt; } h3 { font-size: 13pt; }
      p { margin: .45em 0; white-space: pre-wrap; unicode-bidi: plaintext; }
      ul { margin: .4em 0 .8em; padding-inline-start: 1.6em; }
      li { margin: .2em 0; }
      pre.code { background: #f3f6fa; border: 1px solid #dce4ef; border-radius: 6px; padding: 10px; white-space: pre-wrap; overflow-wrap: anywhere; font: 9pt/1.5 Consolas, monospace; page-break-inside: avoid; }
      .spacer { height: .55em; }
    </style></head><body>${body.join("\n")}</body></html>`;
    let pdfWindow;
    try {
      pdfWindow = new BrowserWindow({ show: false, width: 900, height: 1200, autoHideMenuBar: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
      await pdfWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const pdfBytes = await pdfWindow.webContents.printToPDF({ printBackground: true, pageSize: "A4", margins: { top: 0.7, bottom: 0.7, left: 0.65, right: 0.65 } });
      const filePath = await saveBytesWithDialog(Buffer.from(pdfBytes), `${baseName}.pdf`, "PDF document", ["pdf"]);
      return ok({ filePath });
    } catch (error) {
      throw new AiError("unknown", `Could not export this text file as PDF: ${String(error && error.message || "PDF rendering failed")}`);
    } finally {
      if (pdfWindow && !pdfWindow.isDestroyed()) pdfWindow.destroy();
    }
  }));

  ipcMain.handle(
    "ai:list-models",
    guard_(async (_e, { providerId, refresh }) => {
      needProvider(providerId);
      const models = refresh !== true && engine.listModelsCached
        ? await engine.listModelsCached(providerId)
        : await engine.listModels(providerId);
      return ok({ models });
    }),
  );

  ipcMain.handle(
    "ai:test",
    guard_(async (_e, { providerId }) => {
      needProvider(providerId);
      const t0 = Date.now();
      const models = await engine.listModels(providerId);
      return ok({ latencyMs: Date.now() - t0, modelCount: models.length, models });
    }),
  );

  // Explicit, opt-in end-to-end generation check. Unlike ai:test (catalog GET),
  // this sends one tiny non-streaming prompt through the exact production engine.
  ipcMain.handle(
    "ai:smoke-test",
    guard_(async (_e, { providerId, model }) => {
      needProvider(providerId);
      if (typeof model !== "string" || !MODEL_RX.test(model))
        throw new AiError("unsupported_model", "Choose a valid model first.");
      const startedAt = Date.now();
      const result = await engine.generate({
        providerId,
        model,
        request: {
          system: "You are performing a connection test. Reply with exactly: OK",
          messages: [{ role: "user", text: "Reply with exactly OK." }],
          stream: false,
          // Reasoning models count hidden thinking against this limit, so a
          // tiny cap returns an empty answer from a perfectly working key.
          maxOutputTokens: 2048,
        },
      });
      return ok({
        success: true,
        latencyMs: Date.now() - startedAt,
        model: result.model,
        providerId: result.providerId,
        response: String(result.text || "").slice(0, 160),
        usage: result.usage || {},
        attempts: result.attempts || 1,
      });
    }),
  );

  ipcMain.handle(
    "ai:probe-models",
    guard_(async (_e, { providerId, models }) => {
      needProvider(providerId);
      const list = Array.isArray(models) ? models.filter((m) => typeof m === "string").slice(0, 2000) : [];
      const result = await engine.probeModels(providerId, list);
      return ok(result);
    }),
  );

  ipcMain.handle(
    "ai:model-health",
    guard_(async (_e, { providerId }) => {
      needProvider(providerId);
      return ok({ health: engine.getModelHealthMap(providerId) });
    }),
  );

  ipcMain.handle(
    "ai:generate",
    guard_(async (event, { requestId, providerId, model, request }) => {
      needProvider(providerId);
      if (typeof requestId !== "string" || requestId.length < 4 || requestId.length > 64)
        throw new AiError("bad_request", "Invalid request id.");
      if (typeof model !== "string" || !MODEL_RX.test(model))
        throw new AiError("unsupported_model", "Choose a model first.");
      if (active.has(requestId)) throw new AiError("bad_request", "Duplicate request.");
      if (active.size >= MAX_ACTIVE)
        throw new AiError("busy", "Another AI request is still running. Wait for it to finish or cancel it first.");
      const req = validateRequest(request);
      const ctrl = new AbortController();
      active.set(requestId, ctrl);

      // coalesce tiny deltas so streaming costs few IPC messages
      let buf = "";
      let timer = null;
      const sender = event.sender;
      const flush = () => {
        timer = null;
        if (!buf) return;
        const d = buf;
        buf = "";
        if (!sender.isDestroyed()) sender.send("ai:chunk", { requestId, delta: d });
      };
      const onChunk = (d) => {
        buf += d;
        if (!timer) timer = setTimeout(flush, FLUSH_MS);
      };
      try {
        const result = await engine.generate({
          providerId,
          model,
          request: req,
          onChunk,
          signal: ctrl.signal,
        });
        if (timer) clearTimeout(timer);
        flush();
        return ok(result);
      } finally {
        if (timer) clearTimeout(timer);
        active.delete(requestId);
      }
    }),
  );

  ipcMain.on("ai:cancel", (event, requestId) => {
    if (!trusted(event) || typeof requestId !== "string") return;
    const c = active.get(requestId) || searches.get(requestId);
    if (c) c.abort();
    // Free the slot now so the next message is never refused as "busy".
    active.delete(requestId);
  });

  ipcMain.handle(
    "ai:diagnose",
    guard_(async (_e, { providerId }) => {
      needProvider(providerId);
      const r = await engine.diagnose(providerId);
      return ok({ ok: r.ok, code: r.code, steps: r.steps });
    }),
  );


  /* ---------------- billing policy (FREE_ONLY by default) ---------------- */
  ipcMain.handle("ai:policy", guard_(async () => ok(guard.snapshot())));
  ipcMain.handle(
    "ai:policy-mode",
    guard_(async (_e, { mode, confirmPaid }) => { guard.setMode(mode, confirmPaid); return ok(guard.snapshot()); }),
  );
  ipcMain.handle(
    "ai:policy-attest",
    guard_(async (_e, { providerId, model, on }) => {
      needProvider(providerId);
      if (typeof model !== "string" || !MODEL_RX.test(model)) throw new AiError("unsupported_model", "Invalid model.");
      guard.setAttested(providerId, model, on === true);
      return ok(guard.snapshot());
    }),
  );
  ipcMain.handle("ai:policy-daily", guard_(async (_e, { pages }) => { guard.setDailyTarget(pages); return ok(guard.snapshot()); }));
  ipcMain.handle(
    "ai:catalog",
    guard_(async (_e, { providerId }) => {
      needProvider(providerId);
      const rows = await engine.catalog(providerId);
      const out = rows.map((r) => {
        const a = engine.modelAccess ? engine.modelAccess(providerId, r.id) : guard.accessOf(providerId, r.id);
        return { ...r, access: a.access, basis: a.basis };
      });
      return ok({ models: out });
    }),
  );
  ipcMain.handle(
    "ai:access",
    guard_(async (_e, { providerId, model }) => {
      needProvider(providerId);
      const a = engine.modelAccess ? engine.modelAccess(providerId, String(model || "")) : guard.accessOf(providerId, String(model || ""));
      return ok({ ...a, attested: false });
    }),
  );

  /* ---------------- official links only ---------------- */
  const allowedLinks = new Set();
  for (const p of Object.values(guard.registry.providers)) for (const u of Object.values(p.links || {})) allowedLinks.add(u);
  for (const p of Object.values(PROVIDERS)) if (p.keyUrl) allowedLinks.add(p.keyUrl);
  ipcMain.handle(
    "ai:open-external",
    guard_(async (_e, { url }) => {
      if (typeof url !== "string" || !allowedLinks.has(url)) throw new AiError("forbidden", "That link is not on MARGYN's list of official provider pages.");
      if (!shell || !shell.openExternal) throw new AiError("unknown", "Cannot open links here.");
      await shell.openExternal(url);
      return ok(true);
    }),
  );

  /* ---------------- independent AI database (bytes on disk only) ---------------- */
  ipcMain.handle("aidb:load", guard_(async () => { const r = aidb.load(); return ok({ bytes: r.bytes, recovered: r.recovered, quarantined: r.quarantined || null }); }));
  ipcMain.handle("aidb:save", guard_(async (_e, { bytes }) => { if (!bytes) throw new AiError("bad_request", "No data."); return ok({ size: aidb.save(bytes) }); }));
  ipcMain.handle("aidb:info", guard_(async () => ok(aidb.info())));
  ipcMain.handle("aidb:backup", guard_(async () => ok({ path: aidb.backupNow() })));
  ipcMain.handle("aidb:quarantine", guard_(async () => ok({ path: aidb.quarantine?.() || null })));
  ipcMain.handle("aidb:scrub-backups", guard_(async () => {
    if (!aidb || typeof aidb.scrubBackups !== "function") throw new AiError("unknown", "AI database backup cleanup is unavailable.");
    return ok(aidb.scrubBackups());
  }));
  ipcMain.handle("aidb:latest-backup", guard_(async () => { const b = aidb.latestBackup(); return ok(b ? { name: b.name, bytes: b.bytes } : null); }));
  ipcMain.handle("aidb:remove", guard_(async () => { aidb.remove(); return ok(true); }));

  ipcMain.handle(
    "ai:usage",
    guard_(async () => ok(engine.stats())),
  );

  const abortAll = () => {
    for (const c of active.values()) c.abort();
    active.clear();
  };
  app.on("before-quit", () => {
    abortAll();
    fileClipboard.dispose();
    keystore.clearMemory();
  });
  return { abortAll, keystore, engine, guard, aidb };
}

module.exports = { registerAiIpc, validateRequest };
