import { randomUUID } from "node:crypto";
import { LocalError } from "../files";
import { todoCommand, type Todos, type TodoCommand } from "../shared/todos";
import { TodoError } from "../todos";
import { sameTitle, type Book, type Command, type FollowUp } from "./contracts";
import type { Brief } from "./context";
import type { ImportEdit } from "../shared/tracker-copy";
import type { FocusEdit } from "../shared/project-focus";

export type TaskStore = {
  get(): Promise<Todos>;
  command(input: TodoCommand | FocusEdit | ImportEdit): Promise<Todos>;
  focusRecorded?(input: FocusEdit): Promise<boolean>;
};
type Action = Extract<Command, { type: "proposeTask" | "dismissTask" | "createTask" | "checkTask" }>;
const stale = () =>
  new LocalError(409, "The project or task list changed. Refresh and review your follow-up.");
const uncertain = () => new LocalError(409, "Task unconfirmed. Check Tasks before starting another draft.");
function verified(todos: Todos, row: FollowUp) {
  return todos.items.some(
    (t) => t.id === row.id && t.title === row.title && t.project === row.name && t.dueDate === row.dueDate,
  );
}
function acknowledge(book: Book, row: FollowUp) {
  row.state = "saved";
  row.savedAt = Date.now();
  // Receipts describe creation, never a later completion, edit or deletion.
  const rows = book.followUps!;
  const keep = new Set(
    rows
      .filter((r) => r.state === "saved")
      .sort((a, b) => b.savedAt! - a.savedAt!)
      .slice(0, 20),
  );
  book.followUps = rows.filter((r) => r.state !== "saved" || keep.has(r));
}

// Only the private journal queue calls this. Keep native task creation inside
// the workspace's normal command queue, audit and revision checks.
export async function followUpChange(
  book: Book,
  c: Action,
  requestId: string,
  brief: Brief,
  persist: () => Promise<void>,
  tasks?: () => TaskStore,
) {
  const rows = (book.followUps ??= []);
  if ("project" in c) {
    if (c.project) {
      const match = brief.projects.filter((p) => p.name.toLowerCase() === c.name.toLowerCase());
      if (match.length !== 1 || match[0].parked || match[0].key !== c.project || match[0].name !== c.name)
        throw stale();
    } else if (c.name) throw stale();
  }
  if (c.type === "proposeTask") {
    const other = rows.find(
      (r) => r.state !== "saved" && r.project === c.project && sameTitle(r.title, c.title),
    );
    if (other) {
      if (other.state === "checking") throw uncertain();
      if (other.dueDate !== c.dueDate || other.name !== c.name)
        throw new LocalError(409, "This follow-up already has a draft. Review its project and date first.");
      return;
    }
    if (rows.filter((r) => r.state !== "saved").length >= 100)
      throw new LocalError(409, "Review or discard some follow-ups first.");
    rows.unshift({
      id: randomUUID(),
      at: Date.now(),
      state: "draft",
      project: c.project,
      name: c.name,
      title: c.title,
      dueDate: c.dueDate,
    });
    return;
  }
  const row = rows.find((r) => r.id === c.id);
  if (!row) throw stale();
  if (c.type === "dismissTask") {
    if (row.state !== c.state) throw stale();
    book.followUps = rows.filter((r) => r !== row);
    return;
  }
  if (!tasks) throw new LocalError(409, "Reconnect the Dashboard to verify Tasks.");
  if (c.type === "checkTask") {
    if (row.state !== "checking") throw stale();
    if (!verified(await tasks().get(), row)) throw uncertain();
    acknowledge(book, row);
    return;
  }
  if (row.state !== "draft" || brief.revision !== c.tracker) throw stale();
  const native = tasks(),
    before = await native.get();
  if (before.revision !== c.tracker || before.items.some((t) => t.id === row.id)) throw stale();
  if (before.items.some((t) => !t.completedAt && t.project === c.name && sameTitle(t.title, c.title)))
    throw new LocalError(409, "An open task already has that title in this list. Check Tasks first.");
  if (
    rows.some(
      (r) => r !== row && r.state !== "saved" && r.project === c.project && sameTitle(r.title, c.title),
    )
  )
    throw new LocalError(409, "Review the matching follow-up first.");
  const validated = todoCommand.safeParse({
    action: "create",
    id: row.id,
    requestId,
    expectedRevision: c.tracker,
    title: c.title,
    project: c.name,
    dueDate: c.dueDate,
  });
  if (!validated.success) throw new LocalError(400, "Review the task name, project and date.");
  // A crash between the two files must leave a durable, immutable receipt.
  // Recovery is read-only. Never replay a command after a lost response.
  const original = { ...row };
  Object.assign(row, {
    state: "checking",
    title: c.title,
    dueDate: c.dueDate,
    project: c.project,
    name: c.name,
  });
  await persist();
  try {
    if (tasks() !== native) throw stale();
    await native.command(validated.data);
  } catch (e) {
    // Native validation errors occur before the atomic task write.
    if (e instanceof TodoError && (e.status === 400 || e.status === 409)) {
      Object.assign(row, original);
      await persist();
      throw new LocalError(e.status, e.message);
    }
    // A transport or disk error alone is not evidence that the write failed.
  }
  if (tasks() !== native || !verified(await native.get(), row)) throw uncertain();
  acknowledge(book, row);
}
