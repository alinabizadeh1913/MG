/**
 * MARGYN Text-to-Speech engine contract.
 *
 * ONNX integration point:
 * Register an implementation with registerTtsEngine() once the local ONNX
 * runtime, tokenizer, voice assets, and inference pipeline are bundled.
 * The engine must return playable audio as a Blob (or null when streaming is
 * implemented by a future player adapter).
 */

export interface TtsEngine {
  synthesize(text: string, options?: { signal?: AbortSignal }): Promise<Blob>;
}

let activeEngine: TtsEngine | null = null;

/** Register the ONNX-backed engine during renderer initialization. */
export function registerTtsEngine(engine: TtsEngine | null): void {
  activeEngine = engine;
}

/** True when a real speech engine has been registered. */
export function isTtsEngineReady(): boolean {
  return activeEngine !== null;
}

/**
 * Passes clipboard text to the configured engine.
 * Deliberately fails closed until an actual model is installed; no fake audio
 * or browser speech fallback is generated.
 */
export async function synthesizeSpeech(
  text: string,
  options?: { signal?: AbortSignal },
): Promise<Blob> {
  const normalized = text.trim();
  if (!normalized) throw new Error("There is no text to read.");
  if (!activeEngine) {
    throw new Error("The ONNX text-to-speech model is not connected yet.");
  }
  return activeEngine.synthesize(normalized, options);
}
