"use strict";
/**
 * Full application backup / restore.
 *
 * The backup is ONE valid JSON document written one entry per line, so files of
 * any size are streamed in 4 MB chunks instead of being held in memory:
 *   {"format":"margyn-backup",...,"entries":[
 *   {...},
 *   {"kind":"end","count":N}
 *   ]}
 * With a passphrase every entry line is AES-256-GCM encrypted (scrypt key).
 *
 * Restore is two-phase: stage() validates and unpacks everything without
 * touching live data; applyPendingRestore() swaps it in at the next launch,
 * before any database or browser session is open. Replaced data is moved to
 * <userData>/pre-restore-<time>/ and is never deleted automatically.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const readline = require("readline");

const FORMAT = "margyn-backup";
const VERSION = 1;
const CHUNK = 4 * 1024 * 1024;
const STAGE = ".margyn-restore-stage";
const MARKER = "ready.json";
const COOKIE_DIR = "external-ai-session-cookies";

const ROOT_FILES = [
  "margyn.db", "margyn.db.bak", "margyn_ai.db", "margyn_ai.db.bak", "active_document.pdf",
  "last_dir.txt", "ai-policy.json", "ai-model-health.json", "perf-events.csv", "external-ai-accounts.json",
  "external-ai-accounts.json.bak", "external-ai-profiles.json",
];
// Re-created from the decrypted "secret" entries, then re-encrypted for this computer.
const SECRET_FILES = ["margyn.key", "ai-key-vault.json", "ai-credentials.json"];
const ROOT_DIRS = ["library", "ai-backups", "project-audio", "ai-bridge", COOKIE_DIR];
const PARTITION_RE = /^margyn-external-ai-[a-f0-9]{32}$/;
// Include every regular file below each account partition. Chromium adds and moves
// storage backends between releases (Network/Cookies, QuotaManager, Shared Storage,
// OPFS, Cache Storage, etc.), so a directory allowlist is not a safe persistence boundary.
// Only live process lock files and filesystem links are excluded; exclusions are recorded
// in the backup metadata so they are never silently hidden from the user.
const PROFILE_LOCK_FILES = new Set(["LOCK", "LOCKFILE", "SingletonLock", "SingletonCookie", "SingletonSocket"]);
// Chromium keeps Network/Cookies open for the lifetime of its Session, even
// after every WebContentsView is closed. Snapshot this store through
// session.cookies.get() instead of reopening its locked SQLite files.
const COOKIE_DATABASE_RE = /^Partitions\/margyn-external-ai-([a-f0-9]{32})\/Network\/Cookies(?:-(?:journal|wal|shm))?$/i;
const HEADER_AUTH = "AES-256-GCM/AAD-v1";

const safeSegment = (s) => !!s && s !== "." && s !== ".." && !/[\\:\0]/.test(s);
function isAllowedEntryPath(rel) {
  if (typeof rel !== "string") return false;
  const parts = rel.split("/");
  if (!parts.every(safeSegment)) return false;
  if (parts.length === 1) return ROOT_FILES.includes(rel);
  if (parts[0] === "library" || parts[0] === "ai-backups" || parts[0] === "project-audio" || parts[0] === "ai-bridge") return true;
  if (parts[0] === COOKIE_DIR) return parts.length === 2 && /^[a-f0-9]{32}\.(?:session|restore)$/.test(parts[1]);
  return parts[0] === "Partitions" && PARTITION_RE.test(parts[1]) && parts.length > 2;
}

/* ------------------------------- secrets ------------------------------- */

/** Visit every safeStorage ciphertext field of a credential document. */
function mapSecrets(name, doc, fn) {
  if (name === "ai-credentials.json") {
    for (const rec of Object.values(doc.providers || {})) if (rec && typeof rec.key === "string") rec.key = fn(rec.key);
  } else {
    for (const group of [doc.keys, doc.toolSecrets, doc.personalMagazine]) {
      for (const rec of Object.values(group || {})) if (rec && typeof rec.secret === "string") rec.secret = fn(rec.secret);
    }
  }
  return doc;
}

const canEncrypt = (safeStorage) => {
  try {
    if (!safeStorage || !safeStorage.isEncryptionAvailable()) return false;
    return !(typeof safeStorage.getSelectedStorageBackend === "function" && safeStorage.getSelectedStorageBackend() === "basic_text");
  } catch { return false; }
};

/* -------------------------------- export ------------------------------- */

const MIN_PASSPHRASE = 8;
/** Encrypted exports require a passphrase; plaintext exports require explicit opt-in. */
function assertBackupPassphrase(passphrase) {
  if (typeof passphrase !== "string" || passphrase.length < MIN_PASSPHRASE) {
    throw new Error(`Use a passphrase of at least ${MIN_PASSPHRASE} characters.`);
  }
}

const deriveKey = (passphrase, salt) => crypto.scryptSync(passphrase, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

function headerAad(header) {
  const authenticatedHeader = { ...header };
  delete authenticatedHeader.entries;
  return Buffer.from(JSON.stringify(authenticatedHeader), "utf8");
}
function entryAad(header, index) {
  return Buffer.concat([headerAad(header), Buffer.from(`\n${index}`, "utf8")]);
}
function seal(key, index, value, header) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(header ? entryAad(header, index) : Buffer.from(String(index)));
  const body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return { c: Buffer.concat([iv, c.getAuthTag(), body]).toString("base64") };
}
function unseal(key, index, line, header) {
  if (!line || typeof line.c !== "string") throw new Error("Invalid encrypted backup entry.");
  const raw = Buffer.from(line.c, "base64");
  if (raw.length < 28) throw new Error("Invalid encrypted backup entry.");
  const d = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  d.setAAD(header ? entryAad(header, index) : Buffer.from(String(index)));
  d.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8"));
}

function listFiles(userDataDir, sessionDataDir) {
  const files = [];
  const omitted = [];
  const coveredByApi = [];
  const add = (rel, abs) => {
    let stat;
    try { stat = fs.lstatSync(abs); } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    const cookieDatabase = COOKIE_DATABASE_RE.exec(rel);
    if (cookieDatabase && stat.isFile()) {
      coveredByApi.push(rel);
      return;
    }
    if (stat.isSymbolicLink()) {
      omitted.push({ path: rel, reason: "symbolic-link-not-followed" });
      return;
    }
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(abs)) {
        const childRel = `${rel}/${name}`;
        if (rel.startsWith("Partitions/") && PROFILE_LOCK_FILES.has(name)) {
          omitted.push({ path: childRel, reason: "live-chromium-process-lock" });
          continue;
        }
        add(childRel, path.join(abs, name));
      }
    } else if (stat.isFile() && isAllowedEntryPath(rel)) {
      files.push({ rel, abs });
    } else {
      omitted.push({ path: rel, reason: "unsupported-filesystem-entry" });
    }
  };

  for (const name of [...ROOT_FILES, ...ROOT_DIRS]) add(name, path.join(userDataDir, name));
  const partitions = path.join(sessionDataDir, "Partitions");
  if (fs.existsSync(partitions)) {
    for (const name of fs.readdirSync(partitions)) {
      if (PARTITION_RE.test(name)) add(`Partitions/${name}`, path.join(partitions, name));
    }
  }
  files.sort((a, b) => a.rel.localeCompare(b.rel));
  omitted.sort((a, b) => a.path.localeCompare(b.path));
  coveredByApi.sort((a, b) => a.localeCompare(b));
  return { files, omitted, coveredByApi };
}

async function hashFile(filePath) {
  const handle = await fs.promises.open(filePath, "r");
  const hash = crypto.createHash("sha256");
  const buffer = Buffer.alloc(CHUNK);
  let size = 0;
  try {
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, CHUNK, null);
      if (!bytesRead) break;
      hash.update(buffer.subarray(0, bytesRead));
      size += bytesRead;
    }
  } finally {
    await handle.close();
  }
  return { digest: hash.digest("hex"), size };
}

function sameCatalog(before, after) {
  const beforePaths = before.files.map((file) => file.rel);
  const afterPaths = after.files.map((file) => file.rel);
  if (beforePaths.length !== afterPaths.length || beforePaths.some((file, index) => file !== afterPaths[index])) return false;
  const beforeOmitted = before.omitted.map((item) => `${item.path}|${item.reason}`);
  const afterOmitted = after.omitted.map((item) => `${item.path}|${item.reason}`);
  if (beforeOmitted.length !== afterOmitted.length || beforeOmitted.some((item, index) => item !== afterOmitted[index])) return false;
  return before.coveredByApi.length === after.coveredByApi.length && before.coveredByApi.every((item, index) => item === after.coveredByApi[index]);
}

/** Retries when a website profile changes underneath the copy. */
async function exportBackup(options) {
  for (let attempt = 1; ; attempt++) {
    try { return await writeBackup(options); }
    catch (error) {
      if (error.code !== "PROFILE_CHANGED" && error.code !== "ENOENT") throw error;
      if (attempt >= 3) throw new Error("Website data kept changing, so no backup was written. Restart MARGYN and export before opening External AI.");
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }
}

async function writeBackup({ filePath, passphrase, unencrypted = false, userDataDir, sessionDataDir = userDataDir, safeStorage, localStorage = {}, cookies = [], getProjectKey, appVersion = "" }) {
  // Encrypted export remains the secure default. Plaintext export is an
  // explicit user choice in the UI and is never selected implicitly.
  const encrypted = unencrypted !== true;
  if (encrypted) assertBackupPassphrase(passphrase);
  const salt = encrypted ? crypto.randomBytes(16) : null;
  const key = encrypted ? deriveKey(passphrase, salt) : null;
  const warnings = [];
  const header = {
    format: FORMAT,
    version: VERSION,
    appVersion,
    createdAt: new Date().toISOString(),
    encrypted,
    ...(encrypted ? { salt: salt.toString("base64"), manifest: { schema: 1, authentication: HEADER_AUTH, profileCoverage: "recursive-partition-snapshot", integrity: "sha256-post-copy" } } : {}),
  };
  const listed = listFiles(userDataDir, sessionDataDir);
  const cookieSnapshotAccounts = new Set(cookies.map((item) => String(item?.accountId || "").toLowerCase()));
  for (const rel of listed.coveredByApi) {
    const match = COOKIE_DATABASE_RE.exec(rel);
    if (match && !cookieSnapshotAccounts.has(match[1].toLowerCase())) {
      throw new Error(`Cannot safely back up ${rel}: its cookie database is locked and no matching Electron cookie snapshot was supplied.`);
    }
  }
  const temp = `${filePath}.partial-${crypto.randomBytes(4).toString("hex")}`;
  const out = await fs.promises.open(temp, "wx", 0o600);
  let count = 0;
  let fileCount = 0;
  const copiedDigests = new Map();
  const write = async (entry, last = false) => {
    const encoded = key ? seal(key, count, entry, header) : entry;
    await out.write(`${JSON.stringify(encoded)}${last ? "" : ","}\n`);
    count++;
  };
  try {
    await out.write(`${JSON.stringify(header).slice(0, -1)},"entries":[\n`);
    await write({
      kind: "metadata",
      schema: 1,
      source: { userDataDir, sep: path.sep },
      profile: {
        coverage: "all regular files under account partitions",
        fileCount: listed.files.filter((file) => file.rel.startsWith("Partitions/")).length,
        omitted: listed.omitted,
        coveredByApi: listed.coveredByApi,
        cookieCoverage: "Chromium Network/Cookies databases captured through Electron session.cookies.get() because Chromium keeps them open.",
        verification: "SHA-256 of copied bytes compared with source after copy",
      },
    });
    if (listed.omitted.length) warnings.push(`${listed.omitted.length} filesystem entries were not copied (process locks, symbolic links, or unsupported entries); details are protected inside the backup manifest.`);

    for (const { rel, abs } of listed.files) {
      // A file that cannot be read aborts the export: a silently partial backup is worse than none.
      const handle = await fs.promises.open(abs, "r");
      const fileHash = crypto.createHash("sha256");
      let fileSize = 0;
      try {
        const buffer = Buffer.alloc(CHUNK);
        let part = 0;
        for (;;) {
          const { bytesRead } = await handle.read(buffer, 0, CHUNK, null);
          if (!bytesRead && part > 0) break;
          const chunk = buffer.subarray(0, bytesRead);
          fileHash.update(chunk);
          fileSize += bytesRead;
          await write({ kind: "file", path: rel, part: part++, data: chunk.toString("base64") });
          if (bytesRead < CHUNK) break;
        }
      } finally { await handle.close(); }
      copiedDigests.set(rel, { digest: fileHash.digest("hex"), size: fileSize });
      fileCount++;
    }
    if (fs.existsSync(path.join(userDataDir, "margyn.key"))) {
      await write({ kind: "secret", name: "margyn.key", value: getProjectKey() });
    }
    for (const name of ["ai-key-vault.json", "ai-credentials.json"]) {
      const file = path.join(userDataDir, name);
      if (!fs.existsSync(file)) continue;
      const doc = JSON.parse(fs.readFileSync(file, "utf8"));
      let unreadable = 0;
      mapSecrets(name, doc, (cipher) => {
        try { return `plain:${safeStorage.decryptString(Buffer.from(cipher, "base64"))}`; }
        catch { unreadable++; return `cipher:${cipher}`; }
      });
      if (unreadable) warnings.push(`${unreadable} saved key(s) in ${name} could not be unlocked; they will only work on this computer.`);
      await write({ kind: "secret", name, value: doc });
    }
    for (const account of cookies) await write({ kind: "cookies", account: account.accountId, cookies: account.cookies });
    await write({ kind: "localStorage", data: localStorage });

    // Path/size/mtime alone can miss same-size writes and coarse timestamp
    // resolution. Re-scan the full catalog and compare SHA-256 content hashes.
    const finalCatalog = listFiles(userDataDir, sessionDataDir);
    if (!sameCatalog(listed, finalCatalog)) {
      throw Object.assign(new Error("The browser profile file set changed during backup."), { code: "PROFILE_CHANGED" });
    }
    for (const file of finalCatalog.files) {
      const actual = await hashFile(file.abs);
      const copied = copiedDigests.get(file.rel);
      if (!copied || actual.digest !== copied.digest || actual.size !== copied.size) {
        throw Object.assign(new Error(`The browser profile changed while copying ${file.rel}.`), { code: "PROFILE_CHANGED" });
      }
    }

    await write({ kind: "end", count }, true);
    await out.write("]}\n");
    await out.sync();
    await out.close();
    fs.renameSync(temp, filePath);
  } catch (error) {
    await out.close().catch(() => {});
    fs.rmSync(temp, { force: true });
    throw error;
  }
  return { filePath, files: fileCount, accounts: cookies.length, encrypted, warnings };
}

/* -------------------------------- import ------------------------------- */

async function* readEntries(filePath, passphrase) {
  const input = fs.createReadStream(filePath, { encoding: "utf8" });
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  let header = null;
  let key = null;
  let index = 0;
  let ended = false;
  try {
    for await (const line of lines) {
      if (!header) {
        try { header = JSON.parse(`${line}]}`); } catch { throw new Error("This is not a MARGYN backup file."); }
        if (header.format !== FORMAT) throw new Error("This is not a MARGYN backup file.");
        if (header.version !== VERSION) throw new Error("This backup was made by a newer MARGYN. Update the app first.");
        const authenticated = header.manifest?.authentication === HEADER_AUTH;
        if (header.manifest && !authenticated) throw new Error("This backup uses an unsupported security manifest.");
        if (authenticated && header.encrypted !== true) throw new Error("This backup is missing mandatory encryption.");
        if (header.encrypted) {
          if (!passphrase) throw new Error("This backup is encrypted. Enter its passphrase.");
          if (typeof header.salt !== "string" || Buffer.from(header.salt, "base64").length !== 16) throw new Error("The backup security header is damaged.");
          key = deriveKey(passphrase, Buffer.from(header.salt, "base64"));
        }
        if (authenticated && !key) throw new Error("This backup is not encrypted.");
        yield { header };
        continue;
      }
      if (line === "]}") continue;
      if (ended) throw new Error("The backup file is damaged.");
      let entry;
      try {
        entry = JSON.parse(line.endsWith(",") ? line.slice(0, -1) : line);
        if (key) entry = unseal(key, index, entry, header.manifest?.authentication === HEADER_AUTH ? header : null);
      } catch {
        throw new Error(key ? "Wrong passphrase, or the backup file is damaged." : "The backup file is damaged.");
      }
      if (entry.kind === "end") {
        if (entry.count !== index) throw new Error("The backup file is incomplete.");
        ended = true;
      } else yield { entry };
      index++;
    }
    if (!ended) throw new Error("The backup file is incomplete.");
  } finally {
    lines.close();
    input.destroy();
  }
}

/** Library paths are stored as absolute paths; point them at this computer's folder. */
function pathRewriter(source, userDataDir) {
  if (!source?.userDataDir || (source.userDataDir === userDataDir && source.sep === path.sep)) return null;
  const esc = (s) => JSON.stringify(s).slice(1, -1);
  const from = `${source.userDataDir}${source.sep}library${source.sep}`;
  const to = `${userDataDir}${path.sep}library${path.sep}`;
  return (value) => value.split(from).join(to).split(esc(from)).join(esc(to));
}

async function rewriteDatabase(file, rewrite) {
  const SQL = await require("sql.js")();
  const db = new SQL.Database(fs.readFileSync(file));
  try {
    const tables = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")[0]?.values || [];
    db.run("BEGIN");
    for (const [table] of tables) {
      const columns = db.exec(`PRAGMA table_info("${table}")`)[0].values.map((r) => r[1]);
      for (const column of columns) {
        const rows = db.exec(`SELECT rowid, "${column}" FROM "${table}" WHERE typeof("${column}")='text'`)[0]?.values || [];
        for (const [rowid, value] of rows) {
          const next = rewrite(value);
          if (next !== value) db.run(`UPDATE "${table}" SET "${column}"=? WHERE rowid=?`, [next, rowid]);
        }
      }
    }
    db.run("COMMIT");
    fs.writeFileSync(file, Buffer.from(db.export()), { mode: 0o600 });
  } finally { db.close(); }
}

async function stageRestore({ filePath, passphrase, userDataDir, safeStorage }) {
  const stage = path.join(userDataDir, STAGE);
  fs.rmSync(stage, { recursive: true, force: true });
  const files = path.join(stage, "files");
  fs.mkdirSync(files, { recursive: true });
  const secure = canEncrypt(safeStorage);
  const encrypt = (text) => safeStorage.encryptString(text).toString("base64");
  const nextPart = new Map();
  let localStorage = {};
  let header = null;
  let sourceMetadata = null;
  let metadataSeen = false;
  let accounts = 0;
  try {
    for await (const item of readEntries(filePath, passphrase)) {
      if (item.header) { header = item.header; continue; }
      const entry = item.entry;
      if (entry.kind === "metadata") {
        if (metadataSeen || entry.schema !== 1 || !entry.source || typeof entry.source.userDataDir !== "string" || !["/", "\\"].includes(entry.source.sep)) {
          throw new Error("The backup metadata is damaged.");
        }
        metadataSeen = true;
        sourceMetadata = entry.source;
      } else if (entry.kind === "file") {
        if (!isAllowedEntryPath(entry.path)) throw new Error(`The backup contains an unexpected file: ${entry.path}`);
        if (entry.part !== (nextPart.get(entry.path) || 0)) throw new Error("The backup file is damaged.");
        nextPart.set(entry.path, entry.part + 1);
        const target = path.join(files, ...entry.path.split("/"));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, Buffer.from(entry.data, "base64"), { flag: entry.part ? "a" : "w", mode: 0o600 });
      } else if (entry.kind === "secret") {
        if (!SECRET_FILES.includes(entry.name)) throw new Error("The backup contains an unexpected secret.");
        let bytes;
        if (entry.name === "margyn.key") {
          if (!/^[a-f0-9]{64}$/i.test(entry.value)) throw new Error("The backup's project key is invalid.");
          bytes = secure ? safeStorage.encryptString(entry.value) : Buffer.from(entry.value);
        } else {
          const doc = mapSecrets(entry.name, entry.value, (v) => {
            if (v.startsWith("cipher:")) return v.slice(7);
            if (!secure) throw new Error("Secure key storage is unavailable on this computer, so saved API keys cannot be restored. Nothing was changed.");
            return encrypt(v.slice(6));
          });
          bytes = Buffer.from(JSON.stringify(doc));
        }
        fs.writeFileSync(path.join(files, entry.name), bytes, { mode: 0o600 });
      } else if (entry.kind === "cookies") {
        if (!/^[a-f0-9]{32}$/.test(entry.account) || !Array.isArray(entry.cookies)) throw new Error("The backup file is damaged.");
        if (!entry.cookies.length) continue;
        if (!secure) throw new Error("Secure storage is unavailable on this computer, so saved sign-ins cannot be restored. Nothing was changed.");
        fs.mkdirSync(path.join(files, COOKIE_DIR), { recursive: true });
        fs.writeFileSync(path.join(files, COOKIE_DIR, `${entry.account}.restore`), safeStorage.encryptString(JSON.stringify(entry.cookies)), { mode: 0o600 });
        accounts++;
      } else if (entry.kind === "localStorage") {
        localStorage = entry.data || {};
      } else throw new Error("The backup contains an unknown entry. Update MARGYN and retry.");
    }
    if (header.manifest?.authentication === HEADER_AUTH && !metadataSeen) throw new Error("The backup is missing its authenticated metadata.");
    const rewrite = pathRewriter(sourceMetadata || header.source, userDataDir);
    for (const name of ["margyn.db", "margyn.db.bak", "margyn_ai.db", "margyn_ai.db.bak"]) {
      const file = path.join(files, name);
      if (!fs.existsSync(file)) continue;
      if (!fs.readFileSync(file).subarray(0, 16).equals(Buffer.from("SQLite format 3\0"))) throw new Error(`The backup's ${name} is not a database.`);
      if (rewrite) await rewriteDatabase(file, rewrite);
    }
    if (rewrite) localStorage = Object.fromEntries(Object.entries(localStorage).map(([k, v]) => [rewrite(k), rewrite(String(v))]));
    fs.writeFileSync(path.join(stage, MARKER), JSON.stringify({ previous: `pre-restore-${Date.now()}` }));
  } catch (error) {
    fs.rmSync(stage, { recursive: true, force: true });
    throw error;
  }
  return { localStorage, files: nextPart.size, accounts, createdAt: header.createdAt };
}

function cancelPendingRestore(userDataDir) {
  fs.rmSync(path.join(userDataDir, STAGE), { recursive: true, force: true });
}

/* -------------------------------- apply -------------------------------- */

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function move(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(from, to); return; }
    catch (error) {
      // The previous process (or antivirus) may hold a lock for a moment.
      if (attempt >= 20 || !["EPERM", "EBUSY", "EACCES"].includes(error.code)) throw error;
      sleep(150);
    }
  }
}

function itemsUnder(root, partitionsRoot) {
  const items = [...ROOT_FILES, ...SECRET_FILES, ...ROOT_DIRS].filter((n) => fs.existsSync(path.join(root, n)));
  if (fs.existsSync(partitionsRoot)) {
    for (const name of fs.readdirSync(partitionsRoot)) if (PARTITION_RE.test(name)) items.push(`Partitions/${name}`);
  }
  return items;
}

/** Synchronous; call at launch before anything opens. Safe to re-run after a crash. */
function applyPendingRestore({ userDataDir, sessionDataDir = userDataDir }) {
  const stage = path.join(userDataDir, STAGE);
  const marker = path.join(stage, MARKER);
  if (!fs.existsSync(marker)) {
    fs.rmSync(stage, { recursive: true, force: true }); // unfinished staging: live data is untouched
    return null;
  }
  const files = path.join(stage, "files");
  const plan = JSON.parse(fs.readFileSync(marker, "utf8"));
  const live = (item) => path.join(item.startsWith("Partitions/") ? sessionDataDir : userDataDir, ...item.split("/"));
  const previous = path.join(userDataDir, plan.previous);
  // Record the plan before the first move so an interrupted run resumes correctly.
  if (!plan.existing) {
    plan.existing = itemsUnder(userDataDir, path.join(sessionDataDir, "Partitions"));
    plan.staged = itemsUnder(files, path.join(files, "Partitions"));
    fs.writeFileSync(marker, JSON.stringify(plan));
  }
  try {
    for (const item of plan.existing) {
      const saved = path.join(previous, ...item.split("/"));
      if (!fs.existsSync(saved) && fs.existsSync(live(item))) move(live(item), saved);
    }
    for (const item of plan.staged) {
      const source = path.join(files, ...item.split("/"));
      if (fs.existsSync(source)) move(source, live(item));
    }
  } catch (error) {
    // Put the original data back and park the stage so it cannot fire later.
    for (const item of plan.staged) {
      if (!fs.existsSync(path.join(files, ...item.split("/"))) && fs.existsSync(live(item))) move(live(item), path.join(files, ...item.split("/")));
    }
    for (const item of plan.existing) {
      const saved = path.join(previous, ...item.split("/"));
      if (fs.existsSync(saved) && !fs.existsSync(live(item))) move(saved, live(item));
    }
    fs.renameSync(marker, path.join(stage, "failed.json"));
    throw error;
  }
  fs.rmSync(stage, { recursive: true, force: true });
  return { previous };
}

module.exports = { assertBackupPassphrase, exportBackup, stageRestore, applyPendingRestore, cancelPendingRestore, isAllowedEntryPath, COOKIE_DIR };
