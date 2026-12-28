import { z } from "zod";
import type { Line, Book } from "./contracts";
import { safe } from "./context";

const phrase = z
  .string()
  .trim()
  .max(120)
  .refine((q) => safe(q) === q && (!q || /[\p{L}\p{N}]/u.test(q)));
const scope = z.string().max(64);
export const categories = ["all", "decisions", "notes", "calls", "visuals", "messages"] as const;
export type Category = (typeof categories)[number];
export const memorySearch = z
  .strictObject({
    query: phrase,
    category: z.enum(categories),
    project: scope,
    before: z.uuid().optional(),
    around: z.uuid().optional(),
  })
  .refine((v) => !(v.around && v.before));
export const voiceMemory = z
  .strictObject({
    query: phrase,
    category: z.enum(["decisions", "notes", "calls", "messages", "all"]),
    project: scope,
  })
  .refine((v) => !!v.query || v.category === "decisions");
export type MemoryQuery = z.infer<typeof voiceMemory>;
export type SearchResult = { lines: Line[]; earlier: boolean; total: number; revision: number };
// Search an already validated local journal. No second index can outlive a forgotten entry.
const plain = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const terms = (q: string) => [...new Set(plain(q).split(" ").filter(Boolean))];
function categoryFor(l: Line): Category {
  if (l.archive) return "calls";
  if (l.kind === "decision") return "decisions";
  if (l.kind === "note" || l.kind === "import") return "notes";
  if (l.call) return "calls";
  if (l.kind === "visual") return "visuals";
  return "messages";
}
function contains(text: string, words: string[]) {
  if (!words.length) return true;
  const haystack = plain(text);
  return words.every((w) => haystack.includes(w));
}
export function localHistory(book: Book, input: z.infer<typeof memorySearch>): SearchResult | null {
  const { query, category, project, before, around } = input;
  const words = terms(query);
  const hits = book.lines.filter((l) => {
    if ((project && l.project !== project) || (category !== "all" && categoryFor(l) !== category))
      return false;
    return contains(l.frame ? [l.text, ...l.frame.marks.map((m) => m.label)].join(" ") : l.text, words);
  });
  const result = { total: hits.length, revision: book.revision };
  if (around) {
    const hit = hits.find((l) => l.id === around);
    if (!hit) return null;
    const topic = book.lines.filter(
      (l) => l.project === hit.project && l.archive?.group === hit.archive?.group,
    );
    if (hit.archive) topic.sort((a, b) => a.archive!.line - b.archive!.line);
    const center = topic.indexOf(hit);
    return { ...result, lines: topic.slice(Math.max(0, center - 3), center + 4), earlier: false };
  }
  const end = before ? hits.findIndex((l) => l.id === before) : hits.length;
  if (end < 0) return null;
  const start = Math.max(0, end - 25);
  return { ...result, lines: hits.slice(start, end), earlier: start > 0 };
}
// Find the original characters near the most specific search term, including accented text.
function excerpt(text: string, words: string[]) {
  if (text.length <= 320) return text;
  const term = words.reduce((a, b) => (a.length >= b.length ? a : b), "");
  let at = 0;
  if (term) {
    for (const word of text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)) {
      const i = plain(word[0]).indexOf(term);
      if (i >= 0) {
        at = word.index + i;
        break;
      }
    }
  }
  const start = Math.max(0, Math.min(text.length - 310, at - 100));
  return (start ? "…" : "") + text.slice(start, start + 310) + (start + 310 < text.length ? "…" : "");
}
export function callMemory(book: Book, input: MemoryQuery, current: string) {
  const words = terms(input.query);
  const matches: { savedAt: string; source: Category; text: string }[] = [];
  for (let i = book.lines.length - 1; i >= 0; i--) {
    const l = book.lines[i];
    if (l.project !== input.project || l.call === current || l.archive) continue;
    if (l.kind !== "decision" && l.kind !== "note" && l.kind !== "user" && l.kind !== "import") continue;
    // Previous calls imported from the original app are stored with their own speaker prefix.
    if (l.kind === "import" && !/^\d{4}-\d\d-\d\dT[0-9:.]+Z · You · imported excerpt · /u.test(l.text))
      continue;
    const source = categoryFor(l);
    if (input.category !== "all" && input.category !== source) continue;
    if (!contains(l.text, words) || safe(l.text) !== l.text) continue;
    if (matches.length === 4) return { matches, more: true };
    matches.push({ savedAt: new Date(l.at).toISOString(), source, text: excerpt(l.text, words) });
  }
  return { matches, more: false };
}

// An explicit search in chat is navigation. Never turn a private lookup into a paid text turn.
export function memoryIntent(text: string, projects: { name: string; key: string }[], selected: string) {
  const input = text.trim().replace(/[?.!]+$/u, "");
  const decisions =
    /^(?:what did (?:we|i) (?:decide|agree)|(?:find|search) (?:our |my )?decisions?) (?:on|about|for)\s+(.+)$/iu.exec(
      input,
    );
  const all = /^(?:find in|search) (?:my |our )?(?:history|memory)(?: for)?\s+(.+)$/iu.exec(input);
  const value = (decisions || all)?.[1]?.trim();
  if (!value) return;
  const parts = value.match(/^(.+) in (.+)$/iu);
  let project = selected,
    query = value;
  if (parts) {
    const hits = projects.filter((p) => p.name.toLowerCase() === parts[2].trim().toLowerCase());
    if (hits.length !== 1)
      return { error: "Choose the project first and search for just a few keywords." } as const;
    project = hits[0].key;
    query = parts[1].trim();
  }
  if (!phrase.safeParse(query).success)
    return { error: "Use up to 120 characters without secrets." } as const;
  return { query, category: decisions ? "decisions" : "all", project } as const;
}
