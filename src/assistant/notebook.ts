import { z } from "zod";
import { LocalError, digest } from "../files";
import { plannerCommand, type Planner, type PlannerCommand } from "../shared/planner";
import { safe, type Brief } from "./context";
import type { Book, Command } from "./contracts";

export type NotebookStore = { get(): Promise<Planner>; command(c: PlannerCommand): Promise<Planner> };
type Copy = Extract<Command, { type: "copyDecision" }>;
const request = z.strictObject({
  project: z.uuid(),
  name: z.string().min(1).max(48),
  from: z.enum(["conversation", "notebook"]),
  offset: z.int().min(0).max(20000),
});
const stale = () => new LocalError(409, "The project or decision changed. Refresh and review it again.");
type Candidate = { id: string; at: number; title: string; text: string; attached: boolean };
const pageSize = 6;
function source(b: Book, p: Planner, q: Omit<z.infer<typeof request>, "offset">) {
  const fromChat = q.from === "conversation";
  // Look up only explicit decisions. Ordinary notes, clips, attachments and
  // agent messages stay outside both the list and the copy operation.
  const rows = fromChat
    ? b.lines
        .filter((l) => l.kind === "decision" && l.project === q.project)
        .map((l) => ({
          id: l.id,
          at: l.at,
          title: l.text
            .trim()
            .replace(/\s+/gu, " ")
            .slice(0, 100)
            .replace(/[\uD800-\uDBFF]$/, ""),
          text: l.text,
          attached: !!l.frame,
        }))
    : p.notes
        .filter((n) => n.data.decision && n.data.project === q.name)
        .map((n) => ({
          id: n.data.id,
          at: Date.parse(n.modified),
          title: n.data.title,
          text: n.data.body,
          attached: false,
        }));
  const valid = (r: Candidate) => {
    const text = r.title + "\n" + r.text;
    return (
      !!r.title &&
      text.length <= 5920 &&
      safe(text) === text &&
      !/[\p{Cf}\uD800-\uDFFF\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(text) &&
      !text.includes("[private content omitted]") &&
      Number.isFinite(new Date(r.at).valueOf())
    );
  };
  const used = new Set(fromChat ? p.notes.map((n) => n.data.id) : b.lines.map((l) => l.id));
  const ids = new Set<string>(),
    repeated = new Set<string>();
  for (const r of rows) {
    if (ids.has(r.id)) repeated.add(r.id);
    ids.add(r.id);
  }
  const free = rows.filter((r) => !used.has(r.id));
  const ready = free.filter((r) => !repeated.has(r.id) && valid(r));
  return { ready, conflict: rows.length - free.length, skipped: free.length - ready.length };
}
function preview(r: Candidate, p: Planner, q: Omit<z.infer<typeof request>, "offset">) {
  const { id, title, at, text, attached } = r;
  const body =
    (q.from === "conversation" ? "Atlas decision" : "Project notebook") +
    " · " +
    new Date(at).toISOString().slice(0, 10) +
    " UTC\n\n" +
    (q.from === "conversation" ? text : title + (text ? "\n\n" + text : ""));
  const proof = digest([q.project, q.name, q.from, id, at, title, body, attached, p.revision]);
  return { id, title, body, at, attached, proof };
}
function verify(q: { project: string; name: string }, brief: Brief) {
  if (!brief.projects.some((p) => p.key === q.project && p.name === q.name)) throw stale();
}
export async function decisions(input: unknown, b: Book, brief: Brief, get?: () => NotebookStore) {
  const parsed = request.safeParse(input);
  if (!parsed.success) throw new LocalError(400, "Choose one saved project.");
  const q = parsed.data;
  verify(q, brief);
  const store = get?.();
  if (!store) throw stale();
  const p = await store.get();
  if (store !== get?.()) throw stale();
  const { ready, conflict, skipped } = source(b, p, q);
  ready.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
  return {
    count: ready.length,
    skipped,
    conflict,
    rows: ready.slice(q.offset, q.offset + pageSize).map((r) => preview(r, p, q)),
    pageSize,
  };
}
export type DecisionPage = Awaited<ReturnType<typeof decisions>>;
export async function copyDecision(c: Copy, b: Book, brief: Brief, id: string, get?: () => NotebookStore) {
  verify(c, brief);
  const store = get?.();
  if (!store) throw stale();
  const p = await store.get();
  const selected = source(b, p, c).ready.find((r) => r.id === c.entry);
  if (!selected || store !== get?.()) throw stale();
  const row = preview(selected, p, c);
  if (row.proof !== c.proof) throw stale();
  // One identity in both stores. Never update an existing record, even if
  // the previously copied decision has since been edited or moved elsewhere.
  if (c.from === "notebook") {
    b.lines.push({ id: row.id, project: c.project, kind: "decision", at: Date.now(), text: row.body });
    return;
  }
  const data = {
    id: row.id,
    title: row.title,
    body: row.body,
    decision: true,
    pinned: false,
    color: "ocean",
    project: c.name,
  };
  const cmd = plannerCommand.safeParse({
    requestId: id,
    expectedRevision: p.revision,
    change: { action: "notes", projectId: c.project, data },
  });
  if (!cmd.success) throw stale();
  const saved = await store.command(cmd.data);
  if (
    store !== get?.() ||
    !saved.notes.some(
      ({ data: n }) =>
        n.id === row.id && n.project === c.name && n.decision && n.body === row.body && n.title === row.title,
    )
  )
    throw stale();
}
