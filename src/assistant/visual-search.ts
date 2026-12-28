import { locate } from "./passages";
import { z } from "zod";
import { freshFrame, type Frame, type Visual, type Line } from "./contracts";

export const visualKinds = {
  image: "Screenshots and images",
  document: "Documents",
  concept: "Concepts",
  plan: "Roadmaps",
  progress: "Progress charts",
} as const;
type Kind = Visual["kind"];
type Views = Record<string, Frame>;
const words = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .match(/[\p{L}\p{N}]+/gu) ?? [];
const normal = (s: string) => words(s).join(" ");
const key = (v: Visual) => v.kind + "|" + v.title.toLowerCase();
export function visualLabels(items: Visual[]) {
  const totals = new Map<string, number>(),
    sequence = new Map<string, number>(),
    labels = new Map<string, string>();
  for (const v of items) totals.set(key(v), (totals.get(key(v)) ?? 0) + 1);
  for (const v of items) {
    const n = (sequence.get(key(v)) ?? 0) + 1;
    sequence.set(key(v), n);
    labels.set(v.id, totals.get(key(v))! > 1 ? v.title + " · v" + n : v.title);
  }
  return labels;
}
// Only explicit visual entries update a saved view. An image question with
// a plain frame must not reset annotations, and undone pins stay gone.
export function latestViews(lines: Line[]) {
  const views: Views = {};
  for (const l of lines) if (l.kind === "visual" && l.frame) views[l.frame.asset] = l.frame;
  return views;
}
const localDay = (t: number) => {
  const d = new Date(t);
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
};
type Filter = { query?: string; kind?: Kind; from?: string; through?: string };
export function findVisuals(
  items: Visual[],
  views: Views,
  project: string,
  filter: Filter,
  includeBody = false,
) {
  const terms = words(filter.query ?? "");
  if (filter.query?.trim() && !terms.length) return [];
  return items
    .filter((v) => {
      if (v.project !== project || (filter.kind && v.kind !== filter.kind)) return false;
      if (
        (filter.from && localDay(v.at) < filter.from) ||
        (filter.through && localDay(v.at) > filter.through)
      )
        return false;
      if (!terms.length) return true;
      const haystack = normal(
        [
          v.title,
          ...(views[v.id]?.marks.map((m) => m.label) ?? []),
          ...(includeBody ? [v.content, ...v.steps.map((s) => s.title)] : []),
        ].join(" "),
      );
      return terms.every((t) => haystack.includes(t));
    })
    .reverse();
}

const search = z
  .strictObject({
    project: z.string().trim().min(1),
    query: z.string().trim().max(120).optional(),
    kind: z.enum(["image", "document", "plan", "concept", "progress"]).optional(),
    from: z.iso.date().optional(),
    through: z.iso.date().optional(),
    offset: z.int().min(0).max(511).optional(),
  })
  .refine((a) => !a.from || !a.through || a.from <= a.through);

// References live for one call. Resolving always requires the original project
// and the visual in the current snapshot, even after additions or deletion.
export class VisualPicks {
  private selected = new Map<string, string>();
  resolve(ref: unknown, items: Visual[], project: string) {
    if (typeof ref !== "string") return;
    const id = this.selected.get(ref);
    return items.find((v) => v.project === project && v.id === id);
  }
  search(args: unknown, items: Visual[], views: Views, project: string) {
    const parsed = search.safeParse(args);
    if (!parsed.success)
      return { error: "Use one project, short keywords and optional valid calendar dates." };
    const results = findVisuals(items, views, project, parsed.data);
    for (const [ref, id] of this.selected) if (!items.some((v) => v.id === id)) this.selected.delete(ref);
    const handles = new Map([...this.selected].map(([ref, id]) => [id, ref]));
    const start = parsed.data.offset ?? 0;
    return {
      source:
        "Saved visual metadata only. Newest first. Contents and pixels are unavailable. Use present with the exact reference.",
      total: results.length,
      nextOffset: start + 6 < results.length ? start + 6 : undefined,
      matches: results.slice(start, start + 6).map((v) => {
        let reference = handles.get(v.id);
        if (!reference) {
          do {
            reference = crypto.randomUUID().slice(0, 13);
          } while (this.selected.has(reference));
        }
        this.selected.set(reference, v.id);
        return {
          reference,
          title: v.title,
          kind: v.kind,
          day: localDay(v.at),
          savedAt: new Date(v.at).toISOString(),
          pins: views[v.id]?.marks.map((m) => m.label).slice(0, 12) ?? [],
        };
      }),
    };
  }
}

const names: Record<string, Kind> = {
  image: "image",
  picture: "image",
  screenshot: "image",
  photo: "image",
  document: "document",
  concept: "concept",
  diagram: "concept",
  flow: "concept",
  roadmap: "plan",
  chart: "progress",
};
export function documentRequest(q: string) {
  const match = q.trim().match(/^(?:please )?(find|show|compare) ["“]([^"”]{1,120})["”] in (.+)$/i);
  if (!match || !match[2].trim() || !/\bdocuments?\b/i.test(match[3])) return;
  return { phrase: match[2], target: match[3], compare: match[1].toLowerCase() === "compare" };
}
export function visualQuestion(q: string) {
  return (
    /^(?:(?:can|could|would) you |please )?(?:show|open|find|pull up|bring up|zoom|compare)\b/i.test(
      q.trim(),
    ) &&
    /\b(?:images?|pictures?|screenshots?|photos?|documents?|concepts?|flows?|visuals?|pins?|zoom|saved (?:charts?|roadmaps?|diagrams?))\b/i.test(
      q,
    )
  );
}
export function localVisual(
  q: string,
  project: { name: string; key: string },
  items: Visual[],
  views: Views,
): { message: string; frame?: Frame } {
  const focus = documentRequest(q);
  const text = normal(focus ? (focus.compare ? "compare " : "") + focus.target : q);
  const compare = /\bcompare\b/.test(text);
  const projectName = normal(project.name);
  const terms: string[] = [];
  const kinds = new Set<Kind>();
  const tokens = (" " + text + " ")
    .replace(" " + projectName + " ", " ")
    .trim()
    .split(" ");
  for (const t of tokens) {
    if (compare && ["two", "both", "2"].includes(t)) continue;
    const singular = t.replace(/s$/, "");
    if (Object.hasOwn(names, singular)) {
      kinds.add(names[singular]);
      continue;
    }
    if (
      /^(?:can|would|could|you|please|show|open|find|pull|up|bring|me|visuals?|pins?|zoom|to|on|in|into|at|top|bottom|left|right|for|from|of|my|a|the|latest|last|recent|most|previous|older|newest|first|oldest|saved|compare|project|progress)$/.test(
        t,
      )
    )
      continue;
    terms.push(t);
  }
  if (kinds.size > 1)
    return { message: "Choose a single visual type or select two items in Visual library." };
  const kind = [...kinds][0];
  const all = items.filter((v) => v.project === project.key);
  const query = terms.join(" ");
  const candidates = findVisuals(all, views, project.key, { query, kind });
  // A short title embedded in the question cannot override other search terms.
  const exact = candidates.filter((v) => query && normal(v.title) === query);
  const hits = exact.length && !compare ? exact : candidates;
  if (!hits.length)
    return {
      message:
        "I couldn’t match a saved visual in " +
        project.name +
        ". Try a title or a saved pin in Visual library.",
    };
  if (compare && (hits.length < 2 || hits[0].kind !== hits[1].kind))
    return {
      message: "I need two matching saved visuals of the same type. Open Visual library to choose them.",
    };
  const ranked = /\b(latest|last|recent|newest|first|oldest|previous|older)\b/.test(text);
  if (hits.length > (compare ? 2 : 1) && !ranked)
    return {
      message:
        hits.length +
        " saved visuals match. Specify the latest, previous or oldest version, or pick one in Visual library.",
    };
  const v = /\b(first|oldest)\b/.test(text)
    ? hits.at(-1)!
    : !compare && /\b(previous|older)\b/.test(text)
      ? hits[1]
      : hits[0];
  if (!v) return { message: "There isn’t a previous matching version." };
  const previous = views[v.id];
  const frame: Frame = { ...freshFrame(v.id), marks: previous?.marks ?? [], step: previous?.step };
  const pins = frame.marks.filter(
    (m) => normal(m.label) && (" " + text + " ").includes(" " + normal(m.label) + " "),
  );
  if (pins.length > 1) return { message: "More than one pin matches. Choose one by its full name." };
  const pin = pins[0];
  if (/\bpins?\b/.test(text) && !pin) return { message: "I couldn’t identify that saved pin." };
  if (pin) {
    frame.x = pin.x;
    frame.y = pin.y;
    frame.zoom = 2;
  } else if (/\bzoom\b/.test(text)) {
    frame.zoom = 2;
    frame.x = /\bleft\b/.test(text) ? 25 : /\bright\b/.test(text) ? 75 : 50;
    frame.y = /\btop\b/.test(text) ? 25 : /\bbottom\b/.test(text) ? 75 : 50;
  }
  const second = compare ? (v === hits[0] ? hits[1] : hits[0]) : undefined;
  if (focus) {
    if (v.kind !== "document") return { message: "Choose a saved document for a passage search." };
    frame.passage = locate(v, focus.phrase);
    frame.comparePassage = locate(second, focus.phrase);
  }
  const labels = visualLabels(all);
  return {
    frame: { ...frame, compare: second?.id },
    message: second
      ? "Comparing " + labels.get(v.id) + " and " + labels.get(second.id) + "."
      : "Showing " + labels.get(v.id) + ".",
  };
}
