import { visibleLines } from "./note-file";
import { credentialText, credentialWarning } from "./credential-text";
import { setupTaskTitle } from "./setup-plan";
import { portableTask, type Todo } from "./todos";

export const listSize = 40000;
export const listLimit = 200;
const key = (t: string) => t.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
type Options = {
  project: string;
  existing: Pick<Todo, "title" | "project" | "completedAt">[];
  draft?: string[];
  setup?: boolean;
};
export function taskLines(raw: string, { project, existing, draft, setup }: Options) {
  if (raw.length > listSize) throw Error("Paste up to 40,000 characters at a time.");
  if (credentialText(raw) || credentialText(project)) throw Error(credentialWarning);
  const seen = new Set((draft ?? []).map(key));
  const destination = key(project);
  for (const item of existing)
    if (!item.completedAt && key(item.project) === destination) seen.add(key(item.title));
  let duplicates = 0,
    checked = 0,
    invalid = 0;
  const titles: string[] = [];
  for (const line of visibleLines(raw)) {
    const value = line.trim();
    if (!value || /^(?:#{1,6}\s|[>*_-]{3,}$|>)/.test(value)) continue;
    const unlisted = value.replace(/^(?:[-+*•‣–]|\d{1,9}[.)])(?:[ \t]+|$)/u, "");
    if (/^(?:\[[xX]\]|[☑☒✅✓✔])(?:\uFE0F)?(?:[ \t]+|$)/u.test(unlisted)) {
      checked++;
      continue;
    }
    const title = unlisted
      .replace(/^(?:\[ \]|☐)(?:\uFE0F)?(?:[ \t]+|$)/u, "")
      .replace(/[ \t]+/g, " ")
      .trim();
    if (
      !title ||
      title.length > 160 ||
      /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(title) ||
      (setup && !setupTaskTitle.safeParse(title).success)
    ) {
      invalid++;
      continue;
    }
    if (seen.has(key(title))) {
      duplicates++;
      continue;
    }
    seen.add(key(title));
    titles.push(title);
    if (titles.length > listLimit) throw Error("Split your list into groups of 200 tasks or fewer.");
  }
  return { titles, duplicates, checked, invalid };
}

// Freeze identifiers and creation time at review so a network retry can
// replay the exact transfer. The ordinary task journal handles the batch.
export function reviewedTasks(titles: string[], project: string, planned: string | null, createdAt: string) {
  return titles.map((title) =>
    portableTask.parse({
      id: crypto.randomUUID(),
      title,
      project,
      createdAt,
      meta: { planned },
      completedAt: null,
      dueDate: null,
    }),
  );
}
