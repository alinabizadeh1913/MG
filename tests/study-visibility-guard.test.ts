import test from "node:test";
import assert from "node:assert/strict";
import {
  createStudyVisibilityPasswordRecord,
  validateStudyVisibilityPassword,
  verifyStudyVisibilityPassword,
} from "../src/lib/studyVisibilityGuard";

test("Study Protection password requires length, uppercase, lowercase, and a digit", () => {
  assert.ok(validateStudyVisibilityPassword("abc12345"));
  assert.ok(validateStudyVisibilityPassword("ABCDEFG1"));
  assert.ok(validateStudyVisibilityPassword("Abcdefgh"));
  assert.ok(validateStudyVisibilityPassword("Ab1"));
  assert.equal(validateStudyVisibilityPassword("StudySafe2026"), null);
});

test("Study Protection stores a salted PBKDF2 hash and verifies only the matching password", async () => {
  const password = "MARGYNsecure2026";
  const record = await createStudyVisibilityPasswordRecord(password);
  assert.match(record, /^pbkdf2-sha256\$210000\$/);
  assert.equal(record.includes(password), false);
  assert.equal(await verifyStudyVisibilityPassword(password, record), true);
  assert.equal(await verifyStudyVisibilityPassword("WrongPassword2026", record), false);
  assert.equal(await verifyStudyVisibilityPassword(password, "malformed-record"), false);
});

test("Study Protection creates independent salts for password changes", async () => {
  const first = await createStudyVisibilityPasswordRecord("MARGYNsecure2026");
  const second = await createStudyVisibilityPasswordRecord("MARGYNsecure2026");
  assert.notEqual(first, second);
});
