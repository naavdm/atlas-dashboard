import { z } from "zod";
import { safe } from "./context";
import type { Book, Line } from "./contracts";

// A call can cover several projects. Only its selected project's words are
// eligible to resume. Never keep a second copy after an entry is forgotten.
export const sessionQuery = z.strictObject({
  project: z.string().max(64),
  before: z.uuid().optional(),
  imported: z.boolean().optional(),
});
export const continuation = z.strictObject({ anchor: z.uuid(), revision: z.int().nonnegative() });
export type Continuation = z.infer<typeof continuation>;
const excerpt = (line: Line) => {
  const text = safe(line.text);
  return {
    role: line.kind === "user" || line.archive?.role === "user" ? ("user" as const) : ("atlas" as const),
    text: text.length <= 320 ? text : text.slice(0, 319) + "…",
  };
};
export type SavedCall = {
  anchor: string;
  project: string;
  at: number;
  count: number;
  partial: boolean;
  imported?: { available: number; coverage: "saved_from_start" | "partial" | "legacy_tail" };
  words: ReturnType<typeof excerpt>[];
  decision?: string;
  visual?: Pick<Line, "frame" | "text">;
};
export type CallPage = { items: SavedCall[]; before?: string; revision: number };
// Select just the requested group(s) before copying or redacting speech.
// Journal position remains stable across identical timestamps and clock changes.
function index(
  b: Book,
  project: string | undefined,
  open: (id: string) => boolean,
  filter: { before?: string; only?: string },
): CallPage | undefined {
  const seen = new Set<string>(),
    selected = new Map<string, SavedCall>();
  let found = !filter.before,
    before: string | undefined;
  for (let i = b.lines.length - 1; i >= 0; i--) {
    const l = b.lines[i];
    if (
      !l.call ||
      !(l.kind === "user" || l.kind === "atlas") ||
      (project !== undefined && l.project !== project) ||
      open(l.call)
    )
      continue;
    const key = l.call + "|" + l.project;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!found) {
      if (l.id === filter.before) found = true;
      continue;
    }
    if (filter.only && l.id !== filter.only) continue;
    if (selected.size === 8) {
      before = Array.from(selected.values())[7].anchor;
      break;
    }
    selected.set(key, { anchor: l.id, at: l.at, project: l.project, count: 0, partial: false, words: [] });
    if (filter.only) break;
  }
  if (!found) return;
  for (let i = b.lines.length - 1; i >= 0; i--) {
    const l = b.lines[i],
      call = l.call ?? l.originCall;
    if (!call) continue;
    const group = selected.get(call + "|" + l.project);
    if (!group) continue;
    if (l.kind === "decision" && !group.decision) group.decision = safe(l.text).slice(0, 320);
    if ((l.kind === "visual" || l.kind === "decision") && l.frame && !group.visual)
      group.visual = {
        text: l.kind === "decision" ? "Decision view" : safe(l.text).slice(0, 160),
        frame: l.frame,
      };
    if (!l.call || !(l.kind === "user" || l.kind === "atlas")) continue;
    group.count++;
    if (group.words.length < 6) group.words.unshift(excerpt(l));
    if (group.count > 6 || l.text.length > 320) group.partial = true;
  }
  return { items: [...selected.values()], revision: b.revision, before };
}
// Imported files are never live session IDs. Compute cards only when requested,
// so deleting an excerpt also deletes it from future continuation context.
function archiveIndex(
  b: Book,
  project: string | undefined,
  filter: { before?: string; only?: string },
): CallPage | undefined {
  const groups = new Map<string, Line[]>();
  for (const row of b.lines) {
    if (!row.archive || (project !== undefined && row.project !== project)) continue;
    const key = row.project + "|" + row.archive.group;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  const all = Array.from(groups.values(), (rows) => {
    rows.sort((a, b) => a.archive!.line - b.archive!.line);
    return { rows, last: rows[rows.length - 1] };
  }).sort((a, b) => b.last.at - a.last.at || a.last.id.localeCompare(b.last.id));
  const start = filter.before ? all.findIndex((g) => g.last.id === filter.before) + 1 : 0;
  if (filter.before && !start) return;
  const slice = filter.only ? all.filter((g) => g.last.id === filter.only) : all.slice(start, start + 8);
  const items = slice.map(({ rows, last }) => ({
    project: last.project,
    anchor: last.id,
    at: last.at,
    count: rows.length,
    partial: true,
    words: rows.slice(-6).map(excerpt),
    imported: { available: last.archive!.total, coverage: last.archive!.coverage },
  }));
  return {
    revision: b.revision,
    items,
    before: !filter.only && start + 8 < all.length ? items.at(-1)?.anchor : undefined,
  };
}
export function savedCalls(b: Book, q: z.infer<typeof sessionQuery>, open: (id: string) => boolean) {
  if (q.imported) return archiveIndex(b, q.project || undefined, { before: q.before });
  return index(b, q.project || undefined, open, { before: q.before });
}
export function resumeCall(b: Book, selection: Continuation, project: string, active: string) {
  if (!b.settings.share || !b.settings.shareMemory || b.revision !== selection.revision) return;
  const archived = b.lines.some((l) => l.id === selection.anchor && l.project === project && !!l.archive);
  const item = (
    archived
      ? archiveIndex(b, project, { only: selection.anchor })
      : index(b, project, (id) => id === active, { only: selection.anchor })
  )?.items[0];
  if (item)
    return {
      recordedAt: new Date(item.at).toISOString(),
      partial: item.partial,
      excerpts: item.words,
      ...(archived ? { source: "Owner-selected import, incomplete and unverified" } : {}),
    };
}
export type ResumeContext = NonNullable<ReturnType<typeof resumeCall>>;
