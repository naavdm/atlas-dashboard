import { digest, LocalError } from "../files";
import type { Connection, Connections } from "../shared/connections";
import type { Todo, Todos } from "../shared/todos";
import {
  mismatch,
  todoistLink,
  type TodoistReviewReply,
  type TodoistReviewRequest,
  type TodoistStamp,
} from "../shared/todoist-review";
import { connectionKey } from "../shared/task-link";
import { item, maybe, type Obj } from "./common";

const opaque = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9]{1,64}$/.test(value);
export const todoistURL = (id: unknown) => (opaque(id) ? "https://app.todoist.com/app/task/" + id : null);
function text(value: unknown, limit: number) {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= limit &&
    !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value)
  );
}
export function todoistStampFor(
  row: Obj,
  context?: { project?: Obj; duplicate: boolean; children: boolean; partial: boolean },
): TodoistStamp | undefined {
  const time = Date.parse(String(row.updated_at));
  if (
    !opaque(row.id) ||
    !opaque(row.user_id) ||
    !opaque(row.project_id) ||
    ![row.parent_id, row.section_id, row.responsible_uid].every((v) => v == null || opaque(v)) ||
    typeof row.updated_at !== "string" ||
    !/(Z|[-+]\d\d:\d\d)$/.test(row.updated_at) ||
    !Number.isFinite(time) ||
    time > Date.now() + 60000 ||
    !text(row.content, 160) ||
    row.is_deleted !== false
  )
    return;
  // Explicit values only. Incomplete responses can still be displayed by the
  // ordinary reader, but are never proof that completion is safe to review.
  const due =
    row.due && typeof row.due === "object" && !Array.isArray(row.due) ? (row.due as Obj) : undefined;
  const project = context?.project;
  let state: TodoistStamp["state"] = "ready";
  if (due?.is_recurring === true) state = "recurring";
  else if (row.due != null && (!due || due.is_recurring !== false)) state = "incomplete";
  else if (context) {
    if (
      context.duplicate ||
      context.partial ||
      row.checked !== false ||
      row.completed_at != null ||
      !project ||
      project.id !== row.project_id ||
      project.is_deleted === true ||
      project.is_archived === true ||
      !text(project.name, 48)
    )
      state = "incomplete";
    else if (
      project.is_shared !== false ||
      project.workspace_id != null ||
      (row.responsible_uid && row.responsible_uid !== row.user_id)
    )
      state = "shared";
    else if (context.children) state = "children";
  } else if (row.checked !== true || typeof row.completed_at !== "string") state = "incomplete";
  return {
    owner: digest(["todoist:owner", row.user_id, row.id]),
    location: digest([
      "todoist:location",
      row.id,
      row.project_id,
      row.section_id ?? null,
      row.parent_id ?? null,
    ]),
    fields: digest([
      "todoist:fields",
      row.id,
      row.content,
      row.priority ?? null,
      row.responsible_uid ?? null,
      due?.date ?? null,
      due?.timezone ?? null,
      maybe(row.deadline).date ?? null,
      row.labels ?? [],
      maybe(row.duration).amount ?? null,
      maybe(row.duration).unit ?? null,
    ]),
    version: digest(["todoist:updated", row.id, row.updated_at]),
    state,
  };
}

export function linkedTodoistTask(cmd: TodoistReviewRequest, todos: Todos): Todo {
  if (todos.revision !== cmd.expectedRevision)
    throw new LocalError(409, "The task list changed. Check the latest copy before continuing.");
  const task = todos.items.find((row) => row.id === cmd.task);
  if (
    !task?.completedAt ||
    task.repeat ||
    task.external?.kind !== "todoist" ||
    !task.todoistOrigin ||
    task.todoistOrigin.sourceId !== cmd.source ||
    (task.follow && task.follow.sourceId !== cmd.source) ||
    todos.items.filter((row) => row.external?.key === task.external?.key).length !== 1
  )
    throw new LocalError(409, "Choose a completed local copy linked to this Todoist connection.");
  if (task.todoistOrigin.state !== "ready")
    throw new LocalError(409, "This copy cannot be matched safely. Review it directly in Todoist.");
  return task;
}

export function connectedTodoist(data: Connections, id: string) {
  const sources = data.sources.filter((s) => s.config.source === "todoist");
  const source = sources[0];
  if (
    data.preview ||
    sources.length !== 1 ||
    source?.config.id !== id ||
    !source.config.enabled ||
    !["session", "stored"].includes(source.auth)
  )
    throw new LocalError(409, "Reconnect the original Todoist account in Integrations.");
  if (source.retryAt && source.retryAt > Date.now())
    throw new LocalError(429, "Todoist asked Atlas to wait. Try again after the connection cooldown.");
  return source;
}

export function reviewTodoistTask(task: Todo, source: Connection, requestedAt: number): TodoistReviewReply {
  const checked = source.updated;
  if (
    !checked ||
    checked < requestedAt ||
    checked > Date.now() + 1000 ||
    source.error ||
    !source.data ||
    !task.todoistOrigin ||
    source.config.id !== task.todoistOrigin.sourceId
  )
    throw new LocalError(409, "Couldn’t verify a fresh Todoist reading. Check the connection and try again.");
  const key = task.external!.key;
  const rows = source.data.items.filter((row) => connectionKey(source, row) === key);
  const completed = source.data.completions?.filter((row) => "todoist:" + row.key === key) ?? [];
  if (rows.length > 1 || completed.length > 1 || (completed.length && rows.length))
    return { status: "ambiguous", checked };
  if (rows.length) {
    const row = rows[0];
    const reason = mismatch(task.todoistOrigin, row.todoistStamp);
    if (reason) return { status: reason, checked };
    if (
      row.kind !== "task" ||
      row.state !== "open" ||
      !row.project ||
      !todoistLink.safeParse(row.url).success ||
      !row.url
    )
      return { status: "incomplete", checked };
    // The link is always a plain, provider-owned task page whose ID maps back
    // to the exact hashed key captured on copy. Never follow a supplied URL.
    const raw = row.url.split("/").at(-1);
    if (
      todoistURL(raw) !== row.url ||
      "todoist:" + digest(["todoist", "", item("task", "Task", raw).key]) !== key
    )
      return { status: "ambiguous", checked };
    return { status: "open", title: row.title, project: row.project, url: row.url, checked };
  }
  if (!source.config.reviewClosed) return { status: "historyOff", checked };
  // Missing from the active list is never sufficient. A truncated active
  // list could also hide a reopened task. Treat incomplete checks as unknown.
  if (source.data.warnings.length || !completed.length) return { status: "unverified", checked };
  const proof = completed[0];
  const reason = mismatch(task.todoistOrigin, proof.todoistStamp, true);
  if (reason) return { status: reason, checked };
  const at = Date.parse(proof.at);
  if (
    !Number.isFinite(at) ||
    at < Math.floor(Date.parse(task.createdAt) / 1000) * 1000 ||
    at > checked + 1000 ||
    at > Date.now() ||
    (task.reopenedAt && at <= Date.parse(task.reopenedAt))
  )
    return { status: "unverified", checked };
  return { status: "completed", checked, completedAt: proof.at };
}
