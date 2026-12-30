const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const postcss = require('postcss');

const rootDir = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(rootDir, 'src/styles/globals.css'), 'utf8');
const parsed = postcss.parse(css);

function findRule(selector) {
  let found = null;
  parsed.walkRules(selector, (rule) => { found ||= rule; });
  return found;
}

function getDecl(rule, prop) {
  const decl = rule.nodes?.find((node) => node.type === 'decl' && node.prop === prop);
  assert.ok(decl, `Expected ${prop} in ${rule.selector || rule.name}`);
  return decl.value;
}

function getBaseGradient() {
  const rule = findRule('.mg-wordmark-shimmer');
  assert.ok(rule, 'shared wordmark shimmer rule exists');
  return getDecl(rule, 'background-image');
}

test('wordmark has one opaque highlight ribbon with no dark side rails', () => {
  const rule = findRule('.mg-wordmark-shimmer');
  assert.ok(rule, 'shared wordmark shimmer rule exists');
  const gradient = getDecl(rule, 'background-image');

  assert.match(gradient, /^linear-gradient\(\s*112deg/i);
  assert.equal((gradient.match(/linear-gradient\(/g) || []).length, 1, 'exactly one gradient layer is used');
  assert.doesNotMatch(gradient, /\/\s*(?:0?\.\d+|1(?:\.0+)?)\s*\)/, 'no translucent stops can reveal dark gaps');
  assert.doesNotMatch(gradient, /--nm-accent/, 'accent-tinted side rails are not mixed into the sweep');
  assert.match(gradient, /rgb\(var\(--mg-wordmark-base\)\)/, 'the same mode-aware base colour fills the lettering');

  const positions = [...gradient.matchAll(/\b([\d.]+)%/g)].map((match) => Number(match[1]));
  assert.deepEqual(positions, [0, 46, 49, 52, 55, 58, 100]);
  assert.equal((gradient.match(/rgb\(255 255 255\)/g) || []).length, 1, 'one white luminance peak');
  assert.equal((gradient.match(/rgb\(248 250 255\)/g) || []).length, 2, 'one smooth pale transition on each side');
  assert.ok(positions[2] < positions[3] && positions[3] < positions[4], 'highlight is a single continuous central ribbon');
});

test('wordmark sweep is slightly faster and remains constant-speed LTR', () => {
  const rule = findRule('.mg-wordmark-shimmer');
  const animation = getDecl(rule, 'animation');
  assert.match(animation, /mg-wordmark-shine-ltr\s+1\.50s\s+linear\s+infinite/);

  let keyframes = null;
  parsed.walkAtRules('keyframes', (atRule) => {
    if (atRule.params.trim() === 'mg-wordmark-shine-ltr') keyframes = atRule;
  });
  assert.ok(keyframes, 'LTR wordmark keyframes exist');
  const from = keyframes.nodes.find((node) => node.selector === 'from');
  const to = keyframes.nodes.find((node) => node.selector === 'to');
  assert.equal(getDecl(from, 'background-position'), '100% 50%');
  assert.equal(getDecl(to, 'background-position'), '0% 50%');
});

test('dark and light modes share one ribbon while dark mode uses a readable silver base', () => {
  assert.equal(findRule('html[data-mode="dark"] .mg-wordmark-shimmer'), null);
  assert.equal(findRule('html[data-mode="light"] .mg-wordmark-shimmer'), null);
  let darkMode = null;
  parsed.walkRules('html[data-mode="dark"]', (rule) => { darkMode = rule; });
  assert.equal(darkMode.nodes.find((node) => node.type === 'decl' && node.prop === '--mg-wordmark-base')?.value, '194 204 218');
  assert.equal(findRule('.mg-splash-wordmark'), null, 'Splash has no second filter or highlight overlay');
  const rule = findRule('.mg-wordmark-shimmer');
  const filter = getDecl(rule, 'filter');
  assert.match(filter, /^drop-shadow\(/);
  assert.equal((filter.match(/drop-shadow\(/g) || []).length, 1, 'only one subtle shared glow');
});

test('Home and Splash both use the same single-shine wordmark class', () => {
  const home = fs.readFileSync(path.join(rootDir, 'src/components/main/EmptyWorkspace.tsx'), 'utf8');
  const splash = fs.readFileSync(path.join(rootDir, 'src/components/SplashScreen.tsx'), 'utf8');
  assert.match(home, /className=["'][^"']*mg-wordmark-shimmer/);
  assert.match(splash, /className=["'][^"']*mg-wordmark-shimmer/);
  assert.doesNotMatch(splash, /mg-splash-wordmark/, 'Splash no longer carries an obsolete independent shine class');
});

test('reduced-motion retains the same single opaque ribbon without animation', () => {
  let rule = null;
  parsed.walkAtRules('media', (media) => {
    if (!/prefers-reduced-motion:\s*reduce/.test(media.params)) return;
    media.walkRules('.mg-wordmark-shimmer', (candidate) => {
      if (candidate.nodes?.some((node) => node.type === 'decl' && node.prop === 'background-image')) rule ||= candidate;
    });
  });
  assert.ok(rule, 'reduced-motion wordmark fallback exists');
  assert.match(getDecl(rule, 'animation'), /none/);
  const reducedGradient = getDecl(rule, 'background-image');
  assert.match(reducedGradient, /^linear-gradient\(\s*112deg/i);
  assert.equal((reducedGradient.match(/linear-gradient\(/g) || []).length, 1);
  assert.doesNotMatch(reducedGradient, /\/\s*(?:0?\.\d+|1(?:\.0+)?)\s*\)/);
  assert.equal((reducedGradient.match(/rgb\(255 255 255\)/g) || []).length, 1);
  assert.match(reducedGradient, /var\(--mg-wordmark-base\)/);
});
