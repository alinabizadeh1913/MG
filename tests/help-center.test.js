const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('Help is opened from an accessible, non-draggable title-bar control beside the version', () => {
  const shell = read('src/components/AppShell.tsx');
  assert.match(shell, /v\{appPackage\.version\}[\s\S]*?<button/);
  assert.match(shell, /aria-label="Open MARGYN Help and Tutorials"/);
  assert.match(shell, /WebkitAppRegion: "no-drag"/);
  assert.match(shell, /<HelpCenter open=\{helpOpen\} onClose=\{closeHelp\} \/>/);
});

test('Help center has a comprehensive, navigable tour and an app-wide modal overlay', () => {
  const help = read('src/components/HelpCenter.tsx');
  const slideIds = [...help.matchAll(/id: "([a-z-]+)", section:/g)].map((match) => match[1]);
  assert.equal(slideIds.length, 8, 'Expected a concise 8-step help guide');
  for (const id of ['welcome', 'tabs', 'tools', 'history', 'ai', 'external', 'player', 'settings']) {
    assert.ok(slideIds.includes(id), `Missing help chapter: ${id}`);
  }
  assert.match(help, /<ModalPortal active=\{open\} priority=\{20\}>/);
  assert.match(help, /fixed inset-0[\s\S]*bg-nm-deep\/95/);
  assert.doesNotMatch(help, /backdrop-blur|blur-3xl|\[0_32px_120px/);
  assert.match(help, /shadow-\[0_12px_42px/);
  assert.match(help, /aria-modal="true"/);
  assert.match(help, /ArrowLeft/);
  assert.match(help, /ArrowRight/);
  assert.match(help, /Next/);
  assert.match(help, /Finish/);
  assert.match(help, /dir=\"ltr\"/);
  assert.doesNotMatch(help, /[\u0600-\u06FF]/, 'The entire Help Center must be English-only');
});

test('Help preview is rendered only for the active chapter and uses lightweight theme-aware surfaces', () => {
  const help = read('src/components/HelpCenter.tsx');
  assert.match(help, /<Visual kind=\{activeSlide\.visual\}/);
  assert.match(help, /bg-nm-deep\/95/);
  assert.doesNotMatch(help, /filter:\s*blur|backdrop-filter|animate-pulse|animate-ping/);
  assert.doesNotMatch(help, /key=\{activeSlide\.id\}/);
});

test('Help opening suppresses app shortcuts and hides native External AI views', () => {
  const shortcuts = read('src/providers/ShortcutProvider.tsx');
  const external = read('src/components/ai/ExternalAiBrowser.tsx');
  const shell = read('src/components/AppShell.tsx');
  assert.match(shell, /margyn-help-open/);
  assert.match(shortcuts, /isHelpOpenRef\.current = detail\?\.open === true/);
  assert.match(shortcuts, /!isShortcutsEnabledRef\.current \|\| isHelpOpenRef\.current/);
  assert.match(external, /setHelpOverlayOpen\(detail\?\.open === true\)/);
  assert.match(external, /overlayOpen \|\| helpOverlayOpen/);
});

test('Help chapter explains seven-day reading-stat lock and key workflows accurately', () => {
  const help = read('src/components/HelpCenter.tsx');
  assert.match(help, /seven days/);
  assert.match(help, /Ctrl\+Shift\+U/);
  assert.match(help, /Ctrl\+Shift\+L/);
  assert.match(help, /Ctrl\+Shift\+Q/);
  assert.match(help, /Adaptive Private Mentor/);
  assert.match(help, /Free Only/);
});
