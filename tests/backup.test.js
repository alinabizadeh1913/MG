"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { isAllowedEntryPath, exportBackup, stageRestore, applyPendingRestore } = require("../electron/backup");
const { createKeystore } = require("../electron/ai/keystore");
const { createCoreDbStore, SQLITE_HEADER } = require("../electron/coreDbStore");

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "margyn-backup-"));

test("backup entry paths cannot escape or overwrite unrelated files", () => {
  for (const bad of ["../x", "library/../../x", "/etc/passwd", "library\\x", "Local State", "Partitions/other/x", "library/a:stream"]) assert.equal(isAllowedEntryPath(bad), false, bad);
  assert.equal(isAllowedEntryPath("library/abc-book.pdf"), true);
  assert.equal(isAllowedEntryPath("project-audio/ab12/project-voice/page-0001.mp3"), true);
  assert.equal(isAllowedEntryPath("project-audio/../margyn.db"), false);
});

test("encrypted backup round-trips and a second apply is a no-op", async () => {
  const from = temp(); const to = temp(); const file = path.join(from, "b.json");
  fs.writeFileSync(path.join(from, "last_dir.txt"), "/somewhere");
  const cookieAccount = "d".repeat(32);
  fs.mkdirSync(path.join(from, "external-ai-session-cookies"), { recursive: true });
  fs.writeFileSync(path.join(from, "external-ai-session-cookies", `${cookieAccount}.session`), "encrypted-session-cookie-vault");
  fs.mkdirSync(path.join(from, "project-audio", "project-hash"), { recursive: true });
  fs.writeFileSync(path.join(from, "project-audio", "project-hash", "page-0002.mp3"), Buffer.from("ID3\x04\x00\x00\x00\x00\x00\x00voice"));
  fs.writeFileSync(path.join(to, "last_dir.txt"), "/old");
  await exportBackup({ filePath: file, passphrase: "a secure passphrase", userDataDir: from, localStorage: { a: "1" } });
  const raw = fs.readFileSync(file, "utf8");
  const header = JSON.parse(`${raw.split("\n", 1)[0]}]}`);
  assert.equal(header.format, "margyn-backup");
  assert.equal(header.encrypted, true);
  assert.equal(header.manifest.authentication, "AES-256-GCM/AAD-v1");
  assert.equal(raw.split("\n", 1)[0].includes(from), false, "absolute source path is not exposed in the header");
  assert.deepEqual((await stageRestore({ filePath: file, passphrase: "a secure passphrase", userDataDir: to })).localStorage, { a: "1" });
  assert.equal(fs.readFileSync(path.join(to, "last_dir.txt"), "utf8"), "/old");
  const { previous } = applyPendingRestore({ userDataDir: to });
  assert.equal(fs.readFileSync(path.join(to, "last_dir.txt"), "utf8"), "/somewhere");
  assert.equal(fs.readFileSync(path.join(previous, "last_dir.txt"), "utf8"), "/old");
  assert.equal(fs.readFileSync(path.join(to, "project-audio", "project-hash", "page-0002.mp3"), "utf8").startsWith("ID3"), true);
  assert.equal(fs.readFileSync(path.join(to, "external-ai-session-cookies", `${cookieAccount}.session`), "utf8"), "encrypted-session-cookie-vault");
  assert.equal(applyPendingRestore({ userDataDir: to }), null);
});

test("unencrypted backups require explicit opt-in and round-trip without a passphrase", async () => {
  const root = temp(); const target = temp();
  const file = path.join(root, "password-free.json");
  fs.writeFileSync(path.join(root, "last_dir.txt"), "plain-backup-data");
  await assert.rejects(exportBackup({ filePath: file, userDataDir: root }), /passphrase/);
  assert.equal(fs.existsSync(file), false);
  const result = await exportBackup({ filePath: file, unencrypted: true, userDataDir: root, localStorage: { mode: "plain" } });
  assert.equal(result.encrypted, false);
  const raw = fs.readFileSync(file, "utf8");
  const header = JSON.parse(`${raw.split("\n", 1)[0]}]}`);
  assert.equal(header.encrypted, false);
  assert.ok(raw.includes(Buffer.from("plain-backup-data").toString("base64")), "password-free backup content is readable by design");
  const staged = await stageRestore({ filePath: file, userDataDir: target });
  assert.deepEqual(staged.localStorage, { mode: "plain" });
  applyPendingRestore({ userDataDir: target });
  assert.equal(fs.readFileSync(path.join(target, "last_dir.txt"), "utf8"), "plain-backup-data");
});

test("the authenticated header cannot be modified without invalidating the backup", async () => {
  const root = temp(); const file = path.join(root, "authenticated.json");
  fs.writeFileSync(path.join(root, "last_dir.txt"), "safe");
  await exportBackup({ filePath: file, passphrase: "header authentication", userDataDir: root });
  const lines = fs.readFileSync(file, "utf8").split("\n");
  lines[0] = lines[0].replace('"appVersion":""', '"appVersion":"tampered"');
  fs.writeFileSync(file, lines.join("\n"));
  await assert.rejects(stageRestore({ filePath: file, passphrase: "header authentication", userDataDir: temp() }), /damaged|passphrase/i);
});

test("SHA-256 detects same-size profile writes even when timestamps are restored", async () => {
  const from = temp(); const to = temp(); const file = path.join(from, "snapshot.json");
  const profileFile = path.join(from, "Partitions", `margyn-external-ai-${"b".repeat(32)}`, "FutureChromiumStorage", "snapshot.bin");
  fs.mkdirSync(path.dirname(profileFile), { recursive: true });
  fs.writeFileSync(profileFile, "first-state");
  const originalStat = fs.statSync(profileFile);
  const originalOpen = fs.promises.open;
  let changed = false;
  fs.promises.open = async (target, ...args) => {
    const handle = await originalOpen(target, ...args);
    if (!changed && path.resolve(String(target)) === path.resolve(profileFile)) {
      return {
        read: async (...readArgs) => {
          const result = await handle.read(...readArgs);
          if (!changed && result.bytesRead > 0) {
            changed = true;
            fs.writeFileSync(profileFile, "final-state");
            fs.utimesSync(profileFile, originalStat.atime, originalStat.mtime);
          }
          return result;
        },
        close: () => handle.close(),
      };
    }
    return handle;
  };
  try {
    await exportBackup({ filePath: file, passphrase: "snapshot integrity passphrase", userDataDir: from, sessionDataDir: from });
  } finally {
    fs.promises.open = originalOpen;
  }
  assert.equal(changed, true, "test changed profile bytes during the first copy attempt");
  await stageRestore({ filePath: file, passphrase: "snapshot integrity passphrase", userDataDir: to });
  const restored = path.join(to, ".margyn-restore-stage", "files", "Partitions", `margyn-external-ai-${"b".repeat(32)}`, "FutureChromiumStorage", "snapshot.bin");
  assert.equal(fs.readFileSync(restored, "utf8"), "final-state");
});

test("legacy unencrypted backups remain importable for backward compatibility", async () => {
  const root = temp(); const target = temp(); const file = path.join(root, "legacy.json");
  const header = { format: "margyn-backup", version: 1, encrypted: false, source: { userDataDir: root, sep: path.sep } };
  const entry = { kind: "file", path: "last_dir.txt", part: 0, data: Buffer.from("legacy-path").toString("base64") };
  const end = { kind: "end", count: 1 };
  fs.writeFileSync(file, `${JSON.stringify(header).slice(0, -1)},"entries":[\n${JSON.stringify(entry)},\n${JSON.stringify(end)}\n]}\n`);
  await stageRestore({ filePath: file, userDataDir: target });
  assert.equal(fs.readFileSync(path.join(target, ".margyn-restore-stage", "files", "last_dir.txt"), "utf8"), "legacy-path");
});

test("every Chromium account-partition storage backend is recursively included and restored", async () => {
  const fromUser = temp(); const toUser = temp();
  const fromSession = temp(); const toSession = temp();
  const accountId = "a".repeat(32);
  const partition = path.join(fromSession, "Partitions", `margyn-external-ai-${accountId}`);
  const fixtures = [
    ["Network/Cookies", "sqlite-cookie-db"],
    ["Network/Cookies-journal", "cookie-journal"],
    ["Network/Cookies-wal", "cookie-wal"],
    ["Network/Cookies-shm", "cookie-shm"],
    ["QuotaManager", "quota-db"],
    ["QuotaManager-wal", "quota-wal"],
    ["Shared Storage/shared_storage", "shared-storage"],
    ["File System/001/t", "opfs-data"],
    ["IndexedDB/https_example.com_0.indexeddb.leveldb/000003.log", "indexeddb"],
    ["Local Storage/leveldb/000003.log", "localstorage"],
    ["Service Worker/Database/000003.log", "service-worker-db"],
    ["Service Worker/CacheStorage/index.txt", "cache-storage"],
    ["Cache/Cache_Data/data_0", "cache-data"],
    ["FutureChromiumStorage/backend/data.bin", "future-backend"],
    ["Preferences", "preferences"],
  ];
  for (const [relative, contents] of fixtures) {
    const file = path.join(partition, ...relative.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  }
  fs.mkdirSync(partition, { recursive: true });
  fs.writeFileSync(path.join(partition, "LOCK"), "live-lock");
  const backupFile = path.join(fromUser, "profile-backup.json");
  const safeStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "os_crypt",
    encryptString: (value) => Buffer.from(String(value), "utf8"),
    decryptString: (value) => Buffer.from(value).toString("utf8"),
  };
  const cookieSnapshot = { accountId, cookies: [{ domain: ".example.com", name: "session", value: "snapshot-cookie", path: "/", secure: true, httpOnly: true, session: true }] };
  await exportBackup({ filePath: backupFile, passphrase: "profile coverage passphrase", userDataDir: fromUser, sessionDataDir: fromSession, safeStorage, cookies: [cookieSnapshot] });
  await stageRestore({ filePath: backupFile, passphrase: "profile coverage passphrase", userDataDir: toUser, safeStorage });
  applyPendingRestore({ userDataDir: toUser, sessionDataDir: toSession });
  for (const [relative, contents] of fixtures) {
    const restoredFile = path.join(toSession, "Partitions", `margyn-external-ai-${accountId}`, ...relative.split("/"));
    if (relative.startsWith("Network/Cookies")) {
      assert.equal(fs.existsSync(restoredFile), false, `${relative} is represented by the session-cookie snapshot instead of copying Chromium's locked DB`);
    } else {
      assert.equal(fs.readFileSync(restoredFile, "utf8"), contents, relative);
    }
  }
  const restoredVault = path.join(toUser, "external-ai-session-cookies", `${accountId}.restore`);
  assert.deepEqual(JSON.parse(safeStorage.decryptString(fs.readFileSync(restoredVault))), cookieSnapshot.cookies);
  assert.equal(fs.existsSync(path.join(toSession, "Partitions", `margyn-external-ai-${accountId}`, "LOCK")), false, "active process lock files are not restored");
});

test("a damaged key vault is never overwritten", () => {
  const dir = temp(); const file = path.join(dir, "ai-key-vault.json");
  fs.writeFileSync(file, "{damaged");
  const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s), decryptString: String };
  const keys = createKeystore({ userDataDir: dir, safeStorage });
  assert.throws(() => keys.addApiKey({ providerId: "openai", apiKey: "sk-12345678" }), /damaged/);
  assert.equal(fs.readFileSync(file, "utf8"), "{damaged");
});

test("a missing core database falls back to its backup instead of starting empty", () => {
  const dir = temp();
  const bytes = Buffer.concat([SQLITE_HEADER, Buffer.alloc(100)]);
  fs.writeFileSync(path.join(dir, "margyn.db.bak"), bytes);
  assert.deepEqual(createCoreDbStore({ userDataDir: dir }).load(), bytes);
});

test("encrypted backups preserve CHIPS partition keys in the staged account cookie vault", async () => {
  const from = temp(); const to = temp(); const file = path.join(from, "chips-backup.json");
  const safeStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "os_crypt",
    encryptString: (value) => Buffer.from(String(value), "utf8"),
    decryptString: (value) => Buffer.from(value).toString("utf8"),
  };
  const accountId = "c".repeat(32);
  const cookie = {
    domain: ".example.com", name: "__Host-session", value: "opaque-session-value", path: "/",
    secure: true, httpOnly: true, sameSite: "no_restriction", session: true,
    partitionKey: { topLevelSite: "https://top-level.example", hasCrossSiteAncestor: false },
  };

  await exportBackup({
    filePath: file,
    passphrase: "chips backup passphrase",
    userDataDir: from,
    safeStorage,
    cookies: [{ accountId, cookies: [cookie] }],
  });
  await stageRestore({ filePath: file, passphrase: "chips backup passphrase", userDataDir: to, safeStorage });

  const restoredVault = path.join(to, ".margyn-restore-stage", "files", "external-ai-session-cookies", `${accountId}.restore`);
  const restoredCookies = JSON.parse(safeStorage.decryptString(fs.readFileSync(restoredVault)));
  assert.deepEqual(restoredCookies[0].partitionKey, cookie.partitionKey);
  assert.equal(restoredCookies[0].value, cookie.value);
});


test("backup includes generated AI Bridge ZIPs and diagnostics alongside user data", async () => {
  const from = temp(); const to = temp(); const file = path.join(from, "full-data.json");
  fs.mkdirSync(path.join(from, "ai-bridge"), { recursive: true });
  fs.writeFileSync(path.join(from, "ai-bridge", "lesson.zip"), "lesson-package");
  fs.writeFileSync(path.join(from, "perf-events.csv"), "time,event\n1,export\n");
  await exportBackup({ filePath: file, passphrase: "full app backup passphrase", userDataDir: from });
  await stageRestore({ filePath: file, passphrase: "full app backup passphrase", userDataDir: to });
  applyPendingRestore({ userDataDir: to });
  assert.equal(fs.readFileSync(path.join(to, "ai-bridge", "lesson.zip"), "utf8"), "lesson-package");
  assert.match(fs.readFileSync(path.join(to, "perf-events.csv"), "utf8"), /export/);
});
