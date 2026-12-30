# Text-to-Speech (TTS) — ONNX Integration

MARGYN now includes a clipboard-to-TTS workflow and a custom audio player.
The ONNX model is intentionally not bundled or simulated in this release.

## Current behavior

1. The floating speaker action reads the current clipboard using the browser
   Clipboard API (`navigator.clipboard.readText()`).
2. The captured text is stored only in the `TextToSpeechControl` component's
   React state. It is not rendered, persisted, logged, or sent to a remote API.
3. The text is passed to `synthesizeSpeech()` in `src/lib/tts/engine.ts`.
4. Until an engine is registered, synthesis returns a clear "model not
   connected" error and the player remains available in its waiting state.
5. The player is already wired to an HTML audio element and supports play,
   pause, resume, stop, seeking, and duration/progress updates whenever a
   generated audio Blob is available.

## ONNX connection point

Implement a `TtsEngine` adapter around the project's ONNX Runtime session and
register it during renderer initialization:

```ts
import { registerTtsEngine } from "@/lib/tts/engine";

registerTtsEngine({
  async synthesize(text, { signal } = {}) {
    // 1. Tokenize `text` with the model's matching tokenizer.
    // 2. Run the ONNX inference session with the required model inputs.
    // 3. Decode the model output into PCM samples.
    // 4. Encode the samples as a playable WAV/MP3/WebM Blob.
    // 5. Respect `signal` during long-running inference where supported.
    return audioBlob;
  },
});
```

Replace the illustrative `audioBlob` return above with the real Blob produced
by the model decoder. Keep model files, tokenizer assets, sample rate, speaker
conditioning, and voice configuration local to the application. Do not send
clipboard text to a cloud provider.

## Important integration requirements

- The ONNX model and its tokenizer/voice assets must be version-compatible.
- Preserve the model's intended voice and voice-conditioning parameters.
- Prefer a worker for inference if the model is large or CPU-intensive, so the
  reader UI remains responsive.
- Abort superseded synthesis jobs and release generated object URLs.
- Do not persist clipboard text unless the user explicitly requests a saved
  reading history in a separate feature.
- Keep the engine registration explicit; do not silently fall back to
  `window.speechSynthesis`, since that would use a different voice from the
  bundled model.


## Built-in voice fallback

When no ONNX engine has been registered, the Text Reader can use the browser/Electron built-in speech synthesis voice. This fallback does not create or store an audio file. Play, pause, stop and approximate seeking operate through the system speech service. Duration and progress are estimates because the browser speech API does not expose a reliable media timeline. The ONNX engine remains preferred whenever registered.
