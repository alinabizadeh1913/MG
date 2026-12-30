# MARGYN AI Bridge

## Purpose

AI Bridge provides a manual, user-controlled route between MARGYN's active PDF page and an external AI service. MARGYN captures the selected page, packages the active workspace prompt and learner/generation settings, and imports the external response into the existing AI result database. No source material is transmitted automatically.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+L` | Export a Lesson package for the selected PDF pages |
| `Ctrl+Q` | Export a Quiz package for the selected PDF pages |
| `Ctrl+Shift+L` | Import clipboard Markdown as a Lesson |
| `Ctrl+Shift+Q` | Import clipboard JSON as a Quiz |

Shortcuts open the AI panel and select the corresponding workspace. They are handled by the existing renderer shortcut event path; no Electron global shortcut is registered, so normal application focus and text-entry safeguards remain in place.

## Export package

The package is a ZIP archive with `MARGYN_AI_BRIDGE` manifest metadata. Export follows the AI panel Source selection: This page, a comma/range selection (for example `1,3-5`), or `all`. Up to 400 pages may be selected; actual ZIP size remains bounded by the 24 MB package limit. The package contains:

- `README_FIRST.md` — short user workflow.
- `EXTERNAL_AI_INSTRUCTIONS.md` — execution instructions for ChatGPT, Claude, Gemini, and similar systems.
- `PROMPTS/SPECIALIZED_MASTER_PROMPT.md` — the active Lesson or Quiz workspace prompt, unmodified.
- `PROMPTS/GENERATION_CONTEXT.json` — document/page identity, exact active workspace prompt identity, and active learner/generation settings.
- `SOURCE_CONTENT/extracted_text.md` — selectable text for every selected page, clearly separated and numbered.
- `SOURCE_CONTENT/page_metadata.json` — document identity and per-page image metadata.
- `SOURCE_CONTENT/images/page-0001.jpg` etc. — high-quality rendered images for each selected page.
- `OUTPUT_CONTRACT/expected_output_schema.json` — requested output contract.
- `manifest.json` — format, version, generation type, and package file inventory.

The external AI execution instructions tell the model to read the package, treat the specialized prompt as the primary instruction, inspect every selected page image and its text, preserve page order, and execute the educational task rather than summarize the ZIP. The exact prompt and live Lesson/Quiz workspace settings are captured from the active workspace.

Export is fully automatic: no Save dialog and no Replace confirmation are shown. MARGYN keeps exactly one rolling package per workflow in the app profile under `ai-bridge/lesson.zip` and `ai-bridge/quiz.zip`. A new Lesson export silently replaces only the previous Lesson ZIP and pending Lesson import session; Quiz behaves independently. After the ZIP is written, Windows file clipboard is populated with the actual ZIP file reference, so the user can paste it directly into an external AI chat attachment area (for example, Ctrl+V). The ZIP is never uploaded by MARGYN; the user controls when and where to paste it.

## Import

Lesson import reads clipboard text, applies basic Markdown integrity checks, previews the response for confirmation, and creates a normal `ai_results` Lesson row associated with the active PDF and page. Existing Lesson rendering and editing are reused. The Reader Player is now a separate imported-audio player: it exports an audio-lesson ZIP and imports one generated audio file per project page. See `PLAYER_AUDIO_WORKFLOW.md`.

Quiz import accepts MARGYN-native JSON arrays / `{ "questions": [...] }` and a conservative numbered-Markdown MCQ format. JSON mapping recognizes native `question`, `correctIndex`, and `answerTrue` fields as well as `prompt`, `correct`, and `tf` aliases. It validates question text, supported native type/format/difficulty, the active explanation requirement, exactly four distinct MCQ options and exactly one valid zero-based correct-answer index, explicit true/false values, and open-question model answers. Markdown MCQs accept A–D options using `A)`, `A.`, `A:` or `(A)` labels, and explicit English or Persian answer labels. Explanations are required only when the active Quiz settings require them. It refuses the whole import when any question is ambiguous or invalid, previews the validated set, then persists through an atomic `createResultWithQuestions` transaction.

## Storage and safety

Export-session associations for Lesson and Quiz are stored locally in the application profile (never sent to a provider) and survive application restarts. Sessions older than seven days are ignored. If the active document changes, or the current page is outside the exported selection, MARGYN refuses to import into the wrong document/page. The selected page list and active prompt/settings snapshot survive restarts with the pending session. A session is cleared after a successful import.

Imported content uses MARGYN's existing AI persistence policy and tables. No new database table or schema migration is introduced. Clipboard text is treated as data and never executed. ZIP entry names reject empty, dot, dot-dot, and unsafe path segments. Bridge ZIPs are bounded to 850 entries, 12 MB per entry, and 24 MB total. Duplicate paths, unsafe path segments and malformed base64 image payloads are rejected.

## Current limitations

- Page export supports the active page, selected page ranges/lists, and all pages. Very large scans can still hit the ZIP size limit; split them into smaller ranges if needed.
- Each selected page is included as a rendered image with its selectable text. Embedded PDF figures are not yet extracted as separate image files; diagrams remain visible in the rendered page images. Scanned pages are included as images, but no OCR engine is bundled, so text extraction from scans requires the external AI to use vision/OCR.
- Markdown Quiz import supports numbered four-option MCQs with Latin A–D or Persian الف/ب/ج/د option labels and an explicit answer label. It intentionally rejects unsupported or ambiguous layouts instead of guessing. A field-by-field correction editor is not yet implemented.
- Import confirmation currently uses the desktop confirmation surface (`window.confirm`). Quiz preview shows the first 12 validated questions, options, correct answers and explanations, but a field-by-field correction editor is not provided.
- Imported Lessons use the existing Markdown renderer. The Reader Player no longer converts lesson text to speech; it only plays audio files imported for the current project/page. Player audio storage is separate from the AI database and is covered by app backup/restore.
- Direct file-clipboard transfer is currently implemented for Windows desktop. Third-party AI websites may vary in whether their chat composer accepts pasted file attachments; if a site does not, the persistent ZIP remains in the MARGYN application profile and can be attached through that site’s file picker.
