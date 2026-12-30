# MARGYN Player Audio — Conceptual Teaching Prompt Correction

## Problem
The previous audio export instructions mixed ordinary visual Lesson formatting with overly exhaustive narration requirements. They asked the external AI to cover every item and pronounce mathematical notation, while the Persian-specific block directed it to verbalize every operator, variable, unit and formula component. The package could therefore produce long, line-by-line narration instead of teaching the underlying concepts.

## Correction
- Reworked both `EXTERNAL_AI_INSTRUCTIONS.md` content and `PROMPTS/SPECIALIZED_MASTER_PROMPT.md` generation in `src/components/reader/TextToSpeechControl.tsx`.
- The prompt now requires silent page analysis before scripting: central idea, one to three core concepts, relationships, reasoning, useful example/result, and materially important assumptions or exceptions.
- Formula narration is conceptual: explain meanings, relationships, conditions and consequential reasoning. Symbol-by-symbol reading, spelling variable letters, and routine arithmetic narration are prohibited.
- Code narration is conceptual: explain purpose, logical blocks, data relationships and outcomes. Reading identifiers, comments, punctuation or code lines is prohibited.
- Persian narration avoids English terms, acronyms, variable names, letter names and code; foreign technical concepts must be explained in natural Persian without awkward literal translation.
- Mature university-professor tone is required; childish phrasing, repeated greetings, generic motivation and filler are forbidden.
- Per-page length is guided by the Lesson response length: short 45–75 seconds, medium 75–120 seconds, long 120–180 seconds. Density may justify a small extension, but source recitation and repetition may not be used to fill time.
- The audio prompt explicitly overrides inherited visual formatting rules such as numbered sections, emojis, Pro-Tip labels and exhaustive line coverage. The ordinary Lesson template itself is not changed.
- `audio_output_requirements.json` now includes machine-readable pedagogy flags for conceptual teaching, no line-by-line narration, no code readout, no symbol-by-symbol formula readout and per-page duration targets.

## Preservation
- Lesson settings, source-page selection, PDF page images/text, one-recording-per-page behaviour, file naming, audio codec preferences, voice constraints and ZIP delivery contract remain intact.
- No runtime TTS engine, playback, import, storage or Electron IPC behaviour was changed.

## Verification
- Targeted Player audio workflow, release workflow, IPC and playback tests: **18 passed, 0 failed**.
- Full direct JavaScript suite: **366 passed, 3 failed**. The same three failures were reproduced byte-for-byte on the unchanged source archive: one existing responsive AI-tab width assertion and two existing orange-accent contrast assertions.
- TypeScript 5.8.3 `transpileModule` syntax check for `TextToSpeechControl.tsx`: **passed with zero syntax diagnostics**.
- Full dependency-backed typecheck/build was not run because this archive does not include `node_modules`; no successful full typecheck or production build is claimed.
