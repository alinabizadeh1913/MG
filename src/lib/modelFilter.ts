export type ModelFilter = "all" | "free" | "paid";
export const MODEL_FILTER_KEY = "margyn_model_filter_v1";

export function readModelFilter(): ModelFilter {
  try {
    const stored = globalThis.localStorage?.getItem(MODEL_FILTER_KEY);
    return stored === "free" || stored === "paid" ? stored : "all";
  } catch {
    return "all";
  }
}

export function writeModelFilter(value: ModelFilter): void {
  try { globalThis.localStorage?.setItem(MODEL_FILTER_KEY, value); } catch { /* storage unavailable */ }
}
