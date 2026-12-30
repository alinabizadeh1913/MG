"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { positionToolMenuWithinViewport } = require("../src/components/chat/toolMenuPosition.js");

function fakeContainer(left, width) {
  const menu = { offsetWidth: width, style: {} };
  return {
    menu,
    querySelector(selector) { return selector === '[role="menu"]' ? menu : null; },
    getBoundingClientRect() { return { left }; },
  };
}

test("Search menu shifts left when the toolbar trigger would overflow a mobile viewport", () => {
  const container = fakeContainer(168, 310);
  const result = positionToolMenuWithinViewport(container, 390);
  assert.deepEqual(result, { left: 68, width: 310 });
  assert.equal(container.menu.style.left, "-100px");
  assert.equal(result.left + result.width, 378);
});

test("Thinking menu stays anchored when it already fits on desktop", () => {
  const container = fakeContainer(520, 272);
  const result = positionToolMenuWithinViewport(container, 1365);
  assert.deepEqual(result, { left: 520, width: 272 });
  assert.equal(container.menu.style.left, "0px");
});

test("very narrow viewports constrain menu width and keep both gutters", () => {
  const container = fakeContainer(250, 320);
  const result = positionToolMenuWithinViewport(container, 320);
  assert.deepEqual(result, { left: 12, width: 296 });
  assert.equal(result.left + result.width, 308);
});

test("missing menu or invalid viewport is a safe no-op", () => {
  assert.equal(positionToolMenuWithinViewport(null, 390), null);
  assert.equal(positionToolMenuWithinViewport({ querySelector: () => null, getBoundingClientRect: () => ({ left: 0 }) }, 390), null);
  assert.equal(positionToolMenuWithinViewport(fakeContainer(0, 100), 0), null);
});
