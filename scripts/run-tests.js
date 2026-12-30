// Runs the AI test-suite: plain-JS tests directly, TypeScript tests bundled with esbuild first.
// Usage: node scripts/run-tests.js   (needs devDependency "esbuild")
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const out = path.join(root, ".test-build");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const esbuild = require("esbuild");
const allTsTests = fs.readdirSync(path.join(root, "tests")).filter((f) => /\.test\.tsx?$/.test(f));
let hasJsdom = false;
try { require.resolve("jsdom", { paths: [root] }); hasJsdom = true; } catch { /* jsdom is test-only and may be absent from lean installs */ }
const skippedTsTests = allTsTests.filter((f) => f === "ai-ui.test.tsx" && !hasJsdom);
const tsTests = allTsTests.filter((f) => !skippedTsTests.includes(f));
async function main() {
if (skippedTsTests.length) {
  console.warn(`[tests] Skipping ${skippedTsTests.join(", ")}: optional jsdom package is not installed. Pure logic and AI engine tests still run.`);
}
for (const f of tsTests) {
  await esbuild.build({
    entryPoints: [path.join(root, "tests", f)], bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, f.replace(/\.tsx?$/, ".js")), logLevel: "error", jsx: "automatic",
    external: ["node:*", "sql.js", "jsdom"], loader: { ".ts": "ts", ".tsx": "tsx" },
    plugins: [{
      name: "margyn-test-resolve",
      setup(b) {
        // "@/x" -> src/x  (tsconfig paths)
        b.onResolve({ filter: /^@\// }, (a) => {
          const base = path.join(root, "src", a.path.slice(2));
          for (const c of [base + ".ts", base + ".tsx", path.join(base, "index.ts")]) if (fs.existsSync(c)) return { path: c };
          return { errors: [{ text: "cannot resolve " + a.path }] };
        });
      },
    }],
  });
}
const files = [
  ...fs.readdirSync(path.join(root, "tests")).filter((f) => f.endsWith(".test.js")).map((f) => path.join(root, "tests", f)),
  ...fs.readdirSync(out).map((f) => path.join(out, f)),
];
const r = spawnSync(process.execPath, ["--test", "--test-force-exit", ...files], { stdio: "inherit", cwd: root });
fs.rmSync(out, { recursive: true, force: true });
process.exit(r.status ?? 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
