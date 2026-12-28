import { mismatch } from "./todoist-review";
import { currentReading } from "./connection-health";
import type { Connection, ExternalItem } from "./connections";
import type { Todo, WatchedField } from "./todos";

export const followLabels = { title: "Title", dueDate: "Due date", priority: "Priority", time: "Time" };
export const connectionKey = (source: Connection, item: ExternalItem) =>
  source.config.source + ":" + item.key;

// Only an exact match is authorized. The old path/number or file/task
// digest is useful for finding candidates for review, never for following.
const verified = /^(github:[a-f0-9]{64}|agentFeed:[a-f0-9]{24})\.[a-f0-9]{24}$/;
export const priorKey = (source: Connection, item: ExternalItem) =>
  verified.exec(connectionKey(source, item))?.[1];
export function legacyLink(task: Todo) {
  return (
    !!task.external &&
    ["github", "agentFeed"].includes(task.external.kind) &&
    !verified.test(task.external.key)
  );
}
export function relinkCandidate(task: Todo, source: Connection, item: ExternalItem) {
  const { external, follow } = task;
  if (!external || task.completedAt || external.kind !== source.config.source) return false;
  const prior = priorKey(source, item);
  return (
    !!prior &&
    (prior === external.key ||
      (external.key === connectionKey(source, item) && !!follow && follow.sourceId !== source.config.id))
  );
}
export function canFollow(source: Connection, item: ExternalItem) {
  return (
    // The host can serve clients on different schedules. Allow the slowest
    // configured cadence here, with a one-day ceiling even in manual mode.
    currentReading(source, Date.now(), "slow") &&
    (!["github", "agentFeed"].includes(source.config.source) || !!priorKey(source, item)) &&
    ["task", "issue", "review"].includes(item.kind) &&
    item.state === "open"
  );
}
export function reflects(
  task: Pick<Todo, "dueDate" | "title" | "repeat" | "meta">,
  item: ExternalItem,
  field: WatchedField,
) {
  if (field === "title") return task.title.trim() === item.title;
  if (field === "time")
    return (
      !task.repeat && !!item.due && item.due === task.dueDate && !!item.time && item.time === task.meta?.time
    );
  if (field === "priority") return !!item.priority && item.priority === (task.meta?.priority ?? "normal");
  return !task.repeat && !!item.due && item.due === task.dueDate;
}
export function releaseFields(task: Todo, released: WatchedField[]) {
  if (!task.follow) return;
  task.follow.fields = task.follow.fields.filter(
    (field) => !released.includes(field) && !(field === "time" && released.includes("dueDate")),
  );
  if (!task.follow.fields.length) delete task.follow;
}

export function proofFor(task: Todo, source: Connection, now: number) {
  const key = task.external?.key;
  if (
    !key ||
    legacyLink(task) ||
    (task.follow && task.follow.sourceId !== source.config.id) ||
    task.completedAt ||
    task.repeat ||
    source.config.source !== task.external?.kind ||
    !source.config.enabled ||
    !source.config.reviewClosed ||
    source.auth === "needed" ||
    source.error ||
    !source.updated ||
    now - source.updated > 24 * 3600000 ||
    source.updated > now + 60000
  )
    return;
  const proof = source.data?.completions?.find((p) => source.config.source + ":" + p.key === key);
  if (!proof || source.data?.items.some((r) => r.state === "open" && connectionKey(source, r) === key))
    return;
  if (
    task.todoistOrigin &&
    (source.config.id !== task.todoistOrigin.sourceId ||
      mismatch(task.todoistOrigin, proof.todoistStamp, true))
  )
    return;
  const at = Date.parse(proof.at);
  if (
    at > now ||
    at < Math.floor(Date.parse(task.createdAt) / 1000) * 1000 ||
    at > source.updated + 1000 ||
    (task.reopenedAt && at <= Date.parse(task.reopenedAt))
  )
    return;
  return proof;
}
