import { csvRecords } from "./csv";
import { type PortableTask, portableTask, taskMeta, type Todo, todoLimit } from "./todos";

const columns = [
  "title",
  "project",
  "due_date",
  "time",
  "priority",
  "stage",
  "minutes",
  "labels",
  "planned",
  "description",
  "checklist",
  "repeat",
  "completed_at",
  "created_at",
  "id",
  "scheduled_date",
  "scheduled_start",
  "scheduled_end",
] as const;
type Column = (typeof columns)[number];
export const header = columns.join(",");
export const fileLimit = 22_000_000;
const dangerous = /^\s*[=+\-@＝＋－＠]/u;
function quote(value: string) {
  const prefix = dangerous.test(value) || value.startsWith("'") ? "'" : "";
  return '"' + prefix + value.replace(/"/g, '""') + '"';
}
function portable(r: Todo, descriptions: boolean): PortableTask {
  const { depends, goal, ...meta } = r.meta ?? taskMeta.parse({});
  if (!r.dueDate) meta.time = null;
  if (!descriptions) meta.description = "";
  return {
    id: r.id,
    title: r.title,
    project: r.project,
    dueDate: r.dueDate,
    repeat: r.repeat ?? undefined,
    completedAt: r.completedAt,
    createdAt: r.createdAt,
    meta,
  };
}
export function taskFile(rows: Todo[], format: "csv" | "json", { descriptions = true } = {}) {
  if (format === "json")
    return JSON.stringify({
      format: "atlas-tasks",
      version: 1,
      items: rows.map((r) => portable(r, descriptions)),
    });
  const lines = rows.map((task) => {
    const r = portable(task, descriptions),
      m = r.meta;
    const values: Record<Column, string> = {
      id: r.id,
      title: r.title,
      project: r.project,
      due_date: r.dueDate ?? "",
      time: m.time ?? "",
      priority: m.priority,
      stage: m.stage,
      minutes: String(m.minutes),
      planned: m.planned ?? "",
      scheduled_date: m.block?.day ?? "",
      scheduled_start: m.block?.from ?? "",
      scheduled_end: m.block?.until ?? "",
      labels: m.tags.join(";"),
      description: m.description,
      repeat: r.repeat ? JSON.stringify(r.repeat) : "",
      checklist: m.checklist.length ? JSON.stringify(m.checklist) : "",
      completed_at: r.completedAt ?? "",
      created_at: r.createdAt,
    };
    if (values.labels.startsWith("[") || m.tags.some((t) => t.includes(";")))
      values.labels = JSON.stringify(m.tags);
    return columns.map((k) => quote(values[k])).join(",");
  });
  return "\uFEFF" + [header, ...lines].join("\r\n");
}

function decode(rows: string[][], now: number) {
  const names = (rows.shift() ?? []).map((k) => k.toLowerCase().trim());
  const full = names.join(",") === header || names.join(",") === columns.slice(0, -3).join(",");
  const unknown = names.find((n) => !columns.includes(n as Column));
  if (!names.includes("title") || unknown !== undefined || new Set(names).size !== names.length)
    throw Error("Use a title column with unique headings from the Atlas CSV template.");
  return rows.map((row, index) => {
    const message = "Check CSV row " + (index + 2) + ".";
    if (row.length !== names.length)
      throw Error(message + " The number of fields does not match the headings.");
    const cell = (k: Column) => {
      const s = (row[names.indexOf(k)] ?? "").trim();
      return full && s.startsWith("'") && (s[1] === "'" || dangerous.test(s.slice(1))) ? s.slice(1) : s;
    };
    try {
      const labels = cell("labels");
      const tags = labels.startsWith("[")
        ? JSON.parse(labels)
        : labels
            .split(";")
            .map((t) => t.trim())
            .filter(Boolean);
      const entry = {
        id: cell("id") || undefined,
        title: cell("title"),
        project: cell("project"),
        dueDate: cell("due_date") || null,
        createdAt: cell("created_at") || new Date(now).toISOString(),
        completedAt: cell("completed_at") || null,
        repeat: cell("repeat") ? JSON.parse(cell("repeat")) : undefined,
        meta: {
          priority: cell("priority").toLowerCase() || "normal",
          stage: cell("stage").toLowerCase() || "queue",
          minutes: /^\d*$/.test(cell("minutes")) ? Number(cell("minutes")) : NaN,
          tags,
          planned: cell("planned") || null,
          block:
            cell("scheduled_date") || cell("scheduled_start") || cell("scheduled_end")
              ? { day: cell("scheduled_date"), from: cell("scheduled_start"), until: cell("scheduled_end") }
              : undefined,
          description: cell("description"),
          time: cell("time") || null,
          checklist: cell("checklist") ? JSON.parse(cell("checklist")) : [],
        },
      };
      return entry;
    } catch {
      throw Error(message + " Check the checklist, labels or repeat rule.");
    }
  });
}
function key(row: Todo | PortableTask) {
  return JSON.stringify([
    row.title.trim().toLowerCase(),
    row.project.trim().toLowerCase(),
    row.dueDate,
    row.meta?.time ?? null,
    row.meta?.planned ?? null,
    row.meta?.block ? [row.meta.block.day, row.meta.block.from, row.meta.block.until] : null,
    row.repeat?.unit === "week"
      ? { ...row.repeat, weekdays: [...row.repeat.weekdays].sort() }
      : (row.repeat ?? null),
    row.completedAt,
  ]);
}
export function parseTaskFile(raw: string, existing: Todo[], now = Date.now()) {
  const text = raw.replace(/^\uFEFF/, "");
  if (new TextEncoder().encode(text).length > fileLimit) throw Error("Use a file under 22 MB.");
  let rows: unknown[];
  if (text.trimStart().startsWith("{")) {
    let input;
    try {
      input = JSON.parse(text);
    } catch {
      throw Error("Check the JSON syntax.");
    }
    if (input?.format !== "atlas-tasks" || input.version !== 1 || !Array.isArray(input.items))
      throw Error("Choose an Atlas tasks JSON export.");
    rows = input.items;
  } else rows = decode(csvRecords(text, columns.length, todoLimit), now);
  if (!rows.length || rows.length > todoLimit) throw Error("Use between 1 and " + todoLimit + " tasks.");
  const ids = new Set(existing.map((t) => t.id)),
    seen = new Set(existing.map(key));
  const items: PortableTask[] = [];
  let skipped = 0;
  for (const [index, row] of rows.entries()) {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw Error("Check task " + (index + 1) + ".");
    const generated = !("id" in row && row.id !== undefined);
    const parsed = portableTask.safeParse(generated ? { ...row, id: crypto.randomUUID() } : row);
    if (!parsed.success) {
      const path =
        parsed.error.issues[0]?.path.filter((s) => s !== "meta").join(" ") || "time and repeat rule";
      throw Error("Check task " + (index + 1) + " · " + path + ".");
    }
    const task = parsed.data;
    if (
      Date.parse(task.createdAt) > now + 60000 ||
      (task.completedAt && Date.parse(task.completedAt) > now + 60000)
    )
      throw Error("Task " + (index + 1) + " has a future creation or completion date.");
    const match = key(task);
    if (ids.has(task.id) || (generated && seen.has(match))) {
      skipped++;
      continue;
    }
    ids.add(task.id);
    seen.add(match);
    items.push(task);
  }
  if (items.length + existing.length > todoLimit)
    throw Error("Only " + (todoLimit - existing.length) + " more tasks fit in this workspace.");
  if (new TextEncoder().encode(JSON.stringify(items)).length > 23_900_000)
    throw Error("Select fewer records for this import.");
  return { items, skipped };
}
