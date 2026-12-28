import { randomUUID } from "node:crypto";
import { LocalError } from "../files";
import { TodoError } from "../todos";
import { requestedStanding, equivalent, type FocusEdit } from "../shared/project-focus";
import { activeJob, type Book, type FocusChange, type Command } from "./contracts";
import type { Brief } from "./context";
import type { TaskStore } from "./follow-ups";

type Request = Extract<Command, { type: "proposeFocus" | "applyFocus" | "checkFocus" | "dismissFocus" }>;
const stale = () =>
  new LocalError(
    409,
    "The project or proposal changed. Review the current project before applying a change.",
  );
const uncertain = () =>
  new LocalError(409, "Couldn’t confirm the original project save. Check Projects. No change was retried.");
function edit(row: FocusChange): FocusEdit {
  if (row.tracker === undefined) throw stale();
  return {
    action: "setProjectFocus",
    projectId: row.project,
    projectName: row.name,
    choice: row.choice,
    requestId: row.id,
    expectedRevision: row.tracker,
  };
}
function confirmed(b: Book, row: FocusChange) {
  row.state = "saved";
  row.savedAt = Date.now();
  const keep = new Set(
    b
      .focusChanges!.filter((r) => r.state === "saved")
      .sort((a, b) => b.savedAt! - a.savedAt!)
      .slice(0, 20),
  );
  b.focusChanges = b.focusChanges!.filter((r) => r.state !== "saved" || keep.has(r));
}
// A voice tool can only request a draft. Only the host may resolve a draft.
// The tracker command contains no arbitrary patch and is never auto-replayed.
export async function focusChange(
  book: Book,
  c: Request,
  brief: Brief,
  persist: () => Promise<void>,
  store?: () => TaskStore,
) {
  const rows = (book.focusChanges ??= []);
  if (c.type === "proposeFocus") {
    const p = brief.projects.find((p) => p.key === c.project && p.name === c.name);
    if (!p || p.stage === "released" || p.value === 100) throw stale();
    const target = requestedStanding(p, c.choice);
    if (!target || equivalent(p, target))
      throw new LocalError(409, "That change isn’t needed for the current project.");
    const previous = rows.find((r) => r.project === p.key && r.state !== "saved");
    if (previous) {
      if (previous.state === "checking") throw uncertain();
      if (previous.choice === c.choice && previous.name === p.name && equivalent(previous, p)) return;
      throw new LocalError(409, "A different change is waiting for this project. Review it first.");
    }
    if (rows.filter((r) => r.state !== "saved").length >= 100)
      throw new LocalError(409, "Review some project changes first.");
    rows.unshift({
      id: randomUUID(),
      project: p.key,
      name: p.name,
      choice: c.choice,
      priority: p.priority,
      stage: p.stage,
      at: Date.now(),
      state: "draft",
    });
    return;
  }
  const row = rows.find((r) => r.id === c.id);
  if (!row) throw stale();
  if (c.type === "dismissFocus") {
    if (row.state !== c.state) throw stale();
    book.focusChanges = rows.filter((r) => r !== row);
    return;
  }
  const native = store?.();
  if (!native?.focusRecorded || !store)
    throw new LocalError(409, "Reconnect Projects on the host Dashboard.");
  if (c.type === "checkFocus") {
    if (row.state !== "checking") throw stale();
    if (!(await native.focusRecorded(edit(row))) || store() !== native) throw uncertain();
    confirmed(book, row);
    return;
  }
  const p = brief.projects.find((p) => p.key === row.project && p.name === row.name);
  if (
    row.state !== "draft" ||
    row.choice !== c.choice ||
    c.project !== row.project ||
    !p ||
    (p.parked && p.stage !== "paused") ||
    p.value === 100 ||
    !equivalent(p, row) ||
    brief.revision !== c.tracker
  )
    throw stale();
  if (row.choice === "pause" && book.jobs.some((j) => j.project === row.project && activeJob(j)))
    throw new LocalError(
      409,
      "Finish or verify the project’s open work before pausing. No worker was stopped.",
    );
  row.state = "checking";
  row.tracker = c.tracker;
  await persist();
  const command = edit(row);
  try {
    if (store() !== native) throw stale();
    await native.command(command);
  } catch (e) {
    if (e instanceof TodoError && (e.status === 400 || e.status === 409)) {
      row.state = "draft";
      delete row.tracker;
      await persist();
      throw new LocalError(e.status, e.message);
    }
    // A storage error can occur on either side of the atomic write.
  }
  if (store() !== native || !(await native.focusRecorded(command))) throw uncertain();
  confirmed(book, row);
}
