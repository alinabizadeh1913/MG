import test from "node:test";
import assert from "node:assert/strict";
import { extractChatArtifacts, normaliseStoredArtifacts } from "../src/ai/artifacts";

test("chat artifact parser separates requested text files from the assistant response", () => {
  const input = [
    "I created the files you requested:",
    "",
    "```margyn-file:reports/summary.md",
    "# Summary",
    "Ready.",
    "```",
    "",
    "```margyn-file:src/app.ts",
    "export const answer = 42;",
    "```",
  ].join("\n");
  const parsed = extractChatArtifacts(input);
  assert.match(parsed.text, /created the files/);
  assert.deepEqual(parsed.artifacts.map((item) => item.name), ["summary.md", "app.ts"]);
  assert.match(parsed.artifacts[0].content, /# Summary/);
  assert.equal(parsed.artifacts[1].mime, "text/plain");
});

test("chat artifact parser sanitises names and ignores empty or oversized blocks", () => {
  const parsed = extractChatArtifacts([
    "```margyn-file:../../bad name?.json",
    "{\"safe\":true}",
    "```",
    "```margyn-file:empty.txt",
    "",
    "```",
  ].join("\n"));
  assert.equal(parsed.artifacts.length, 1);
  assert.equal(parsed.artifacts[0].name, "bad name_.json");
});

test("stored artifacts are bounded and normalised before rendering", () => {
  const parsed = normaliseStoredArtifacts([
    { name: "../first.json", content: "{}", mime: "application/json", size: 2 },
    { name: "second.md", content: "# Hi", mime: "text/markdown" },
    null,
  ]);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].name, "first.json");
  assert.equal(parsed[1].size, 4);
});
