import { originNames, usageOrigin } from "./usage-origin";
import { deriveReadings, readings, type Reading } from "./analytics";
import { attributeReadings, projectMatcher } from "./attribution";
import { finish, type Steps } from "./usage-steps";
import type { Project } from "./projects";
import type { Planner } from "./planner";
import type { Connections } from "./connections";

// Only inputs consumed by readings matter. A new check timestamp, reuse count,
// calendar event, gateway status or home metric should not rebuild 10,000 rows.
function usageInputs(sources?: Connections) {
  const names = originNames(sources?.sources);
  return (
    sources?.sources.flatMap(({ config, data }) => {
      if (!config.enabled || !data || (!data.usage.length && !data.jobs.length)) return [];
      return [
        {
          id: config.id,
          label: names.get(usageOrigin(config.id)) ?? config.label,
          source: config.source,
          usage: data.usage,
          jobs: data.jobs,
        },
      ];
    }) ?? []
  );
}
type Inputs = ReturnType<typeof usageInputs>;

function sameMetadata(a: Inputs, b: Inputs) {
  return (
    a.length === b.length &&
    a.every((input, i) => {
      const other = b[i];
      return (
        input.id === other.id &&
        input.label === other.label &&
        input.source === other.source &&
        (input.jobs === other.jobs ||
          (input.jobs.length === other.jobs.length &&
            input.jobs.every((job, j) => job.id === other.jobs[j].id && job.name === other.jobs[j].name)))
      );
    })
  );
}

type Derived = {
  timeZone: string;
  projects?: Project[];
  inputs: Inputs;
  assignments?: Planner["assignments"];
  jobs?: Planner["jobs"];
  rates?: Planner["rates"];
  rules?: Planner["rules"];
  rows: Reading[];
  asOf: number;
  expires: number;
};

// A sparse refresh restores exact, immutable response objects. Derive only
// new or corrected responses under the same plan, time zone and source labels.
// If either snapshot could require reconciliation, let the full reader handle
// copies, provider aliases, invalid timestamps or future-dated records.
function revise(plan: Planner | undefined, sources: Connections, prior: Derived, inputs: Inputs) {
  const count = prior.inputs.reduce((n, item) => n + item.usage.length, plan?.usage.length ?? 0);
  if (count < 512 || prior.expires !== Infinity || count !== prior.rows.length) return;
  const before = new Map(prior.inputs.map((item) => [item.id, item.usage]));
  if (before.size !== inputs.length) return;
  let added = 0;
  const changes = sources.sources.map((s) => {
    if (!s.data || !s.config.enabled) return s;
    const previous = before.get(s.config.id);
    let usage: Inputs[number]["usage"] = [];
    if (previous !== s.data.usage && s.data.usage.length) {
      const known = new Set(previous);
      usage = s.data.usage.filter((row) => !known.has(row));
      added += usage.length;
    }
    return { ...s, data: { ...s.data, usage } };
  });
  if (added > 512 || added > count / 4) return;
  const fresh = added
    ? readings(plan && { ...plan, usage: [] }, { ...sources, sources: changes }, prior.timeZone)
    : [];
  if (added !== fresh.length) return;

  const eligible = new Map<string, Reading>();
  for (const row of prior.rows) {
    if (row.copies || row.upstream) return;
    eligible.set(row.id, row);
  }
  for (const row of attributeReadings(fresh, prior.projects)) {
    if (row.copies || row.upstream) return;
    eligible.set(row.id, row);
  }
  // Reconstruct source order before stable sorting so tied timestamps match
  // a cold read. Consuming the same id twice requires full reconciliation.
  const rows: Reading[] = [];
  function take(id: string) {
    const row = eligible.get(id);
    if (!row) return false;
    eligible.delete(id);
    rows.push(row);
    return true;
  }
  for (const input of inputs) for (const row of input.usage) if (!take(row.id)) return;
  for (const { data } of plan?.usage ?? []) if (!take(data.id)) return;
  return rows.sort((a, b) => b.at.localeCompare(a.at));
}

// React Query keeps unchanged collections referentially stable. Reuse the
// computed data across simultaneous cards, but never pin a closed workspace.
// Keep history alive only as long as its snapshot. A plan may stay open
// after a source is disconnected, so it only holds a weak lookup.
const snapshots = new WeakMap<Connections, Derived>();
const results = new WeakMap<object, WeakRef<Derived>>();
export function sharedReadings(
  plan: Planner | undefined,
  sources: Connections | undefined,
  timeZone: string,
  projects?: Project[],
) {
  return finish(prepareReadings(plan, sources, timeZone, projects));
}

export function* prepareReadings(
  plan: Planner | undefined,
  sources: Connections | undefined,
  timeZone: string,
  projects?: Project[],
): Steps<Reading[]> {
  const key = plan?.usage ?? sources;
  if (!key) return [];
  const { jobs, assignments, rates, rules } = plan ?? {};
  const inputs = usageInputs(sources);
  const prior = results.get(key)?.deref();
  const remember = (current: Derived) => {
    // Background work may have been overtaken while yielding to the UI.
    if (results.get(key)?.deref() !== prior) return;
    if (sources) snapshots.set(sources, current);
    if (prior !== current) results.set(key, new WeakRef(current));
  };
  const asOf = Date.now();
  if (
    prior &&
    asOf >= prior.asOf &&
    asOf < prior.expires &&
    prior.projects === projects &&
    prior.timeZone === timeZone &&
    prior.assignments === assignments &&
    prior.jobs === jobs &&
    prior.rules === rules &&
    prior.rates === rates &&
    sameMetadata(prior.inputs, inputs)
  ) {
    if (
      inputs.every(
        (v, i) => v.usage === prior.inputs[i].usage || (!v.usage.length && !prior.inputs[i].usage.length),
      )
    ) {
      remember(prior);
      return prior.rows;
    }
    const rows = sources && revise(plan, sources, prior, inputs);
    if (rows) {
      remember({ ...prior, inputs, rows, asOf });
      return rows;
    }
  }
  let expires = Infinity;
  const raw = yield* deriveReadings(plan, sources, timeZone, (at) => {
    expires = Math.min(expires, at);
  });
  const match = projectMatcher(projects);
  const rows: Reading[] = [];
  for (const row of raw) {
    rows.push(match(row));
    if (rows.length % 512 === 0) yield;
  }
  remember({ inputs, assignments, jobs, rates, rules, timeZone, rows, projects, asOf, expires });
  return rows;
}
