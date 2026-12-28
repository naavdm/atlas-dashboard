import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { ApplySetupCommand } from "./shared/setup-plan";
import { workChoices, reviewedWork, pinCopiedTodoist } from "./shared/day-sources";
import type { Connections } from "./shared/connections";
import type { Planner } from "./shared/planner";
import { setupDraft } from "./shared/setup-draft";
import type { storeSchema } from "./todos";
import { addHistory, captureProgressBefore } from "./project-history";
import { LocalError } from "./files";

// Called inside WorkspaceRecords' serial journal, only after confirmation.
// Existing records cannot be replaced. All links get server-owned identities.
export function createSetupRecords(
  cmd: ApplySetupCommand,
  todos: z.infer<typeof storeSchema>,
  planner: Planner,
  hash: string,
  connections?: Connections,
) {
  if (cmd.fromTools) {
    const { options } = workChoices(connections, todos.items);
    if (!cmd.fromTools.every((expected) => reviewedWork(options, { expected })))
      throw new LocalError(409, "Connected tasks changed. Choose From tools to review them before applying.");
  }
  const at = new Date().toISOString();
  const draft = setupDraft(
    cmd.create,
    cmd.today,
    { todos, planner },
    at,
    randomUUID,
    cmd.projectId,
    cmd.projectLink,
    cmd.fromTools,
  );
  if (!draft.ok) throw new LocalError(draft.status, draft.message);
  const before = cmd.create.project || draft.task ? captureProgressBefore(todos) : undefined;
  if (connections && cmd.fromTools) {
    const added = draft.todos.items.length - todos.items.length;
    for (const row of draft.todos.items.slice(0, added)) pinCopiedTodoist(row, connections);
  }
  Object.assign(todos, draft.todos);
  Object.assign(planner, draft.planner);
  if (before) addHistory(todos, at, before);
  for (const { kind, id } of draft.created)
    planner.audit.push({ at, kind, action: "created", hash, id, actor: "owner", requestId: randomUUID() });
  planner.audit = planner.audit.slice(-1500);
  todos.audit = todos.audit.slice(-499);
  todos.audit.push({
    requestId: cmd.requestId,
    at,
    hash,
    id: draft.task,
    actor: "owner",
    action: "setup",
  });
  todos.revision++;
  planner.revision++;
}
