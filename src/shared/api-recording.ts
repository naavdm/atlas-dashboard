// The recorder has its own explicit connection target. Connecting a JSON
// export never opens the recorder, and vice versa.
export const apiReaders = ["openai", "anthropic", "gemini", "openrouterFile"] as const;
export type ApiReader = (typeof apiReaders)[number];
export function isApiReader(value: string): value is ApiReader {
  return apiReaders.some((source) => source === value);
}
export function recorderName(reader: ApiReader) {
  return reader === "openrouterFile" ? "openrouter" : reader;
}
export function recordingFile(reader: ApiReader) {
  return recorderName(reader) + ".sqlite";
}
export const recordingLimit = 50_000;
export const visibleRecordingLimit = 10_000;
