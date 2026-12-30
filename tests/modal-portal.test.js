const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (relativePath) => fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');

test('global modal portal escapes app stacking contexts and targets active fullscreen content', () => {
  const portal = read('src/components/ModalPortal.tsx');
  const css = read('src/styles/globals.css');

  assert.match(portal, /document\.fullscreenElement\s*\?\?\s*document\.body/);
  assert.match(portal, /BASE_MODAL_PORTAL_Z\s*=\s*2_147_483_646/);
  assert.match(portal, /createPortal\(/);
  const aiUi = read('src/components/ai/ui.tsx');
  assert.match(aiUi, /export function AiModalLayer/);
  assert.match(aiUi, /createPortal\(node, host\)/);
  assert.match(aiUi, /return <ModalPortal>\{node\}<\/ModalPortal>/);
  assert.match(css, /\.mg-modal-portal-root\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0;[^}]*isolation:\s*isolate;/s);
  assert.match(css, /\.mg-modal-portal-root\s*>\s*\*\s*\{\s*pointer-events:\s*auto;/);
});

test('settings developer profile and destructive reset use the global modal plane', () => {
  const source = read('src/components/SettingsView.tsx');
  assert.equal((source.match(/<ModalPortal>/g) || []).length, 2);
  assert.equal((source.match(/<\/ModalPortal>/g) || []).length, 2);
});

test('page-level dialogs use the shared portal instead of trapped local z-index layers', () => {
  const cases = [
    ['src/components/HistoryView.tsx', 2],
    ['src/components/main/NoteModal.tsx', 1],
    ['src/components/reader/PdfViewer.tsx', 2],
    ['src/components/LibraryView.tsx', 1],
    ['src/components/ai/LibraryView.tsx', 0],
  ];

  for (const [file, expected] of cases) {
    const source = read(file);
    if (file === 'src/components/ai/LibraryView.tsx') {
      assert.ok(source.includes('AiModalLayer'), `${file} should use the shared AI modal layer`);
      assert.ok((source.match(/<AiModalLayer\b/g) || []).length >= 1, `${file} should portal its AI dialogs`);
    } else {
      assert.ok(source.includes('ModalPortal'), `${file} should use ModalPortal`);
      assert.ok((source.match(/<ModalPortal\b/g) || []).length >= expected, `${file} should portal each full-screen dialog`);
    }
  }
  assert.doesNotMatch(read('src/components/main/NoteModal.tsx'), /z-\[1000\]|z-\[1100\]/);
  assert.doesNotMatch(read('src/components/LibraryView.tsx'), /absolute inset-0 z-\[100\]/);
});

test('AI full-screen modals and chat confirmation dialogs use the global portal', () => {
  const aiUi = read('src/components/ai/ui.tsx');
  const chat = read('src/components/chat/ChatWorkspace.tsx');
  assert.match(aiUi, /return <ModalPortal>\{node\}<\/ModalPortal>/);
  assert.match(chat, /<ModalPortal active=\{!!\(pendingDelete \|\| pendingBulkDelete \|\| showChatSettings\)\}>/);
  assert.match(chat, /<\/ModalPortal>/);
  assert.doesNotMatch(read('src/components/ai/QuizRunner.tsx'), /<Modal contained/);
});

test('system dialogs retain one shared global portal, including fullscreen routing', () => {
  const appModals = read('src/components/main/AppModals.tsx');
  assert.match(appModals, /return <ModalPortal>\{body\}<\/ModalPortal>/);
  assert.doesNotMatch(appModals, /createPortal\(body, document\.body\)/);
});
