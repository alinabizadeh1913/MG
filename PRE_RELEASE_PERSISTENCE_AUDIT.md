# MARGYN 10.2.5 — Final pre-release persistence and Player audit

**Audit status:** source-level and available automated regression checks completed. A full desktop release build and live Electron verification were not possible in this environment because the complete npm dependency tree could not be installed.

## 1. Database and storage architecture verified

### Global application databases (Electron)
- Core application data is persisted in `<userData>/margyn.db` with its own backup/recovery path. Its tables include reading sessions, drawings/annotations, settings, recent-file state, and page notes.
- AI data is persisted separately in `<userData>/margyn_ai.db` with its own schema migrations, save queue, integrity check, quarantine/recovery, and backup path.
- These are two distinct physical SQLite databases. Core settings and AI settings/templates/usage are global application data, not per-project data.

### Project-owned data and isolation
- Core rows for sessions, drawings, and notes are partitioned by the owning document `filePath`; recent-file rows retain the project path and reader state.
- Saved AI lessons, quizzes, questions, attempts, and result follow-up conversations are associated with their document `file_path`. Project free-chat threads use a `project:<normalized-project-path>` workspace; global free chats use the separate `global` workspace. Queries/export paths explicitly scope to the requested document/workspace.
- Project audio is stored outside both global SQLite databases, at `<userData>/project-audio/<sha256(project identity)>/page-XXXX.ext`. It is one track per page; a conflict with multiple files is rejected. The audio directory participates in backup/restore and managed reset.
- Browser-only development uses independent IndexedDB namespaces for Core DB snapshots, AI DB snapshots, and page audio. Browser audio keys include the project identity and page.

**Important architecture distinction:** project content is logically isolated inside the shared Core/AI database files by document path/workspace; MARGYN does not create one physical SQLite file per PDF. The portable `.margyn` project file is the project-transfer boundary for PDF bytes, encrypted Core rows, optional encrypted AI data, and reader state.

## 2. Persistence and synchronization fixes in this release

- Browser-only development now persists Core and AI SQLite snapshots in separate IndexedDB records. Each keeps a previous good snapshot; writes rotate primary-to-backup atomically.
- Electron retains its two independent SQLite stores and backup/recovery mechanisms.
- Project export flushes pending ink, forces Core persistence, and force-flushes AI before querying project-owned rows. Export fails rather than silently packaging unreadable/missing AI data.
- Project payload includes `lastPage`, `scale`, and `canvasBg` in addition to sessions, drawings, notes, PDF/blank-page data, and AI data when `AI > Data > Include in project` is enabled. Import validates and restores those reader-state fields.
- AI project copy-import now re-keys globally colliding IDs for results, questions, attempts, follow-up conversations/messages, and project chats/messages. Attempt answer/marked references are remapped to the destination question IDs. A source project remains unchanged; the same destination import is idempotent; another destination gets independent identities.
- AI chat export includes the complete history, not only the most recent 500 messages.
- Backup includes both DBs and their backups, library/AI backup directories, project audio, and supported external AI session data. Managed reset includes both DBs and project audio.

## 3. Player changes checked

- Replaced the native browser `<select>` used for playback speed with a themed listbox menu. It uses MARGYN surface/border/text/accent variables, indicates the active speed, closes after selection, and updates the live audio element playback rate.
- Added a **Replace** action when a page already has audio. It always opens a centered global modal before file/clipboard replacement. The previous recording remains intact if the user cancels or the replacement fails validation. Native replacement uses a temporary file and atomic install/rollback; browser replacement uses one IndexedDB transaction.
- Added a **Delete** action with its own centered global confirmation modal. It deletes only the selected page's audio for the active project.
- Modal overlay is fixed to the viewport with a high stacking layer and `ModalPortal`, covering all application sections.
- Failed delete/replace reloads the persisted audio source so the UI does not leave the Player detached from the saved track.
- Existing one-file-per-page constraint, format signature validation, 100 MB size limit, and project/page separation remain enforced.

## 4. Automated verification

| Check | Result |
|---|---:|
| Current dependency-free Node regression suite | 322 passed / 322 total |
| Baseline 10.2.0 Node regression suite | 291 passed / 299 total |
| Current failing JS regression tests | 0 |
| TypeScript/TSX syntax transpilation | 135 files, 0 syntax diagnostics |
| Electron persistence/IPC JavaScript syntax checks | Passed |
| Targeted Player workflow and project persistence audit tests | 16 passed / 16 total |
| Full `.margyn` AI DB runtime test requiring `sql.js` | Not executable here |
| `tsc --noEmit`, Next build, Electron launch, Windows EXE packaging | Not executable here |

The baseline's eight failing assertions were traced to test drift rather than eight newly discovered runtime failures: they still expected direct `ModalPortal` usage instead of the current shared `AiModalLayer`, a fixed width breakpoint instead of the current adaptive `tabDensity` gap, `window.confirm` instead of the typed account-storage confirmation modal, and External AI browser fixtures that never marked the startup/splash surface as ready. The affected assertions/fixtures were updated to test the current architecture; an explicit test now verifies that native website views stay hidden before readiness and reappear afterward. With those test updates, the current 322-test JavaScript suite passes completely. The baseline result remains recorded for historical comparison, not as evidence that these exact failures remain.

## 5. Verification limits and release recommendation

- An attempt to install locked npm dependencies timed out. The partial `node_modules` directory does not contain `sql.js`/the complete build toolchain. It was excluded from the delivered ZIP.
- The 501-message, two-project-copy AI import runtime test is present in `tests/ai-db.test.ts`, but could not be executed without `sql.js`. This is the most important remaining runtime verification before release.
- TypeScript/TSX syntax transpilation is not equivalent to a full semantic typecheck. No `tsc --noEmit` success is claimed.
- No live Electron device test or Windows installer build is claimed.

**Release recommendation:** source-level audit and available regression suite show no new failing tests; before publishing the Windows installer, run dependency installation from `package-lock.json`, `npm run typecheck`, `npm test`, `npm run build`, and `npm run electron:build:win` on the release machine. Then perform a live smoke test for backup/restore, two separately copied `.margyn` project files, cross-project data isolation, audio replace/delete, and speed-menu/modal layering.
