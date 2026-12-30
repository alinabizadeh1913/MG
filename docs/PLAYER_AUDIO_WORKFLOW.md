# Player Audio Lesson workflow (v10.2.3)

The Reader Player plays imported audio files only. It does not read clipboard text, invoke Web Speech, download voice models, or execute ONNX inference.

## Runtime behaviour

- **Electron development (`npm run desktop`) and installed Windows/macOS builds:** audio is stored in the dedicated `userData/project-audio/<project-hash>/page-XXXX.ext` tree. Electron's main process owns the native file chooser, Windows file-clipboard import, page storage and streamed playback protocol. ZIP export is saved in `userData/ai-bridge/player-audio.zip` and the file reference is copied to the operating-system file clipboard when supported.
- **Browser-only Next.js development (`npm run dev`):** audio import uses a browser file picker and page audio is stored in IndexedDB under the local development origin. Playback uses a Blob URL. ZIP export creates a standards-compliant archive in the browser and downloads it, because a normal browser cannot write a Windows Explorer file reference to the operating-system file clipboard. Browser-only development data is separate from the installed desktop application's `userData` folder.
- **Development bridge mismatch:** if the renderer is newer than the running Electron main/preload process, the Player falls back to browser ZIP download rather than showing `Invalid AI Bridge package type`. Restart the Electron development process after changing `electron/main.js` or `electron/preload.js` so the latest IPC handlers are loaded.

## Export a lesson package

- `Ctrl+U` exports the active PDF page as a ZIP.
- The ZIP includes the rendered page image, extracted page text, the fixed built-in `Adaptive Private Mentor` prompt with learner settings rendered into it, and audio-specific teaching/output instructions.
- Electron desktop builds use the dedicated `ai:bridge-save-player-audio-package` IPC route. The renderer does not pass a generic package type, so older `lesson`/`quiz` allow-lists cannot reject Player audio.
- The audio adaptation is concept-first teaching, not a spoken transcription. It requires the model to identify the page's central idea and teach the one to three most important concepts, with a mature university-professor delivery rather than childish or theatrical narration.
- The teaching method is discipline-adaptive rather than mathematics/programming-only. The prompt asks the model to infer the actual subject from the selected page and adapt its explanation for languages, life sciences, natural sciences, computer science/operating systems, history and social sciences, geography, economics/business/law, literature/arts, practical procedures, or mixed subjects. It must not force irrelevant subject-specific techniques onto a page.
- The selected Lesson language controls explanatory narration, but language-learning examples are an explicit exception: exact target-language words, phrases, grammar forms and short sentences that are themselves being taught may be spoken accurately and then explained in the selected language. This prevents a Persian explanation of an English lesson from suppressing the English examples.
- This exception has explicit precedence over inherited blanket no-code-switching rules only for exact target-language content that is itself being taught. It does not permit casual foreign-language filler or unnecessary switching in the explanation.
- Formulas are explained by meaning, relationships, assumptions and consequential calculation steps; symbol-by-symbol formula reading is prohibited. Code is explained by purpose and logical structure; line-by-line code narration and spelling identifiers are prohibited. Persian audio must not speak English terminology, acronyms, variable names or code; it explains their meaning in fluent Persian.
- Per-page duration is guided by the selected Lesson response length (short 45–75 seconds, medium 75–120 seconds, long 120–180 seconds). Dense pages may run slightly longer only to preserve an essential idea; repetition and verbatim reading must not be used to fill time.
- The external AI's only final deliverable must be one playable audio file. MP3 is preferred; M4A/AAC or Ogg Opus are acceptable alternatives.

## Import and play

- Use **Import audio** to choose a file. Electron desktop builds use the native file dialog; browser-only development uses the browser's file picker.
- On Windows desktop, copy exactly one audio file in File Explorer and press `Ctrl+Shift+U`. Browser development attempts the asynchronous Clipboard API when the browser exposes a readable audio item; otherwise, use the file picker.
- Supported extensions: `.mp3`, `.m4a`, `.mp4`, `.aac`, `.wav`, `.ogg`, `.opus`, `.flac`, and `.webm` (up to 100 MB).
- A project/page may have exactly one imported voice track. A second import is rejected; it never replaces the existing track.
- Desktop tracks are stored separately from the AI database and participate in app backup/restore and Reset Data. Browser-only development tracks are isolated by project/page in IndexedDB for the development browser profile.

## Shortcuts

The default shortcuts are editable in Settings:

| Action | Default |
| --- | --- |
| Export Player Audio Lesson ZIP | `Ctrl+U` |
| Import Player Audio from Clipboard | `Ctrl+Shift+U` |

## Playback reliability and performance (v10.2.1)

- Desktop audio playback uses the `margyn-audio://` Electron protocol. The renderer receives a short-lived random capability URL, not a local filesystem path or a full audio-file byte array.
- The protocol streams the stored file from disk and supports HTTP-style single byte ranges (`Range`, `206 Partial Content`, `416 Range Not Satisfiable`). This keeps initial playback startup lightweight and makes seeking work without copying the entire file into renderer memory.
- Playback progress is synchronised from the live `HTMLAudioElement.currentTime` through an animation-frame loop while playing, with native media events as additional sync points. The loop is stopped on pause, end, page change and unmount.
- Seek buttons move exactly 10 seconds relative to the media element's actual current time. The scrubber waits for metadata and protects drag updates from competing time-update events.
- Playback speed is applied directly to `HTMLAudioElement.playbackRate` and updates live (0.5× to 2×). Pitch preservation is enabled where Chromium supports it. Volume is applied directly to the media element and updates live.
- At the `ended` event, both the media element's real `currentTime` and the displayed progress are reset to zero.
- Production Content Security Policy explicitly allows only the `margyn-audio:` scheme for the streamed media source; the protocol token expires after 7 days and the main process caps the active token set.
