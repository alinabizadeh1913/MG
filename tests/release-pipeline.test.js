const test = require("node:test");
const assert = require("node:assert/strict");
const { parseTscOutput } = require("../scripts/release");

test("release parser reads Windows TypeScript diagnostics", () => {
  const output = String.raw`src\ai\errorsUi.ts(21,17): error TS2552: Cannot find name 'error'. Did you mean 'Error'?`;
  const diagnostics = parseTscOutput(output);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].file, String.raw`src\ai\errorsUi.ts`);
  assert.equal(diagnostics[0].line, 21);
  assert.equal(diagnostics[0].column, 17);
  assert.equal(diagnostics[0].code, "TS2552");
});

test("release parser reads POSIX TypeScript diagnostics", () => {
  const output = "src/components/ai/QuizRunner.tsx(116,9): error TS2367: This comparison appears to be unintentional.";
  const diagnostics = parseTscOutput(output);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].file, "src/components/ai/QuizRunner.tsx");
  assert.equal(diagnostics[0].code, "TS2367");
});

test("release parser preserves multiple diagnostics and locations", () => {
  const output = [
    "src/a.ts(1,2): error TS2322: Type 'string | null' is not assignable to type 'string | undefined'.",
    "src/b.tsx(8,4): error TS2322: Type 'string | null' is not assignable to type 'string | undefined'.",
  ].join("\n");
  const diagnostics = parseTscOutput(output);
  assert.equal(diagnostics.length, 2);
  assert.deepEqual(diagnostics.map((item) => item.code), ["TS2322", "TS2322"]);
});

test("release parser tolerates compiler diagnostics without coordinates", () => {
  const diagnostics = parseTscOutput("error TS2307: Cannot find module 'react'.");
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].code, "TS2307");
});

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function makeReleaseFixture({ tscExitCode = 0, tscOutput = "", buildExitCode = 0 } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "margyn-release-test-"));
  fs.mkdirSync(path.join(root, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(root, "node_modules", "typescript", "bin"), { recursive: true });
  fs.copyFileSync(path.join(__dirname, "..", "scripts", "release.js"), path.join(root, "scripts", "release.js"));
  fs.copyFileSync(path.join(__dirname, "..", "scripts", "check-lockfile-registry.js"), path.join(root, "scripts", "check-lockfile-registry.js"));
  fs.writeFileSync(path.join(root, ".npmrc"), "registry=https://registry.npmjs.org/\n");
  fs.writeFileSync(path.join(root, "package-lock.json"), JSON.stringify({
    name: "margyn-release-fixture",
    version: "1.0.0",
    lockfileVersion: 3,
    packages: {
      "": { name: "margyn-release-fixture", version: "1.0.0", devDependencies: { typescript: "^5" } },
      "node_modules/typescript": {
        version: "5.9.3",
        resolved: "https://registry.npmjs.org/typescript/-/typescript-5.9.3.tgz",
        integrity: "sha512-fixture",
      },
    },
  }, null, 2));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
    name: "margyn-release-fixture",
    version: "1.0.0",
    devDependencies: { typescript: "^5" },
    scripts: {
      clean: "node -e \"process.exit(0)\"",
      count: "node -e \"process.exit(0)\"",
      "electron:build:win": `node -e \"require('fs').writeFileSync('build-ran.marker','yes'); process.exit(${buildExitCode})\"`,
    },
  }, null, 2));
  fs.writeFileSync(
    path.join(root, "node_modules", "typescript", "bin", "tsc"),
    `process.stdout.write(${JSON.stringify(tscOutput)}); process.exit(${tscExitCode});\n`,
  );
  return root;
}

test("release pipeline does not start Electron build when TypeScript fails", () => {
  const root = makeReleaseFixture({
    tscExitCode: 2,
    tscOutput: "src/broken.ts(3,4): error TS2322: fixture type error\\n",
  });
  try {
    const result = spawnSync(process.execPath, [path.join(root, "scripts", "release.js")], {
      cwd: root,
      encoding: "utf8",
      timeout: 15_000,
    });
    assert.equal(result.status, 1, result.stderr || result.stdout);
    assert.match(result.stdout, /Build was NOT started/);
    assert.equal(fs.existsSync(path.join(root, "build-ran.marker")), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("release pipeline starts the production build only after TypeScript passes", () => {
  const root = makeReleaseFixture({ tscExitCode: 0, tscOutput: "", buildExitCode: 0 });
  try {
    const result = spawnSync(process.execPath, [path.join(root, "scripts", "release.js")], {
      cwd: root,
      encoding: "utf8",
      timeout: 15_000,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /TypeScript \+ TSX: 0 errors/);
    assert.equal(fs.readFileSync(path.join(root, "build-ran.marker"), "utf8"), "yes");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test("release pipeline rejects a lockfile that points to a third-party mirror", () => {
  const root = makeReleaseFixture({ tscExitCode: 0, tscOutput: "", buildExitCode: 0 });
  try {
    const lockPath = path.join(root, "package-lock.json");
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    lock.packages["node_modules/typescript"].resolved = "https://registry.npmmirror.com/typescript/-/typescript-5.9.3.tgz";
    fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2));
    const result = spawnSync(process.execPath, [path.join(root, "scripts", "release.js")], {
      cwd: root,
      encoding: "utf8",
      timeout: 15_000,
    });
    assert.equal(result.status, 1, result.stderr || result.stdout);
    assert.match(result.stdout, /non-canonical or insecure tarball URL/);
    assert.equal(fs.existsSync(path.join(root, "build-ran.marker")), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test("release pipeline rejects package.json and package-lock dependency drift", () => {
  const root = makeReleaseFixture({ tscExitCode: 0, tscOutput: "", buildExitCode: 0 });
  try {
    const lockPath = path.join(root, "package-lock.json");
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    lock.packages[""].devDependencies.typescript = "^4";
    fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2));
    const result = spawnSync(process.execPath, [path.join(root, "scripts", "release.js")], {
      cwd: root,
      encoding: "utf8",
      timeout: 15_000,
    });
    assert.equal(result.status, 1, result.stderr || result.stdout);
    assert.match(result.stdout, /out of sync/);
    assert.equal(fs.existsSync(path.join(root, "build-ran.marker")), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
