const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const themeSource = fs.readFileSync(path.join(root, 'src/lib/theme.ts'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/styles/globals.css'), 'utf8');
const markdown = fs.readFileSync(path.join(root, 'src/components/ai/Markdown.tsx'), 'utf8');

function parseTriplet(raw, name) {
  assert.ok(raw, `Missing ${name}`);
  const values = raw.trim().split(/\s+/).map(Number);
  assert.equal(values.length, 3, `${name} must be an RGB triplet`);
  assert.ok(values.every((n) => Number.isInteger(n) && n >= 0 && n <= 255), `${name} must use valid RGB channels`);
  return values;
}

function luminance([r, g, b]) {
  const linear = (value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrast(a, b) {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

function mix(fg, bg, ratio) {
  return fg.map((channel, i) => Math.round(channel * ratio + bg[i] * (1 - ratio)));
}

function getAccentBlock(id) {
  const match = css.match(new RegExp(`html\\[data-accent="${id}"\\]\\s*\\{([^}]+)\\}`));
  assert.ok(match, `CSS palette is missing data-accent=${id}`);
  return match[1];
}

function variable(block, name) {
  const match = block.match(new RegExp(`--${name}\\s*:\\s*([^;]+);`));
  return match ? match[1].trim() : null;
}

const themes = [...themeSource.matchAll(/\{ id: "([^"]+)", label: "([^"]+)", rgb: "([0-9 ]+)" \}/g)]
  .map(([, id, label, rgb]) => ({ id, label, rgb: parseTriplet(rgb, `${id} theme RGB`) }));

const LIGHT_PANEL = [253, 252, 248];
const DARK_PANEL = [24, 28, 36];
const LIGHT_TEXT = [28, 34, 46];
const DARK_TEXT = [236, 240, 246];

test('every accent definition matches its Settings swatch and has AA-safe fill ink', () => {
  assert.equal(themes.length, 16, 'Expected all 16 selectable accents');
  for (const theme of themes) {
    const block = getAccentBlock(theme.id);
    const accent = parseTriplet(variable(block, 'nm-accent'), `${theme.id} --nm-accent`);
    const ink = parseTriplet(variable(block, 'nm-accent-ink'), `${theme.id} --nm-accent-ink`);
    assert.deepEqual(accent, theme.rgb, `${theme.id} CSS and Settings swatch must match`);
    assert.ok(contrast(accent, ink) >= 4.5, `${theme.id} solid-fill contrast is below WCAG AA`);
  }
});

test('mode-specific accent text clears a 4.5:1 contrast ratio on panel surfaces', () => {
  for (const theme of themes) {
    const block = getAccentBlock(theme.id);
    const lightInk = parseTriplet(variable(block, 'nm-accent-text-light'), `${theme.id} light accent text`);
    const darkInk = parseTriplet(variable(block, 'nm-accent-text-dark'), `${theme.id} dark accent text`);
    const accent = parseTriplet(variable(block, 'nm-accent'), `${theme.id} accent`);
    const lightSoft = mix(accent, LIGHT_PANEL, 0.10);
    const darkSoft = mix(accent, DARK_PANEL, 0.10);
    assert.ok(contrast(lightInk, LIGHT_PANEL) >= 4.5, `${theme.id} light accent text fails on panel`);
    assert.ok(contrast(lightInk, lightSoft) >= 4.5, `${theme.id} light accent text fails on accent-soft surface`);
    assert.ok(contrast(darkInk, DARK_PANEL) >= 4.5, `${theme.id} dark accent text fails on panel`);
    assert.ok(contrast(darkInk, darkSoft) >= 4.5, `${theme.id} dark accent text fails on accent-soft surface`);
    assert.ok(contrast(LIGHT_TEXT, lightSoft) >= 4.5, `${theme.id} light body text fails on accent-soft surface`);
    assert.ok(contrast(DARK_TEXT, darkSoft) >= 4.5, `${theme.id} dark body text fails on accent-soft surface`);
  }
});

test('Ink Navy stays exactly #2B5282 and yellow is no longer fluorescent', () => {
  const slate = getAccentBlock('slate');
  assert.deepEqual(parseTriplet(variable(slate, 'nm-accent'), 'Ink Navy'), [43, 82, 130]);
  assert.ok(!/data-mode="dark"\]\[data-accent="slate"/.test(css), 'Dark mode must not recolour Ink Navy');
  const yellow = getAccentBlock('yellow');
  assert.deepEqual(parseTriplet(variable(yellow, 'nm-accent'), 'Golden Yellow'), [201, 154, 22]);
});

test('global filled-control and text rules consume the new contrast tokens', () => {
  assert.match(css, /--nm-accent-soft:\s*color-mix\(in srgb, rgb\(var\(--nm-accent\)\) 10%/);
  assert.match(css, /--nm-accent-text:\s*var\(--nm-accent-text-light\)/);
  assert.match(css, /--nm-accent-text:\s*var\(--nm-accent-text-dark\)/);
  assert.match(css, /rgb\(var\(--nm-accent-ink\)\) !important/);
  assert.match(css, /\.text-nm-accent/);
  assert.match(css, /\.bg-emerald-600/);
  assert.match(css, /\.bg-rose-500/);
});

test('Example callout chooses text against the composited surface without polling', () => {
  assert.match(markdown, /const compositedSurface = blend\(accent, panel, 0\.10\)/);
  assert.match(markdown, /contrastRatio\(accentInk, compositedSurface\) >= 4\.5/);
  assert.match(markdown, /attributeFilter: \["data-mode", "data-accent"\]/);
  assert.doesNotMatch(markdown, /setInterval\(read/);
  assert.doesNotMatch(markdown, /opacity: 0\.92/);
});


test('neutral helper text and common status labels remain AA-readable in Snow Pearl and dark mode', () => {
  const cssRules = [
    ['emerald', [4, 120, 87]],
    ['rose', [159, 18, 57]],
    ['amber', [146, 64, 14]],
    ['red', [185, 28, 28]],
    ['sky', [7, 89, 133]],
    ['violet', [109, 40, 217]],
    ['fuchsia', [162, 28, 175]],
  ];
  for (const [name, ink] of cssRules) {
    assert.ok(contrast(ink, LIGHT_PANEL) >= 4.5, `${name} status ink fails on Snow Pearl`);
  }
  const darkFaint = parseTriplet(css.match(/--nm-faint:\s*([0-9 ]+);/)?.[1], 'dark faint neutral');
  const darkDim = parseTriplet(css.match(/--nm-dim:\s*([0-9 ]+);/)?.[1], 'dark dim neutral');
  const lightFaint = parseTriplet(css.match(/html\[data-mode=\"light\"\]\s*\{[^}]*--nm-faint:\s*([0-9 ]+);/s)?.[1], 'light faint neutral');
  assert.ok(contrast(darkFaint, DARK_PANEL) >= 4.5, 'dark faint text must clear AA on panel surfaces');
  assert.ok(contrast(darkDim, DARK_PANEL) >= 4.5, 'dark dim text must clear AA on panel surfaces');
  assert.ok(contrast(lightFaint, LIGHT_PANEL) >= 4.5, 'light faint text must clear AA on panel surfaces');
  assert.match(css, /--nm-warning-strong:\s*#fbbf24/);
  assert.match(css, /html\[data-mode="light"\]\s*\{[^}]*--nm-warning-strong:\s*#92400e/s);
});

test('solid accent selectors do not accidentally capture translucent accent surfaces', () => {
  assert.match(css, /\[class~="bg-\[var\(--mg-accent\)\]"\]/);
  assert.doesNotMatch(css, /\[class\*="bg-\[var\(--mg-accent\)\]"\]/);
  assert.doesNotMatch(css, /html\[data-accent="yellow"\] :is\([\s\S]*?\)\s*\{\s*color:/, "yellow should use the same generic accent foreground contract as every other accent");
});

test('provider limit warning uses theme-aware warning token instead of a fixed orange-brown', () => {
  const source = fs.readFileSync(path.join(root, 'src/components/ai/ProviderUsagePanel.tsx'), 'utf8');
  assert.match(source, /var\(--nm-warning-strong\)/);
  assert.doesNotMatch(source, /#b45309/i);
});
