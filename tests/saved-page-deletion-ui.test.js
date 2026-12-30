const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../src/components/ai/LibraryView.tsx'), 'utf8');
const dbSource = fs.readFileSync(path.join(__dirname, '../src/db/ai.ts'), 'utf8');

test('Saved single-item deletion uses a regular confirmation without a phrase input', () => {
  const start = source.indexOf('{del ? (');
  const end = source.indexOf(') : pageDeleteTarget ? (', start);
  assert.ok(start >= 0 && end > start, 'single-delete modal branch exists');
  const singleBranch = source.slice(start, end);
  assert.match(singleBranch, /Delete this \{noun\}\?/);
  assert.match(singleBranch, /Confirm delete/);
  assert.doesNotMatch(singleBranch, /<Input/);
});

test('Saved bulk deletion is offered per page only and requires that page confirmation phrase', () => {
  assert.match(source, /Delete all on this page/);
  assert.match(source, /`DELETE PAGE \$\{pageDeleteTarget\.page\}`/);
  assert.match(source, /pageDeletePhrase\.trim\(\) !== pageDeleteConfirmPhrase/);
  assert.match(source, /store\.deleteResultsForPage\(target\.filePath, target\.page\)/);
  assert.doesNotMatch(source, /Delete all lessons|Delete all quizzes|Delete selected/);
});

test('database deletion is scoped to one document/page and persists the cascade', () => {
  assert.match(dbSource, /export async function deleteResultsForPage\(filePath: string, pageNumber: number\)/);
  assert.match(dbSource, /SELECT id, anchor_page, meta, pages FROM ai_results WHERE file_path = \?/);
  assert.match(dbSource, /await deleteResults\(uniqueIds, \{ durable: true \}\)/);
  assert.match(dbSource, /DELETE FROM ai_questions WHERE result_id = \?/);
  assert.match(dbSource, /DELETE FROM ai_attempts WHERE result_id = \?/);
});
