"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createProjectKeyStore } = require("../electron/projectKeyStore");

async function fixture(t) {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "margyn-project-key-"));
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
  return root;
}

function fakeSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(`secure:${value}`, "utf8"),
    decryptString: (bytes) => {
      const value = Buffer.from(bytes).toString("utf8");
      if (!value.startsWith("secure:")) throw new Error("OS keychain unavailable");
      return value.slice("secure:".length);
    },
  };
}

test("project key is generated once and stored with OS encryption", async (t) => {
  const userDataDir = await fixture(t);
  const store = createProjectKeyStore({ userDataDir, safeStorage: fakeSafeStorage() });
  const first = store.getKey();
  assert.match(first, /^[a-f0-9]{64}$/i);
  assert.equal(fs.readFileSync(store.keyPath, "utf8"), `secure:${first}`);
  assert.equal(store.getKey(), first);
});

test("unreadable existing encrypted project key is preserved and never replaced by a random key", async (t) => {
  const userDataDir = await fixture(t);
  const keyPath = path.join(userDataDir, "margyn.key");
  const original = Buffer.from("encrypted-under-another-keychain");
  await fs.promises.writeFile(keyPath, original);
  const store = createProjectKeyStore({ userDataDir, safeStorage: fakeSafeStorage() });
  assert.throws(() => store.getKey(), /cannot unlock its existing project encryption key/i);
  assert.deepEqual(fs.readFileSync(keyPath), original);
});

test("legacy plaintext project key is upgraded to OS encryption without changing the key", async (t) => {
  const userDataDir = await fixture(t);
  const key = "a".repeat(64);
  const keyPath = path.join(userDataDir, "margyn.key");
  await fs.promises.writeFile(keyPath, key, "utf8");
  const store = createProjectKeyStore({ userDataDir, safeStorage: fakeSafeStorage() });
  assert.equal(store.getKey(), key);
  assert.equal(fs.readFileSync(keyPath, "utf8"), `secure:${key}`);
});

test("project key creation fails closed when disk persistence fails", async (t) => {
  const userDataDir = await fixture(t);
  const failingFs = new Proxy(fs, {
    get(base, prop) {
      if (prop === "openSync") return () => { throw new Error("simulated disk write failure"); };
      const value = base[prop];
      return typeof value === "function" ? value.bind(base) : value;
    },
  });
  const store = createProjectKeyStore({ userDataDir, safeStorage: fakeSafeStorage(), fs: failingFs });
  assert.throws(() => store.getKey(), /simulated disk write failure/);
  assert.equal(fs.existsSync(path.join(userDataDir, "margyn.key")), false);
});
