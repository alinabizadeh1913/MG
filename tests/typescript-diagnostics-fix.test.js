"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("reported TypeScript diagnostics stay fixed across app, Electron bridge, ZIP and AI test fixtures", () => {
  const app = read("src/components/main/AppContent.tsx");
  const splash = read("src/components/SplashScreen.tsx");
  const electronTypes = read("src/types/electron.d.ts");
  const preload = read("electron/preload.js");
  const zip = read("src/lib/zipArchive.ts");
  const aiDbTest = read("tests/ai-db.test.ts");
  const aiUiTest = read("tests/ai-ui.test.tsx");
  const domShim = read("tests/shims/dom.ts");
  const tsconfig = JSON.parse(read("tsconfig.json"));
  const jsdomTypes = read("tests/shims/jsdom.d.ts");

  assert.match(app, /let record:\s*typeof recentFiles\.\$inferSelect\s*\|\s*null/);
  assert.match(app, /const showToast = \(message: string, type: "success" \| "error" \| "warning"\)/);
  assert.match(splash, /externalAiSetAppSurfaceReady/);
  assert.match(electronTypes, /externalAiSetAppSurfaceReady:\s*\(ready: boolean\) => Promise<boolean>/);
  assert.match(preload, /externalAiSetAppSurfaceReady:\s*\(ready\) => ipcRenderer\.invoke/);
  assert.match(zip, /function toBlobArrayBuffer\(bytes: Uint8Array\): ArrayBuffer/);
  assert.match(zip, /new ArrayBuffer\(bytes\.byteLength\)/);
  assert.match(zip, /localParts\.push\(toBlobArrayBuffer/);
  assert.match(aiDbTest, /if \(!newerDatabaseBytes\)\s*\{\s*throw new Error/);
  assert.match(aiDbTest, /lessonDefaults:\s*\{[^}]*studentName:/s);
  assert.match(aiUiTest, /updateSettings:\s*async \(\) => true/);
  assert.doesNotMatch(aiUiTest, /withImages:/);

  // Regression for the exact TS18047 diagnostics from the Windows release gate:
  // the imported existing row is narrowed once and only the non-null local is used.
  const existingProjectBranch = app.slice(
    app.indexOf("if (existing.length > 0)"),
    app.indexOf("\n      } else {", app.indexOf("if (existing.length > 0)")),
  );
  assert.match(existingProjectBranch, /const existingRecord = existing\[0\]/);
  assert.match(existingProjectBranch, /if \(!existingRecord\)/);
  assert.match(existingProjectBranch, /let activeRecord = existingRecord/);
  assert.match(existingProjectBranch, /eq\(recentFiles\.id, activeRecord\.id\)/);
  assert.doesNotMatch(existingProjectBranch, /record\.(?:filePath|id)/);

  // Build a fully typed baseline and apply only defined Partial overrides.
  // Every required AiCtxValue member must have a default, with no duplicate keys.
  const ctxStubStart = aiUiTest.indexOf("function ctxStub(");
  const ctxStub = aiUiTest.slice(ctxStubStart, aiUiTest.indexOf("\n}", ctxStubStart) + 2);
  assert.match(ctxStub, /const base: AiCtxValue = \{/);
  assert.match(ctxStub, /scopeFor: \(\) => "saved"/);
  assert.match(ctxStub, /canSave: \(\) => true/);
  assert.match(ctxStub, /Object\.keys\(over\)[\s\S]*value !== undefined[\s\S]*Object\.assign\(result/);
  assert.equal((ctxStub.match(/\bacquireDoc:/g) || []).length, 1, "acquireDoc must be defined exactly once");
  assert.equal((ctxStub.match(/\bscopeFor:/g) || []).length, 1, "scopeFor must be defined exactly once");
  assert.equal((ctxStub.match(/\bcanSave:/g) || []).length, 1, "canSave must be defined exactly once");
  assert.match(domShim, /jsdom is optional at runtime/);
  assert.ok(tsconfig.exclude.includes("margyn_work"), "nested archived source trees must not be compiled twice");
  assert.ok(tsconfig.exclude.includes("MARGYN_v*/**"), "nested versioned ZIP extractions must not be compiled twice");
  assert.ok(tsconfig.exclude.includes("**/MARGYN_v*/**"), "versioned archive folders at any depth must be excluded from the workspace typecheck");
  assert.ok(!tsconfig.exclude.includes("tests"), "TypeScript must check the AI test fixtures as well as application source");
  assert.match(jsdomTypes, /declare module "jsdom"/);
  assert.deepEqual(tsconfig.compilerOptions.types, ["node", "react", "react-dom"], "Node and React ambient types must be available to the app typecheck");
});
