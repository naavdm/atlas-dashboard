import type { Reading } from "@shared/analytics";

// Keep the same visible fields as the free-text filter. Do not add prompt
// text, connection IDs, source paths or repository fingerprints.
export function searchLabel(r: Reading) {
  return [r.model, r.provider, r.agent, r.session, r.project, r.job, r.label, r.repository]
    .join(" ")
    .toLowerCase();
}

// Per immutable snapshot and field. Cache only the visible labels encountered
// during a search. Beyond the memory budget every value is still checked.
export function indexSearchLabels<T>(items: readonly T[], label: (item: T) => string) {
  const values: string[] = [];
  let remaining = 2_000_000;
  return (index: number) => {
    if (values[index] !== undefined) return values[index];
    const text = label(items[index]);
    if (index < 20_000 && text.length <= remaining) {
      values[index] = text;
      remaining -= text.length;
    }
    return text;
  };
}
