const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const postcss = require('postcss');

const root = path.resolve(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'src/styles/globals.css'), 'utf8');
const parsed = postcss.parse(css);
const empty = fs.readFileSync(path.join(root, 'src/components/main/EmptyWorkspace.tsx'), 'utf8');
const welcome = fs.readFileSync(path.join(root, 'src/components/main/WelcomeScreen.tsx'), 'utf8');
const pdfViewer = fs.readFileSync(path.join(root, 'src/components/reader/PdfViewer.tsx'), 'utf8');
const splash = fs.readFileSync(path.join(root, 'src/components/SplashScreen.tsx'), 'utf8');
const theme = fs.readFileSync(path.join(root, 'src/lib/theme.ts'), 'utf8');
const appRail = fs.readFileSync(path.join(root, 'src/components/main/AppRail.tsx'), 'utf8');
const appShell = fs.readFileSync(path.join(root, 'src/components/AppShell.tsx'), 'utf8');

function findRule(selector) {
  let found = null;
  parsed.walkRules((rule) => { if (rule.selector === selector) found = rule; });
  return found;
}
function decl(rule, property) {
  return rule?.nodes?.find((node) => node.type === 'decl' && node.prop === property)?.value;
}

test('brand lock pins the accent token and dependent visual tokens to Ink Navy', () => {
  const rule = findRule('.mg-brand-locked');
  assert.ok(rule, 'local brand-lock scope exists');
  assert.equal(decl(rule, '--nm-accent'), '43 82 130');
  assert.equal(decl(rule, '--nm-accent-ink'), '255 255 255');
  assert.equal(decl(rule, '--nm-accent-text-light'), '43 82 130');
  assert.equal(decl(rule, '--nm-accent-text-dark'), '103 149 205');
  assert.match(decl(rule, '--nm-accent-soft'), /rgb\(var\(--nm-accent\)\)/);
  assert.match(decl(rule, '--nm-accent-border'), /rgb\(var\(--nm-accent\)\)/);
  assert.match(decl(rule, '--nm-glow'), /rgb\(var\(--nm-accent\)/);
  assert.match(decl(rule, '--nm-glow-sm'), /rgb\(var\(--nm-accent\)/);
  assert.equal(decl(rule, '--mg-accent'), 'rgb(var(--nm-accent))');
  assert.equal(decl(rule, '--mg-accent-hot'), 'rgb(var(--nm-hot))');
  assert.equal(decl(rule, '--mg-accent-text'), 'rgb(var(--nm-accent-text))');
  assert.equal(decl(rule, '--mg-accent-ink'), 'rgb(var(--nm-accent-ink))');
});

test('brand lock does not freeze the active light/dark neutral surfaces', () => {
  const rule = findRule('.mg-brand-locked');
  for (const neutral of ['--nm-deep', '--nm-panel', '--nm-raise', '--nm-line', '--nm-text', '--nm-muted']) {
    assert.equal(decl(rule, neutral), undefined, `${neutral} must inherit the selected appearance mode`);
  }
  const dark = findRule('html[data-mode="dark"] .mg-brand-locked');
  const light = findRule('html[data-mode="light"] .mg-brand-locked');
  assert.ok(dark && light, 'mode-specific local refinements exist');
  assert.equal(decl(dark, '--nm-accent-text'), 'var(--nm-accent-text-dark)');
  assert.equal(decl(light, '--nm-accent-text'), 'var(--nm-accent-text-light)');
  assert.equal(decl(dark, '--mg-wordmark-base'), '194 204 218');
  assert.equal(decl(light, '--mg-wordmark-base'), 'var(--nm-text)');
});

test('Home and empty Reader share the locally locked EmptyWorkspace surface', () => {
  assert.match(empty, /className=\{`mg-brand-locked mg-empty/);
  assert.match(empty, /variant\?: "home" \| "reader"/);
  assert.match(welcome, /<EmptyWorkspace\s+variant="home"/);
  assert.match(pdfViewer, /<EmptyWorkspace\s+variant="reader"/);
  assert.match(empty, /uppercase tracking-\[0\.48em\] text-nm-accent/);
});

test('Splash locks only its own root and keeps the brand slogan on the Ink Navy token', () => {
  assert.match(splash, /className="mg-brand-locked mg-splash fixed/);
  assert.match(splash, /uppercase tracking-\[0\.48em\] pl-\[0\.48em\] text-nm-accent/);
  assert.match(splash, /tracking-\[0\.22em\] text-nm-accent/);
});

test('the global accent system and its default remain independent of the local brand lock', () => {
  assert.match(theme, /export const DEFAULT_THEME: ThemeId = "slate"/);
  assert.match(theme, /export const DEFAULT_THEME_MODE: ThemeMode = "light"/);
  assert.match(css, /html\[data-accent="red"\]\s*\{[\s\S]*?--nm-accent: 198 40 61/);
  assert.match(css, /html\[data-accent="purple"\]\s*\{[\s\S]*?--nm-accent: 112 67 198/);
  assert.match(css, /BRAND PALETTE LOCK[\s\S]*?Keep this scope local to explicit brand elements: never move it to html, body or the AppShell root/);
  assert.doesNotMatch(css, /html(?:\[data-[^\]]+\])?\.mg-brand-locked\s*\{/);
});


test('the primary sidebar MARGYN logo is locally brand-locked to Ink Navy', () => {
  assert.match(appRail, /className="mg-brand-locked mg-rail-logo[^"]*"/);
  const base = findRule('.mg-rail-logo');
  const hover = findRule('.mg-rail-logo:hover,\n.mg-rail-logo:focus-visible');
  const active = findRule('.mg-rail-logo[data-active="true"]');
  assert.ok(base && hover && active, 'base, hover/focus and selected logo states exist');
  assert.match(decl(base, 'border-color'), /var\(--nm-accent\)/);
  assert.match(decl(hover, 'border-color'), /var\(--nm-accent\)/);
  assert.match(decl(hover, 'box-shadow'), /var\(--nm-accent\)/);
  assert.match(decl(active, 'border-color'), /var\(--nm-accent\)/);
  assert.match(decl(active, 'box-shadow'), /var\(--nm-accent\)/);
  assert.match(decl(active, 'background-color'), /var\(--nm-accent\)/);
});


test('the MARGYN title-bar version badge is locked to Ink Navy in text, border, fill and hover', () => {
  assert.match(appShell, /className="mg-brand-locked mg-titlebar-brand flex items-center gap-2/);
  assert.match(appShell, /className="mg-titlebar-version rounded-md border/);
  const badge = findRule('.mg-titlebar-brand .mg-titlebar-version');
  const hover = findRule('.mg-titlebar-brand .mg-titlebar-version:hover');
  assert.ok(badge && hover, 'base and hover styles exist');
  assert.equal(decl(badge, 'color'), 'rgb(var(--nm-accent))');
  assert.equal(decl(badge, 'border-color'), 'rgb(var(--nm-accent) / 0.35)');
  assert.equal(decl(badge, 'background-color'), 'rgb(var(--nm-accent) / 0.14)');
  assert.equal(decl(hover, 'border-color'), 'rgb(var(--nm-accent) / 0.48)');
  assert.equal(decl(hover, 'background-color'), 'rgb(var(--nm-accent) / 0.18)');
  assert.match(css, /\.mg-brand-locked\s*\{[\s\S]*?--nm-accent:\s*43 82 130/);
});
