# MARGYN Player Audio — Discipline-Adaptive Teaching Update

## Why this follow-up was needed
The prior audio prompt had a strong concept-first structure, but its detailed subject guidance was concentrated on mathematics and programming. Its blanket selected-language restriction could also suppress English examples in an English lesson when Persian was selected as the explanation language.

## Changes
- Added explicit discipline inference and adaptive teaching guidance for language learning/linguistics; biology, medicine and life sciences; physics, chemistry and natural sciences; computer science, operating systems and engineering; history, civics and social sciences; geography and environmental studies; economics, business, accounting and law; literature, philosophy and arts; laboratory/clinical/practical procedures; and mixed or unfamiliar subjects.
- Made the list adaptive rather than mandatory: the AI must use only the method relevant to the actual page and must not force a math/code template onto unrelated material.
- Distinguished explanatory language from the language being learned. Explanatory narration remains in the selected Lesson language, while exact target-language words, phrases, grammar forms, pronunciation contrasts and short example sentences that are themselves being taught must be retained and spoken accurately, then explained in the selected language.
- Explicitly gave this narrow language-learning exception precedence over inherited blanket no-code-switching instructions. Casual foreign filler and unnecessary code-switching remain prohibited.
- Updated machine-readable generation context with discipline-adaptive and target-language-example flags.
- Updated workflow documentation and regression tests. The ordinary Lesson template, stored lesson settings, page selection, audio output format, voice, storage, import, playback and Electron IPC flows remain unchanged.

## Verification
- Focused Player Audio tests: **7 passed, 0 failed**.
- Direct JavaScript regression suite (`node --test tests/*.test.js`): **370 passed, 3 failed, 373 total**. The three failures are existing unrelated assertions: AI Assistant tab responsive width, orange solid-fill contrast, and orange light-theme accent text contrast.
- The repository's `node scripts/run-tests.js` wrapper could not run because `esbuild` is not installed in this environment. The direct JavaScript test runner did execute all `*.test.js` tests.
- TypeScript syntax transpilation for `TextToSpeechControl.tsx` using the globally installed TypeScript compiler API: **passed with zero syntax diagnostics**.
- No dependency-backed full typecheck, Next.js production build, live Electron run, or external AI audio-generation test is claimed.

## Expected behavior
A Persian explanation of an English lesson will still speak the English learning examples accurately. A biology page will be taught through structures, functions and mechanisms; an operating-systems page through components, layers and system behavior; and a history page through context, chronology, causes, evidence and consequences. Mathematics and code remain conceptual and are not read symbol-by-symbol or line-by-line.
