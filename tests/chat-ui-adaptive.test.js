"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const file = path.join(__dirname, "..", "src", "components", "chat", "ChatWorkspace.tsx");
const source = fs.readFileSync(file, "utf8");
const composerStart = source.indexOf('<div className="mg-composer');
const composerEnd = source.indexOf('\n          </div>\n          <div className="mx-auto mt-2', composerStart);
const composerSource = source.slice(composerStart, composerEnd > composerStart ? composerEnd : undefined);

test("Chat hides Search controls when the selected model and app have no route", () => {
  assert.match(composerSource, /\{chatToolVisibility\.webSearch\s*&&\s*<div/);
  assert.match(composerSource, /searchModeOptions\.map\(\(option\)/);
  assert.doesNotMatch(composerSource, /Not supported by the selected model/);
  assert.doesNotMatch(composerSource, /Native unavailable/);
  assert.doesNotMatch(composerSource, /No Tavily key/);
});

test("Search menu exposes only ready or acknowledged routes and has accessible menu semantics", () => {
  assert.match(source, /role="menu" aria-label="Web Search routing"/);
  assert.match(source, /role="menuitemradio" aria-checked=\{searchMode === option\.id\}/);
  assert.match(source, /if \(!hasRunnableSearchRoute\) \{ setShowChatSettings\(true\)/);
  assert.match(source, /w-\[min\(20rem,calc\(100vw-2rem\)\)\]/);
  assert.match(source, /onKeyDown=\{handleToolMenuNavigation\}/);
  assert.match(source, /event\.key === "Home"/);
  assert.match(source, /event\.key === "End"/);
});

test("Thinking is rendered only for supported models, with three persisted effort levels", () => {
  assert.match(source, /\{chatToolVisibility\.thinkingToggle\s*&&\s*<div/);
  assert.match(source, /\{chatToolVisibility\.thinkingAlways\s*&&\s*<span/);
  assert.match(source, /id: "low" as const, label: "Light"/);
  assert.match(source, /id: "medium" as const, label: "Balanced"/);
  assert.match(source, /id: "high" as const, label: "Deep"/);
  assert.match(source, /chatReasoningEffort: option\.id/);
});

test("Search and Think menus close on model change, outside click, and Escape", () => {
  assert.match(source, /if \(event\.key === "Escape"\) \{/);
  assert.match(source, /if \(event\.key === "Escape"\) \{/);
  assert.match(source, /Thinking depth options/);
  assert.match(source, /setToolsMenuOpen\(false\);\s*setThinkMenuOpen\(false\);\s*\}, \[providerId, model\]\)/);
});

test("Composer tool row wraps on narrow layouts and artifact cards can wrap controls", () => {
  assert.match(source, /flex flex-wrap items-center justify-between gap-x-2 gap-y-1\.5/);
  assert.match(source, /flex min-w-0 flex-1 flex-wrap items-center gap-1/);
  assert.match(source, /flex min-w-0 flex-wrap items-center gap-2 rounded-lg border/);
});

test("Search and Thinking restore focus to their trigger after choosing a route or effort", () => {
  assert.match(source, /aria-controls="mg-web-search-menu"/);
  assert.match(source, /id="mg-web-search-menu" role="menu"/);
  assert.match(source, /setToolsMenuOpen\(false\); window\.requestAnimationFrame\(\(\) => toolsMenuRef\.current\?\.querySelector/);
  assert.match(source, /aria-controls="mg-thinking-depth-menu"/);
  assert.match(source, /id="mg-thinking-depth-menu" role="menu"/);
  assert.match(source, /setThinkMenuOpen\(false\); window\.requestAnimationFrame\(\(\) => thinkMenuRef\.current\?\.querySelector/);
});

test("Search and Thinking popovers use the shared viewport-clamped placement helper", () => {
  assert.match(source, /import \{ positionToolMenuWithinViewport \} from \"\.\/toolMenuPosition\.js\"/);
  assert.equal((source.match(/positionToolMenuWithinViewport\(toolsMenuRef\.current, window\.innerWidth\)/g) || []).length, 2);
  assert.equal((source.match(/positionToolMenuWithinViewport\(thinkMenuRef\.current, window\.innerWidth\)/g) || []).length, 2);
  const helper = fs.readFileSync(path.join(__dirname, "..", "src", "components", "chat", "toolMenuPosition.js"), "utf8");
  assert.match(helper, /window|viewportWidth/);
  assert.match(helper, /maxLeft/);
  assert.match(helper, /menu\.style\.left/);
});
