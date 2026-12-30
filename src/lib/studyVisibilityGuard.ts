const ITERATIONS = 210_000;
const RECORD_PREFIX = "pbkdf2-sha256";

export const STUDY_VISIBILITY_ENABLED_KEY = "studyVisibility.enabled.v1";
export const STUDY_VISIBILITY_PASSWORD_KEY = "studyVisibility.password.v1";

export function validateStudyVisibilityPassword(password: string): string | null {
  if (password.length < 8) return "Use at least 8 characters.";
  if (!/[A-Z]/.test(password)) return "Include at least one uppercase English letter.";
  if (!/[a-z]/.test(password)) return "Include at least one lowercase English letter.";
  if (!/[0-9]/.test(password)) return "Include at least one number.";
  return null;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  if (!globalThis.crypto?.subtle) throw new Error("Secure password storage is unavailable in this runtime.");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  // Web Crypto requires an ArrayBuffer-backed BufferSource. A Uint8Array's
  // declared backing store may be ArrayBufferLike (including SharedArrayBuffer),
  // so copy the salt into an owned ArrayBuffer before passing it to the API.
  const saltBuffer = new ArrayBuffer(salt.byteLength);
  new Uint8Array(saltBuffer).set(salt);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: saltBuffer, iterations, hash: "SHA-256" }, key, 256);
  return new Uint8Array(bits);
}

export async function createStudyVisibilityPasswordRecord(password: string): Promise<string> {
  const validation = validateStudyVisibilityPassword(password);
  if (validation) throw new Error(validation);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, ITERATIONS);
  return [RECORD_PREFIX, ITERATIONS, toBase64(salt), toBase64(hash)].join("$");
}

export async function verifyStudyVisibilityPassword(password: string, record: string | null): Promise<boolean> {
  if (!record) return false;
  const [prefix, iterationsText, saltText, hashText] = record.split("$");
  const iterations = Number(iterationsText);
  if (prefix !== RECORD_PREFIX || !Number.isSafeInteger(iterations) || iterations < 100_000 || iterations > 1_000_000 || !saltText || !hashText) return false;
  try {
    const expected = fromBase64(hashText);
    const actual = await derive(password, fromBase64(saltText), iterations);
    if (expected.length !== actual.length) return false;
    let diff = 0;
    for (let index = 0; index < expected.length; index += 1) diff |= expected[index] ^ actual[index];
    return diff === 0;
  } catch {
    return false;
  }
}
