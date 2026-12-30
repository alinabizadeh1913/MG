"use strict";
const fsDefault = require("fs");
const pathDefault = require("path");
const cryptoDefault = require("crypto");
const { atomicWrite } = require("./projectFileStore");

const isProjectKey = (value) => typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);

function createProjectKeyStore({ userDataDir, safeStorage, fs = fsDefault, path = pathDefault, crypto = cryptoDefault } = {}) {
  if (!userDataDir) throw new TypeError("userDataDir is required");
  const keyPath = path.join(userDataDir, "margyn.key");
  const secureStorageAvailable = () => {
    try { return !!safeStorage && safeStorage.isEncryptionAvailable(); }
    catch { return false; }
  };

  function getKey() {
    fs.mkdirSync(userDataDir, { recursive: true });
    const secure = secureStorageAvailable();
    if (fs.existsSync(keyPath)) {
      const stored = fs.readFileSync(keyPath);
      if (secure) {
        try {
          const decrypted = safeStorage.decryptString(stored);
          if (isProjectKey(decrypted)) return decrypted;
          throw new Error("The stored project encryption key has an invalid format.");
        } catch (error) {
          // Older releases may have written a plaintext key when OS secure
          // storage was unavailable. Accept only the exact 256-bit hex format,
          // then upgrade it to OS encryption as soon as secure storage exists.
          const legacyPlaintext = stored.toString("utf8").trim();
          if (isProjectKey(legacyPlaintext)) {
            atomicWrite(keyPath, safeStorage.encryptString(legacyPlaintext), fs, path);
            return legacyPlaintext;
          }
          // Never silently generate a new key over an existing unreadable key:
          // doing so would make existing encrypted .margyn exports unreadable.
          throw new Error("MARGYN cannot unlock its existing project encryption key. The original key was preserved; restore the operating-system keychain or the original user-data backup before opening or exporting encrypted projects.", { cause: error });
        }
      }

      const plaintext = stored.toString("utf8").trim();
      if (isProjectKey(plaintext)) return plaintext;
      throw new Error("MARGYN's existing project encryption key is not readable because operating-system secure storage is unavailable. The original key was preserved; retry when the OS keychain is available.");
    }

    const key = crypto.randomBytes(32).toString("hex");
    const stored = secure ? safeStorage.encryptString(key) : Buffer.from(key, "utf8");
    // Atomic write; a failed disk write must never return a temporary key that
    // could encrypt exports which cannot be decrypted on the next launch.
    atomicWrite(keyPath, stored, fs, path);
    return key;
  }

  return Object.freeze({ getKey, keyPath });
}

module.exports = { createProjectKeyStore, isProjectKey };
