"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { DEFAULT_PROVIDERS } = require("../electron/externalAiBrowser");

const root = path.join(__dirname, "..");
const iconDir = path.join(root, "public", "ai-icons");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("all External AI catalog entries have bundled offline light and dark SVG assets", () => {
  assert.equal(DEFAULT_PROVIDERS.length, 38, "catalog size should remain unchanged by the icon work");
  const ids = new Set();
  for (const provider of DEFAULT_PROVIDERS) {
    assert.ok(!ids.has(provider.id), `duplicate provider ID: ${provider.id}`);
    ids.add(provider.id);
    assert.ok(provider.brand, `${provider.id} must have a brand icon slug`);
    for (const mode of ["light", "dark"]) {
      const file = path.join(iconDir, `fallback-${provider.brand}-${mode}.svg`);
      assert.ok(fs.existsSync(file), `missing ${mode} icon for ${provider.id}: ${path.basename(file)}`);
      const svg = fs.readFileSync(file, "utf8");
      assert.match(svg, /^<svg\s/);
      assert.match(svg, /viewBox="0 0 64 64"/);
      assert.match(svg, /<title/);
      assert.match(svg, /<rect[^>]+rx="16"/);
    }
  }
});

test("BrandIcon follows the application theme and prefers local upstream SVGs before fallbacks", () => {
  const component = read("src/components/ai/BrandIcon.tsx");
  assert.match(component, /getAttribute\("data-mode"\)/);
  assert.match(component, /new MutationObserver\(syncMode\)/);
  assert.match(component, /metaai: "metaai"/);
  assert.match(component, /"metaai"/);
  assert.match(component, /\/ai-icons\/\$\{iconSlug\}-color\.svg/);
  assert.match(component, /\/ai-icons\/fallback-\$\{iconSlug\}-\$\{themeMode\}\.svg/);
  assert.ok(component.indexOf("${iconSlug}-color.svg") < component.indexOf("fallback-${iconSlug}"), "library brand assets must take priority over fallback drawings");
  assert.doesNotMatch(component, /https?:\/\//, "brand logos must never be fetched from a remote CDN");
});

test("renderer and Electron catalogs use the same service-brand mapping", () => {
  const renderer = read("src/components/ai/ExternalAiBrowser.tsx");
  const rendererRows = [...renderer.matchAll(/\{ id: "([^"]+)", name: "([^"]+)", company: "([^"]+)", url: "([^"]+)", brand: "([^"]+)"/g)]
    .map((m) => [m[1], m[5]]).sort((a, b) => a[0].localeCompare(b[0]));
  const electronRows = DEFAULT_PROVIDERS.map((p) => [p.id, p.brand]).sort((a, b) => a[0].localeCompare(b[0]));
  assert.deepEqual(rendererRows, electronRows);
  assert.equal(electronRows.find(([id]) => id === "meta-ai")?.[1], "metaai", "Meta AI must resolve to its own provider logo, not the generic Meta model mark");
});
