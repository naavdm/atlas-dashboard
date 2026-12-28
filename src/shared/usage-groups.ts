import type { Dimension, Reading } from "./analytics";
import type { Connections } from "./connections";
import type { Planner } from "./planner";
import { filterCaption, sessionChoices } from "./session-link";
import { originNames, usageOrigin } from "./usage-origin";

// Planner and connection labels reject ASCII controls. These internal keys
// cannot equal an authored name. Never display them or write them to a record.
export const missingKey = "\x1fmissing";
export const unlinkedKey = "\x1funlinked";
export const unavailableKey = "\x1funavailable";
export const reviewPrefix = "\x1freview:";
export const repoPrefix = "\x1frepository:";
export const identified = (key: string) => !key.startsWith("\x1f");

const normalize = (s: string) => s.trim().normalize("NFC").toLowerCase();
const reserved = [
  "Unassigned",
  "Unlinked automation",
  "Unavailable automation",
  "Previous automation",
  "Unavailable",
  "All",
];

// Keep ordinary names unchanged. Assign stable, distinct captions before
// applying date filters. Reserve even a literal title like "Nightly · 1".
function collisions(names: Map<string, string>, extra: string[]) {
  const claimed = new Set(extra.map(normalize));
  const shared = new Set<string>();
  for (const name of names.values()) {
    const key = normalize(name);
    if (claimed.has(key)) shared.add(key);
    claimed.add(key);
  }
  return { claimed, shared };
}
function distinguish(names: Map<string, string>, extra: string[] = []) {
  const { claimed, shared } = collisions(names, extra);
  if (!shared.size) return names;
  const counters = new Map<string, number>();
  for (const id of [...names.keys()].sort()) {
    const name = names.get(id)!;
    const key = normalize(name);
    if (!shared.has(key)) continue;
    let n = counters.get(key) ?? 0;
    let caption;
    do caption = name + " · " + ++n;
    while (claimed.has(normalize(caption)));
    counters.set(key, n);
    claimed.add(normalize(caption));
    names.set(id, caption);
  }
  return names;
}

// The job ID already includes the connection namespace for remote jobs.
// Renaming, reordering or pausing a job does not change its identity.
export function usageJobs(plan?: Planner, sources?: Connections, origins = originNames(sources?.sources)) {
  const titles = new Map(plan?.jobs?.map(({ data }) => [data.id, data.title]) ?? []);
  for (const s of sources?.sources ?? []) {
    if (!s.config.enabled) continue;
    const source = origins.get(usageOrigin(s.config.id)) ?? s.config.label;
    for (const job of s.data?.jobs ?? []) titles.set(s.config.id + ":" + job.id, job.name + " · " + source);
  }
  return { titles, labels: distinguish(new Map(titles), reserved) };
}

// Compact lists already show the source separately. Keep the original job
// title there unless another action has the same title. In that case, use
// the same alias as Usage so a reader can identify which job to inspect.
export function operationNames(plan?: Planner, sources?: Connections) {
  const names = new Map(plan?.jobs?.map(({ data }) => [data.id, data.title]) ?? []);
  for (const s of sources?.sources ?? [])
    if (s.config.enabled)
      for (const job of s.data?.jobs ?? []) names.set(s.config.id + ":" + job.id, job.name);
  const { shared } = collisions(names, reserved);
  if (!shared.size) return names;
  const { labels } = usageJobs(plan, sources);
  for (const [id, name] of names) if (shared.has(normalize(name))) names.set(id, labels.get(id)!);
  return distinguish(names);
}

export function automationChoices(plan: Planner | undefined, sources?: Connections) {
  const { labels } = usageJobs(plan, sources);
  for (const { data } of plan?.jobs ?? [])
    labels.set(data.id, labels.get(data.id) + " · " + (data.agent || "Manual"));
  return [...distinguish(labels)].sort((a, b) => a[1].localeCompare(b[1]));
}

export function groupCaption(field: Dimension | "day", key: string, row?: Reading) {
  if (!key) return "";
  if (key === missingKey) return "Unassigned";
  if (key === unlinkedKey) return "Unlinked automation";
  if (key === unavailableKey) return "Unavailable";
  if (field === "job") return row?.job || "Unavailable automation";
  if (field === "repository" && key.startsWith(repoPrefix))
    return row?.repository || "Repository · " + key.slice(repoPrefix.length, repoPrefix.length + 12);
  if (field === "project" && key.startsWith(reviewPrefix))
    return "Unlinked · " + key.slice(reviewPrefix.length);
  if (field === "session") return filterCaption(field, key);
  // Quote authored labels that could otherwise impersonate a generated one.
  if (/^(?:all$|unassigned$|unavailable$|“)/i.test(key) || (field === "project" && /^unlinked · /i.test(key)))
    return "“" + key + "”";
  return key;
}

// Jobs and repository hashes may share short captions. Use the same
// disambiguation for rankings, dropdowns, pasted labels and selected chips.
export function groupAliases(field: Dimension | "day", labels: Map<string, string>) {
  if (field === "session") {
    const choices = sessionChoices([...labels.keys()]);
    for (const key of labels.keys()) if (identified(key)) labels.set(key, choices.caption(key));
  } else if (field === "job" || field === "repository") {
    distinguish(labels);
  }
  return labels;
}

// Joining provider and model with a display separator is not reversible.
// Preserve the tuple even when either label already contains that separator.
export function providerModels(rows: Reading[]) {
  const groups = new Map<string, { key: string; label: string; value: number; partial: boolean }>();
  const show = (name: string) => (name.includes("·") || name.startsWith('"') ? JSON.stringify(name) : name);
  for (const row of rows) {
    if (row.tokenState === "missing") continue;
    const key = JSON.stringify([row.provider, row.model]);
    let group = groups.get(key);
    if (!group) {
      const provider = groupCaption("provider", row.provider || missingKey);
      const label = show(provider) + (row.model ? " · " + show(row.model) : "");
      group = { key, label, value: 0, partial: false };
      groups.set(key, group);
    }
    group.value += row.total;
    if (row.tokenState === "partial") group.partial = true;
  }
  return [...groups.values()].sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
}
