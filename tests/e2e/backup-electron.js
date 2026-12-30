"use strict";
// Real-Electron round trip. Run: node tests/e2e/run-backup-e2e.js
const { app, BrowserWindow, WebContentsView, session } = require("electron");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const assert = require("assert/strict");
const backup = require("../../electron/backup");
const { createExternalAiBrowser } = require("../../electron/externalAiBrowser");
const { createKeystore } = require("../../electron/ai/keystore");

const { PHASE, DIR, WORK } = process.env;
app.setPath("userData", DIR);
app.commandLine.appendSwitch("disable-gpu");
// Headless Linux has no OS keychain, so a reversible stand-in replaces safeStorage.
const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(`test:${[...s].reverse().join("")}`),
  decryptString: (b) => { const t = b.toString(); assert.ok(t.startsWith("test:")); return [...t.slice(5)].reverse().join(""); },
};
const backupFile = path.join(WORK, "backup.json");
const PASS = "correct horse battery";
const KEY = "a".repeat(64);

if (PHASE === "restore-check") assert.ok(backup.applyPendingRestore({ userDataDir: DIR, sessionDataDir: app.getPath("sessionData") }));

async function page(accountPartition, script) {
  const ses = session.fromPartition(accountPartition);
  if (!ses.protocol.isProtocolHandled("https")) ses.protocol.handle("https", () => new Response("<html></html>", { headers: { "content-type": "text/html" } }));
  const win = new BrowserWindow({ show: false, webPreferences: { session: ses } });
  await win.loadURL("https://claude.ai/");
  const result = await win.webContents.executeJavaScript(script);
  win.destroy();
  return result;
}
const writeStorage = (tag) => `new Promise((res, rej) => { localStorage.setItem("token", "${tag}");
  const r = indexedDB.open("auth", 1); r.onupgradeneeded = () => r.result.createObjectStore("s");
  r.onsuccess = () => { const t = r.result.transaction("s", "readwrite"); t.objectStore("s").put("${tag}-idb", "k"); t.oncomplete = () => { r.result.close(); res(true); }; }; r.onerror = rej; })`;
const readStorage = `new Promise((res) => { const r = indexedDB.open("auth", 1); r.onupgradeneeded = () => r.result.createObjectStore("s");
  r.onsuccess = () => { const g = r.result.transaction("s").objectStore("s").get("k"); g.onsuccess = () => res([localStorage.getItem("token"), g.result]); }; })`;

app.whenReady().then(async () => {
  const main = new BrowserWindow({ show: false });
  const browser = createExternalAiBrowser({ app, WebContentsView, session, fs, path, crypto, safeStorage, getMainWindow: () => main });
  const accounts = () => browser.listAccounts();
  const part = (id) => `persist:margyn-external-ai-${id}`;

  async function verify() {
    const list = accounts();
    assert.deepEqual(list.map((a) => a.name), ["Work", "Home"]);
    const snap = await browser.snapshotForBackup();
    for (const [i, account] of list.entries()) {
      const cookies = snap.find((s) => s.accountId === account.id).cookies;
      const byName = Object.fromEntries(cookies.map((c) => [c.name, c]));
      assert.equal(byName.persistent.value, `p${i}`);
      assert.equal(byName.sessiononly.value, `s${i}`, "session cookie survives restart");
      assert.equal(byName["__Host-id"].value, `h${i}`);
      assert.equal(byName.domainwide.domain, ".claude.ai");
      assert.deepEqual(await page(part(account.id), readStorage), [`acct${i}`, `acct${i}-idb`]);
    }
  }

  if (PHASE === "seed") {
    for (const name of ["Work", "Home"]) browser.createAccount({ name });
    for (const [i, account] of accounts().entries()) {
      await page(part(account.id), writeStorage(`acct${i}`));
      const ses = session.fromPartition(part(account.id));
      const later = Date.now() / 1000 + 86400;
      const url = "https://claude.ai/";
      await ses.cookies.set({ url, name: "persistent", value: `p${i}`, expirationDate: later, secure: true, httpOnly: true });
      await ses.cookies.set({ url, name: "sessiononly", value: `s${i}`, secure: true });
      await ses.cookies.set({ url, name: "__Host-id", value: `h${i}`, secure: true, path: "/" });
      await ses.cookies.set({ url, name: "domainwide", value: "d", domain: ".claude.ai", secure: true, expirationDate: later });
    }
    await browser.snapshotForBackup(); // configures and flushes both sessions
    await browser.flushAllSessions();
    const keys = createKeystore({ userDataDir: DIR, safeStorage });
    keys.addApiKey({ name: "main", providerId: "openai", apiKey: "sk-test-12345678" });
    keys.savePersonalKeyMagazine([{ id: "one", label: "l", apiKey: "magazine-secret" }]);
    fs.writeFileSync(path.join(DIR, "margyn.key"), safeStorage.encryptString(KEY));
    const book = path.join(DIR, "library", "abc-book.pdf");
    fs.mkdirSync(path.dirname(book), { recursive: true });
    const big = crypto.randomBytes(9 * 1024 * 1024); // spans several chunks
    fs.writeFileSync(book, big);
    fs.writeFileSync(path.join(WORK, "book.sha"), crypto.createHash("sha256").update(big).digest("hex"));
    const SQL = await require("sql.js")();
    const db = new SQL.Database();
    db.run("CREATE TABLE recent_files (file_path TEXT); CREATE TABLE settings (key TEXT, value TEXT)");
    db.run("INSERT INTO recent_files VALUES (?)", [book]);
    db.run("INSERT INTO settings VALUES ('tabs', ?)", [JSON.stringify([{ path: book }])]);
    fs.writeFileSync(path.join(DIR, "margyn.db"), Buffer.from(db.export()));
  } else if (PHASE === "export") {
    await verify(); // second launch: everything survived the restart
    const cookies = await browser.snapshotForBackup();
    const result = await backup.exportBackup({
      filePath: backupFile, passphrase: PASS, userDataDir: DIR, safeStorage, cookies,
      localStorage: { theme: "ruby", [`canvas:${path.join(DIR, "library", "abc-book.pdf")}`]: "grid" },
      getProjectKey: () => KEY,
    });
    assert.deepEqual(result.warnings, []);
    const text = fs.readFileSync(backupFile, "utf8");
    assert.equal(JSON.parse(text).format, "margyn-backup");
    for (const secret of ["sk-test-12345678", "magazine-secret", "acct0", KEY]) assert.ok(!text.includes(secret));
  } else if (PHASE === "stage") {
    fs.writeFileSync(path.join(DIR, "margyn.db"), "old-data");
    await assert.rejects(backup.stageRestore({ filePath: backupFile, passphrase: "wrong pass!", userDataDir: DIR, safeStorage }), /passphrase/);
    const cut = path.join(WORK, "cut.json");
    const lines = fs.readFileSync(backupFile, "utf8").trim().split("\n");
    fs.writeFileSync(cut, lines.slice(0, -3).join("\n"));
    await assert.rejects(backup.stageRestore({ filePath: cut, passphrase: PASS, userDataDir: DIR, safeStorage }), /incomplete|damaged/);
    assert.equal(fs.readFileSync(path.join(DIR, "margyn.db"), "utf8"), "old-data", "failed imports leave live data alone");
    const staged = await backup.stageRestore({ filePath: backupFile, passphrase: PASS, userDataDir: DIR, safeStorage });
    assert.equal(staged.localStorage.theme, "ruby");
    assert.equal(staged.localStorage[`canvas:${path.join(DIR, "library", "abc-book.pdf")}`], "grid");
  } else if (PHASE === "restore-check") {
    await verify();
    const keys = createKeystore({ userDataDir: DIR, safeStorage });
    assert.equal(keys.get("openai").key, "sk-test-12345678");
    assert.equal(keys.getPersonalKeyMagazine()[0].apiKey, "magazine-secret");
    assert.equal(safeStorage.decryptString(fs.readFileSync(path.join(DIR, "margyn.key"))), KEY);
    const book = path.join(DIR, "library", "abc-book.pdf");
    assert.equal(crypto.createHash("sha256").update(fs.readFileSync(book)).digest("hex"), fs.readFileSync(path.join(WORK, "book.sha"), "utf8"));
    const SQL = await require("sql.js")();
    const db = new SQL.Database(fs.readFileSync(path.join(DIR, "margyn.db")));
    assert.equal(db.exec("SELECT file_path FROM recent_files")[0].values[0][0], book, "paths point at the new folder");
    assert.equal(JSON.parse(db.exec("SELECT value FROM settings")[0].values[0][0])[0].path, book);
    assert.ok(fs.readdirSync(DIR).some((n) => n.startsWith("pre-restore-")), "replaced data is kept");
    // Explicit clearing removes one account only, including its saved session cookies.
    const [work, home] = accounts();
    await browser.clearAccountStorage(work.id);
    assert.equal((await session.fromPartition(part(work.id)).cookies.get({})).length, 0);
    assert.ok((await session.fromPartition(part(home.id)).cookies.get({})).length >= 4);
    assert.ok(!fs.existsSync(path.join(DIR, "external-ai-session-cookies", `${work.id}.session`)));
  }
  await browser.flushAllSessions();
  for (const s of accounts()) session.fromPartition(part(s.id)).flushStorageData();
  await new Promise((r) => setTimeout(r, 1500));
  console.log(`PASS ${PHASE}`);
  app.exit(0);
}).catch((error) => { console.error(`FAIL ${PHASE}:`, error); app.exit(1); });
app.on("window-all-closed", () => {});
