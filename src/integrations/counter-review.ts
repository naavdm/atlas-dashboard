import { Worker } from "node:worker_threads";
import { LocalError } from "../files";
import { readings } from "../shared/analytics";
import { projectMatcher } from "../shared/attribution";
import {
  counterDatesReply,
  selectedCounter,
  type CounterDatesRequest,
  type CounterDatesReply,
} from "../shared/counter-dates";
import type { Connections } from "../shared/connections";
import type { Planner } from "../shared/planner";
import type { Todos } from "../shared/todos";

function stale(): never {
  throw new LocalError(
    409,
    "This session or its project changed. Refresh AI Usage and open the current record.",
  );
}

export class CounterReview {
  private busy = false;
  private generation = 0;
  private next = 0;
  private worker?: Worker;
  constructor(
    private load: () => Promise<Connections>,
    private pending: (id: string) => boolean,
  ) {}

  cancel() {
    this.generation++;
    void this.worker?.terminate();
  }

  async inspect(cmd: CounterDatesRequest, scope: () => Promise<[Planner, Todos]>) {
    if (process.env.ATLAS_PREVIEW === "1" || !process.env.ATLAS_USER_HOME)
      throw new LocalError(403, "Counter dates require a local installation.");
    if (this.busy || Date.now() < this.next)
      throw new LocalError(429, "Wait a moment before inspecting another session.");
    this.busy = true;
    const generation = this.generation;
    try {
      const current = async () => {
        const [plan, tasks] = await scope();
        const sources = await this.load();
        const selected = selectedCounter(sources, cmd);
        if (
          this.generation !== generation ||
          !selected ||
          selected.connectionRevision !== cmd.connectionRevision ||
          selected.updated !== cmd.updated ||
          plan.revision !== cmd.plannerRevision ||
          tasks.revision !== cmd.todoRevision ||
          sources.sources.some(
            (s) => s.config.enabled && s.config.source === "codex" && this.pending(s.config.id),
          )
        )
          return stale();
        const { source, row } = selected;
        // Re-run the same rules and overrides as the ledger, for one row
        // only. Never follow a project label or client-supplied path.
        const [reading] = readings(
          { ...plan, usage: [], rates: [] },
          { ...sources, sources: [{ ...source, data: { ...source.data!, usage: [row] } }] },
          "UTC",
        );
        const match = reading && projectMatcher(tasks.projects)(reading);
        if (!match || match.project !== cmd.project || (match.projectCandidates?.length ?? 0) > 1)
          return stale();
        return selected;
      };
      const { source, row } = await current();
      if (generation !== this.generation) return stale();
      const worker = (this.worker = new Worker(new URL("./local-worker.mjs", import.meta.url), {
        workerData: {
          root: process.env.ATLAS_USER_HOME,
          config: { source: "codex", target: source.config.target, pathMatching: source.config.pathMatching },
          counterDates: { row, zone: cmd.zone },
        },
        execArgv: [],
        env: {},
        resourceLimits: { maxOldGenerationSizeMb: 96 },
      }));
      const reply = await new Promise<CounterDatesReply>((resolve, reject) => {
        const fail = () => {
          if (generation !== this.generation) {
            reject(new LocalError(409, "This connection changed. Open the current record."));
            return;
          }
          reject(
            new LocalError(
              422,
              "Couldn’t verify a sequence of increases for this session. Refresh Codex and try again. Older or incomplete logs may have only the session total.",
            ),
          );
        };
        const timer = setTimeout(() => {
          fail();
          void worker.terminate();
        }, 5000);
        worker.once("error", fail);
        worker.once("exit", () => {
          clearTimeout(timer);
          fail();
        });
        worker.once("message", (value) => {
          clearTimeout(timer);
          const result = counterDatesReply.safeParse(value);
          if (!result.success || result.data.total !== cmd.total) return fail();
          resolve(result.data);
        });
      });
      if ((await current()).row !== row || generation !== this.generation) return stale();
      return reply;
    } finally {
      this.next = Date.now() + 1500;
      this.busy = false;
      this.worker = undefined;
    }
  }
}
