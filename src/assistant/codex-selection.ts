import { z } from "zod";
import { codexLink, type CodexLink, type Snapshot } from "./contracts";
import { credentialText } from "../shared/credential-text";

const cleanName = z
  .string()
  .min(1)
  .max(48)
  .refine((v) => v === v.trim() && !credentialText(v) && !/[\p{Cc}\p{Cf}]/u.test(v));
const projectLink = codexLink.extend({ name: cleanName });
export type Selection = z.infer<typeof projectLink>;
type Projects = Snapshot["brief"]["projects"];
const normal = (s: string) => s.normalize("NFKC").trim().toLowerCase();
export function matchesProject(projects: Projects, entry: Selection) {
  const matches = projects.filter((p) => normal(p.name) === normal(entry.name));
  return (
    matches.length === 1 &&
    matches[0].name === entry.name &&
    matches[0].key === entry.project &&
    !matches[0].parked
  );
}
const oldList = z.object({ version: z.literal(1), targets: z.array(z.unknown()).min(1).max(500) });
const oldTarget = z.object({
  hostId: z.literal("local"),
  projectName: cleanName,
  threadId: z.string(),
  threadTitle: z.string(),
  cwd: z.string(),
});

// Parse on the host's screen. Never forward the source document, old IDs for
// tracker projects, unselected rows, instructions, or paths to programs.
export function matchSelection(value: unknown, projects: Projects) {
  const { targets } = oldList.parse(value);
  const ids = new Map<string, number>();
  for (const target of targets) {
    const id = (target as { threadId?: unknown } | null)?.threadId;
    if (typeof id === "string") ids.set(id, (ids.get(id) ?? 0) + 1);
  }
  const entries: Selection[] = [];
  for (const raw of targets) {
    const parsed = oldTarget.safeParse(raw);
    if (!parsed.success) continue;
    const t = parsed.data;
    const p = projects.find((p) => p.name === t.projectName);
    if (!p || ids.get(t.threadId) !== 1) continue;
    const result = projectLink.safeParse({
      name: p.name,
      project: p.key,
      thread: t.threadId,
      title: t.threadTitle,
      cwd: t.cwd,
    });
    if (
      result.success &&
      t.threadTitle === result.data.title &&
      t.cwd === result.data.cwd &&
      matchesProject(projects, result.data)
    )
      entries.push(result.data);
  }
  return { entries, skipped: targets.length - entries.length };
}
export function fits(links: CodexLink[]) {
  const seen = new Set<string>(),
    count = new Map<string, number>();
  if (links.length > 64) return false;
  return links.every((l) => {
    if (seen.has(l.thread)) return false;
    seen.add(l.thread);
    count.set(l.project, (count.get(l.project) ?? 0) + 1);
    return count.get(l.project)! <= 12;
  });
}
export const batchRequest = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("verify"),
    revision: z.int().nonnegative(),
    links: z.array(projectLink).min(1).max(64),
  }),
  z.strictObject({ type: z.literal("save"), ticket: z.uuid() }),
  z.strictObject({ type: z.literal("remove"), revision: z.int().nonnegative(), ticket: z.uuid() }),
]);
export type LinkReview = { matched: string[]; already: number; ticket?: string };
export type BatchInfo = { mode: "open" | "closed" | "conflict"; count: number; remove?: string };
