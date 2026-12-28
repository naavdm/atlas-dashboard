import type { Frame, Visual } from "./contracts";

export type Passage = NonNullable<Frame["passage"]>;
const split = (text: string, n: number) =>
  n > 0 && n < text.length && /[\ud800-\udbff]/.test(text[n - 1]) && /[\udc00-\udfff]/.test(text[n]);

// Undefined means no search. Null is an explicit miss. Never replace a miss
// with an unrelated excerpt from the start of the document.
export function validPassage(item: Visual | undefined, part: Frame["passage"]) {
  if (part === undefined) return true;
  if (item?.kind !== "document") return false;
  if (part === null) return true;
  const { start, end } = part;
  return (
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    end <= item.content.length &&
    end > start &&
    end - start <= 512 &&
    !split(item.content, start) &&
    !split(item.content, end) &&
    !!item.content.slice(start, end).trim()
  );
}

export function passages(text: string, phrase: string): Passage[] {
  const words = phrase.trim().split(/\s+/u);
  if (!words[0] || phrase.length > 120 || text.length > 24000) return [];
  // Only literal words and the separator below can enter the expression.
  // Non-overlapping matches retain UTF-16 offsets in the original text.
  const source = words.map((w) => w.replace(/[.*+?^\x24{}()|[\]\\]/g, "\\$&")).join("\\s+");
  const out: Passage[] = [];
  for (const hit of text.matchAll(new RegExp(source, "giu"))) {
    if (hit[0].length <= 512) out.push({ start: hit.index, end: hit.index + hit[0].length });
  }
  return out;
}

export function locate(item: Visual | undefined, phrase: string, index = 0): Frame["passage"] {
  if (item?.kind !== "document" || !phrase.trim()) return undefined;
  return passages(item.content, phrase)[index] ?? null;
}

export function selectedText(item: Visual | undefined, part: Frame["passage"]) {
  return item && part && validPassage(item, part)
    ? item.content.slice(part.start, part.end).replace(/\s+/gu, " ")
    : "";
}

export function excerpt(item: Visual, part: Frame["passage"]) {
  if (part === null) throw Error("No matching passage. Adjust the search or remove the unmatched document.");
  if (!validPassage(item, part)) throw Error("Select the passage again.");
  const text = item.content;
  if (!part) {
    const end = split(text, 2180) ? 2179 : 2180;
    return text.length > 2200 ? text.slice(0, end) + "… [excerpt]" : text;
  }
  // Limit context to the lines touched by the selection. Show the exact
  // match separately so the model need not guess the owner's point of focus.
  const { start, end } = part;
  const limit = Math.floor((720 - (end - start)) / 2);
  const next = text.indexOf("\n", end);
  let a = Math.max(text.lastIndexOf("\n", start - 1) + 1, start - limit);
  let b = Math.min(next < 0 ? text.length : next, end + limit);
  if (split(text, a)) a++;
  if (split(text, b)) b--;
  return (
    "Focus · " +
    text.slice(start, end) +
    "\n" +
    (a > 0 && text[a - 1] !== "\n" ? "…" : "") +
    text.slice(a, b) +
    (b < text.length && text[b] !== "\n" ? "…" : "")
  );
}
