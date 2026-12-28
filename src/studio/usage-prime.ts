import type { QueryClient } from "@tanstack/react-query";
import type { Connections } from "@shared/connections";
import type { Planner } from "@shared/planner";
import type { Todos } from "@shared/todos";
import { prepareReadings } from "@shared/usage-cache";
import { responsive } from "@shared/usage-steps";

export const sourceKey = (id: string, history = false) => [
  "atlas-home",
  "connections",
  id,
  ...(history ? ["usage"] : []),
];

export type UsageWorkspace = { client: QueryClient; id: string; timeZone: string };
type Update = { planner: Planner } | { sources: Connections } | { todos: Todos };

function inputs({ client, id }: UsageWorkspace, update: Update) {
  // Do not request history or derive manual usage for an inactive view.
  // The summary query is also mounted in settings and on non-AI dashboards.
  const history = client.getQueryCache().find<Connections>({
    queryKey: sourceKey(id, true),
    type: "active",
    exact: true,
  });
  if (!history) return;
  const planner =
    "planner" in update ? update.planner : client.getQueryData<Planner>(["atlas-home", "planner", id]);
  const sources = "sources" in update ? update.sources : history.state.data;
  let count = planner?.usage.length ?? 0;
  for (const source of sources?.sources ?? []) {
    if (source.config.enabled) count += source.data?.usage.length ?? 0;
  }
  if (count < 512) return;
  const todos = "todos" in update ? update.todos : client.getQueryData<Todos>(["atlas-home", "todos", id]);
  return { planner, sources, projects: todos?.projects };
}

// Local readings, project matches and connected sessions arrive independently.
// Prime the ordinary cache in batches before publishing a large combination,
// whichever input finished last. Never make one HTTP request wait on another.
export async function primeUsage(workspace: UsageWorkspace, update: Update, signal?: AbortSignal) {
  const first = inputs(workspace, update);
  if (!first) return;
  const prepare = ({ planner, sources, projects }: NonNullable<typeof first>) =>
    responsive(prepareReadings(planner, sources, workspace.timeZone, projects), signal);
  await prepare(first);

  // A companion read may have finished while yielding. Catch up once.
  // The synchronous reader always checks exact inputs before reusing data.
  const next = inputs(workspace, update);
  if (
    next &&
    (first.planner !== next.planner || first.sources !== next.sources || first.projects !== next.projects)
  ) {
    await prepare(next);
  }
}
