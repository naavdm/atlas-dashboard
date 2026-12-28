import { originNames, usageOrigin } from "./usage-origin";
import {
  groupAliases,
  groupCaption,
  missingKey,
  repoPrefix,
  reviewPrefix,
  unlinkedKey,
  unavailableKey,
  usageJobs,
} from "./usage-groups";
import { sessionIdentity, sessionKeyFor } from "./session-link";
import { datedCounter, measuredDaysNeeded, missingMetric, sameSources, sourceId } from "./usage-evidence";
import { finish, type Steps } from "./usage-steps";
import { credentialText } from "./credential-text";
import { collapseCopies, responseKey } from "./reading-copies";
import type { Connections, UsageRow } from "./connections";
import { ruleId, type Planner, type Rate, type UsageRule } from "./planner";

export type Reading = UsageRow & {
  source: string;
  label: string;
  day: string;
  hour: number;
  minute?: number;
  job: string;
  jobTitle?: string;
  jobUnavailable?: boolean;
  sessionKey: string;
  assigned: boolean;
  rateId?: string;
  equivalent?: number;
  equivalentRateId?: string;
  copies?: number;
  chargeFrom?: string;
  conflict?: boolean;
  repository?: string;
  origin?: string;
  sourceProject?: string;
  sourceJob?: string;
  rule?: string;
  projectOverride?: boolean;
  attribution?: string;
  projectCandidates?: string[];
  directProjects?: string[];
  assignmentConflict?: string[];
  valuedVia?: string;
};
export const dimensions = {
  provider: "Provider",
  model: "Model",
  project: "Project",
  agent: "Agent",
  job: "Automation",
  activity: "Work type",
  repository: "Repository",
  session: "Session",
  label: "Source",
  kind: "Cost basis",
};
export type Dimension = keyof typeof dimensions;
export const costLabels = {
  estimate: "Estimate",
  subscription: "Subscription",
  billed: "Reported charge",
  unknown: "Unreported",
};
export const fields = {
  input: "Input",
  output: "Output",
  cacheRead: "Cache read",
  cacheWrite: "Cache write",
  reasoning: "Reasoning",
  calls: "API calls",
  tools: "Tool calls",
};
export type Field = keyof typeof fields;
export const metrics = {
  total: "Tokens",
  expenses: "Recorded spend",
  billed: "Reported charges",
  subscription: "Subscription fees",
  estimate: "Estimated costs",
  equivalent: "API equivalent",
  input: "Input tokens",
  output: "Output tokens",
  cacheRead: "Cache reads",
  cacheWrite: "Cache writes",
  reasoning: "Reasoning tokens",
  calls: "API calls",
  tools: "Tool calls",
};
export type Metric = keyof typeof metrics;
export const currencyMetric = (metric: Metric) =>
  ["expenses", "billed", "subscription", "estimate", "equivalent"].includes(metric);
// "cost" remains accepted by the previous data API only. New UI surfaces
// choose an explicit monetary basis, never this blended legacy metric.
export function metricValue(row: Reading, metric: Metric | "cost"): number | null {
  if (
    row.tokenState === "missing" &&
    ["total", "input", "output", "cacheRead", "cacheWrite", "reasoning"].includes(metric)
  )
    return null;
  switch (metric) {
    case "expenses":
      return row.kind === "billed" || row.kind === "subscription" ? row.cost : null;
    case "estimate":
    case "billed":
    case "subscription":
      return row.kind === metric ? row.cost : null;
    case "equivalent":
      return row.equivalent ?? null;
    default:
      return row[metric] ?? null;
  }
}

// Only compute equivalents from a breakdown that reconciles to the source total.
// A token included in a prompt or output count must not be charged twice.
export function equivalentPrice(row: UsageRow, rate: Omit<Rate, "id">) {
  if (row.tokenState || row.input === null || row.output === null || row.total <= 0) return null;
  // A published comparison cannot assume uncached input when the observer
  // omitted cache counts. A custom flat-rate contract may use the full prompt.
  if (rate.catalog && row.cacheRead === null && row.input > 0) return null;
  let input = row.input,
    output = row.output;
  const read = row.cacheRead ?? 0,
    write = row.cacheWrite ?? 0;
  if (read && rate.cacheRead === null) return null;
  // Custom flat cache write rates apply to all writes. A split rate needs
  // explicit evidence of both durations, including an explicit zero.
  if (write && rate.cacheWrite1h != null && row.cacheWrite1h === undefined) return null;
  const long = rate.cacheWrite1h == null ? 0 : (row.cacheWrite1h ?? 0);
  if (long > write || (write > long && rate.cacheWrite === null)) return null;
  if (["openai", "gemini", "codex", "openrouterFile"].includes(rate.source)) {
    input -= read + write;
    if (rate.source === "gemini" && input + read + write + output < row.total) output += row.reasoning ?? 0;
  }
  if (
    ![input, output, read, write, long, row.total].every((v) => Number.isSafeInteger(v) && v >= 0) ||
    input + output + read + write !== row.total
  )
    return null;
  return (
    (input * rate.input +
      output * rate.output +
      read * (rate.cacheRead ?? 0) +
      (write - long) * (rate.cacheWrite ?? 0) +
      long * (rate.cacheWrite1h ?? 0)) /
    1e6
  );
}

export function priceEstimate(row: UsageRow, rate: Rate) {
  return row.cost === null ? equivalentPrice(row, rate) : null;
}

export type RuleKey = {
  origin?: string;
  sourceProject?: string;
  sourceJob?: string;
  agent: string;
  projectOverride?: boolean;
};
export function findRule(index: Map<string, UsageRule>, row: RuleKey) {
  if (!index.size || !row.origin || row.projectOverride) return;
  const { origin } = row;
  const lookup = (field: UsageRule["field"], match?: string) =>
    match ? index.get(ruleId({ origin, field, match })) : undefined;
  return lookup("job", row.sourceJob) ?? lookup("folder", row.sourceProject) ?? lookup("agent", row.agent);
}
export function readings(
  plan: Planner | undefined,
  connections: Connections | undefined,
  zone: string,
  future?: (at: number) => void,
) {
  return finish(deriveReadings(plan, connections, zone, future));
}

export function* deriveReadings(
  plan: Planner | undefined,
  connections: Connections | undefined,
  zone: string,
  future?: (at: number) => void,
): Steps<Reading[]> {
  const calendar = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const rates = new Map<string, Rate[]>();
  const rateKey = (source: string, r: UsageRow | Rate) => JSON.stringify([source, r.provider, r.model]);
  for (const { data: r } of plan?.rates ?? []) {
    const key = rateKey(r.source, r);
    const group = rates.get(key) ?? [];
    group.push(r);
    rates.set(key, group);
  }
  for (const group of rates.values()) group.sort((a, b) => b.from.localeCompare(a.from));
  const rules = new Map((plan?.rules ?? []).map(({ data: r }) => [ruleId(r), r]));
  const sessions = new Map<string, Reading>();
  const assignments = new Map(plan?.assignments.map(({ data }) => [sessionKeyFor(data), data]) ?? []);
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const localZone = zone === new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const two = (n: number) => String(n).padStart(2, "0");
  const calendarCache = new Map<number, { hour: number; minute: number; day: string }>();
  function localStamp(date: Date) {
    // Message-heavy sessions often emit many rows in the same absolute minute.
    // Key by epoch for repeated DST hours, format in the workspace timezone.
    const key = Math.floor(date.getTime() / 60000);
    const cached = calendarCache.get(key);
    if (cached) return cached;
    const time = localZone || zone === "UTC" ? "" : clock.format(date);
    const stamp =
      zone === "UTC"
        ? { hour: date.getUTCHours(), minute: date.getUTCMinutes(), day: date.toISOString().slice(0, 10) }
        : localZone
          ? {
              hour: date.getHours(),
              minute: date.getMinutes(),
              day: date.getFullYear() + "-" + two(date.getMonth() + 1) + "-" + two(date.getDate()),
            }
          : { hour: Number(time.slice(0, 2)), minute: Number(time.slice(3, 5)), day: calendar.format(date) };
    if (calendarCache.size < 20000) calendarCache.set(key, stamp);
    return stamp;
  }
  const names = originNames(connections?.sources);
  const nameOf = (s: NonNullable<Connections>["sources"][number]) => names.get(usageOrigin(s.config.id)) ?? s.config.label;
  const jobs = usageJobs(plan, connections, names);
  const duplicates = new Map<string, Reading[]>();
  const asOf = Date.now();
  function add(row: UsageRow, source: string, label: string, origin?: string) {
    const sessionKey = sessionIdentity(source, row.session, origin);
    const assignment = assignments.get(sessionKey);
    const date = new Date(row.at);
    // Existing archives can contain future manual entries. Keep the saved
    // record intact without counting future work or billing.
    if (!Number.isFinite(date.getTime())) return;
    if (date.getTime() > asOf) {
      future?.(date.getTime());
      return;
    }
    const jobId = assignment?.jobId || row.jobId;
    const value: Reading = {
      ...row,
      at: date.toISOString(),
      source,
      label,
      jobId,
      job: jobId ? (jobs.labels.get(jobId) ?? "Unavailable automation") : "",
      ...localStamp(date),
      sessionKey,
      project: assignment?.project || row.project,
      assigned: !!assignment,
    };
    if (jobId) {
      const title = jobs.titles.get(jobId);
      if (!title) value.jobUnavailable = true;
      else if (title !== value.job) value.jobTitle = title;
    }
    if (origin) {
      value.origin = origin;
      value.sourceProject = row.project;
      value.sourceJob = row.jobId;
      value.projectOverride = !!assignment?.project;
      const rule = !value.conflict && findRule(rules, value);
      if (rule) {
        value.project = rule.project;
        value.rule = rule.id;
      }
    }
    const key = responseKey(value),
      prior = sessions.get(key);
    if (!prior) sessions.set(key, value);
    else {
      const group = duplicates.get(key) ?? [prior];
      group.push(value);
      duplicates.set(key, group);
    }
  }
  let batch = 0;
  for (const s of connections?.sources ?? [])
    if (s.config.enabled) {
      const label = nameOf(s);
      for (const row of s.data?.usage ?? []) {
        add(row, s.config.source, label, s.config.id);
        if (++batch % 512 === 0) yield;
      }
    }
  for (const { data: r } of plan?.usage ?? []) {
    if (++batch % 512 === 0) yield;
    add(
      {
        ...r,
        kind: r.cost === null ? "unknown" : r.kind,
        total: r.input + r.output + r.cacheRead + r.cacheWrite,
        ...(!(r.input || r.output || r.cacheRead || r.cacheWrite) && { tokenState: "missing" as const }),
        calls: r.calls ?? null,
        tools: r.tools ?? null,
      },
      "local",
      "Manual",
    );
  }
  for (const [key, group] of duplicates) {
    sessions.set(key, collapseCopies(group));
    if (++batch % 512 === 0) yield;
  }
  // Price a response once, after reconciling all copies. A user correction
  // on one reader can never turn another reader's counters into its costs.
  function valuation(copy: Reading) {
    const rate = rates.get(rateKey(copy.source, copy))?.find((r) => r.from <= copy.day);
    if (!rate) return;
    const value = equivalentPrice(copy, rate);
    if (value !== null) return { rate, value, source: copy.label };
  }
  if (rates.size)
    for (const [key, row] of sessions) {
      if (++batch % 512 === 0) yield;
      if (row.conflict) continue;
      let priced = valuation(row);
      if (!priced && duplicates.has(key)) {
        // The same exact provider response may have only one configured
        // price. Do not mix days or borrow stale cumulative counters.
        for (const other of duplicates.get(key)!) {
          if (other.source === row.source || other.total !== row.total || other.day !== row.day) continue;
          priced = valuation(other);
          if (priced) {
            row.valuedVia = priced.source;
            break;
          }
        }
      }
      if (!priced) continue;
      row.equivalent = priced.value;
      row.equivalentRateId = priced.rate.id;
      if (row.cost === null) {
        row.cost = priced.value;
        row.kind = "estimate";
        row.rateId = priced.rate.id;
      }
    }
  return [...sessions.values()].sort((a, b) => b.at.localeCompare(a.at));
}
export type SessionGroup = {
  key: string;
  source: string;
  session: string;
  latest: string;
  earliest: string;
  total: number;
  tokenCount: number;
  partialCount: number;
  known: number;
  cost: number;
  expenses: number;
  expenseCount: number;
  estimate: number;
  estimateCount: number;
  equivalent: number;
  valued: number;
  count: number;
  duration?: number;
  runs?: boolean;
  models: Set<string>;
  projects: Set<string>;
  agents: Set<string>;
  jobs: Set<string>;
};

// A row can represent a session counter or one of many messages. Elapsed
// seconds describe overlapping spans, never an additive amount of work.
export function sessionGroups(rows: Reading[]) {
  const groups = new Map<string, SessionGroup>();
  for (const row of rows) {
    if (!row.sessionKey) continue;
    const g: SessionGroup = groups.get(row.sessionKey) ?? {
      key: row.sessionKey,
      source: row.label,
      ...(row.source === "openclaw" && { runs: true }),
      session: row.session,
      latest: row.at,
      earliest: row.at,
      count: 0,
      total: 0,
      tokenCount: 0,
      partialCount: 0,
      known: 0,
      cost: 0,
      expenses: 0,
      expenseCount: 0,
      estimate: 0,
      estimateCount: 0,
      equivalent: 0,
      valued: 0,
      models: new Set(),
      projects: new Set(),
      agents: new Set(),
      jobs: new Set(),
    };
    g.count++;
    if (row.tokenState !== "missing") {
      g.total += row.total;
      g.tokenCount++;
      if (row.tokenState === "partial") g.partialCount++;
    }
    if (g.latest < row.at) g.latest = row.at;
    if (g.earliest > row.at) g.earliest = row.at;
    if (row.elapsed !== undefined) g.duration = Math.max(g.duration ?? 0, row.elapsed);
    if (row.cost !== null) {
      g.known++;
      g.cost += row.cost;
      if (row.kind === "estimate") {
        g.estimate += row.cost;
        g.estimateCount++;
      }
      if (row.kind === "billed" || row.kind === "subscription") {
        g.expenses += row.cost;
        g.expenseCount++;
      }
    }
    if (row.equivalent !== undefined) {
      g.equivalent += row.equivalent;
      g.valued++;
    }
    if (row.project) g.projects.add(groupCaption("project", dimension(row, "project")));
    if (row.agent) g.agents.add(row.agent);
    if (row.job) g.jobs.add(row.job);
    if (row.model) g.models.add(row.model);
    groups.set(g.key, g);
  }
  return [...groups.values()];
}
export function dimension(r: Reading, d: Dimension) {
  if (d === "label") return r.origin ? usageOrigin(r.origin) : r.label || "Manual";
  if (d === "activity")
    return r.jobId || r.activity === "automation"
      ? "Automation"
      : r.activity === "subagent"
        ? "Subagent"
        : "Other or unknown";
  if (d === "job") return r.jobId || (r.activity === "automation" ? unlinkedKey : missingKey);
  if (d === "repository") return r.repoKey ? repoPrefix + r.repoKey : r.repository || missingKey;
  if (d === "project" && r.project && r.projectCandidates) return reviewPrefix + r.project;
  if (d === "kind") return costLabels[r.kind];
  return (d === "session" ? r.sessionKey : r[d]) || missingKey;
}
// Old Home bookmarks stored captions. They can identify a current key only
// when all matching records agree. Never guess between jobs or broaden a
// deleted or ambiguous caption to an unfiltered report.
export function legacyGroup(rows: Reading[], field: Dimension, caption: string) {
  let found: string | undefined;
  for (const r of rows) {
    const key = dimension(r, field);
    let old = key === missingKey ? "Unassigned" : key;
    if (field === "job")
      old = r.jobUnavailable
        ? "Unlinked automation"
        : r.jobTitle || r.job || (r.activity === "automation" ? "Unlinked automation" : "Unassigned");
    else if (field === "repository")
      old = r.repository || (r.repoKey ? "Repository · " + r.repoKey.slice(0, 12) : "Unassigned");
    else if (field === "project") old = r.project || "Unassigned";
    if (old !== caption) continue;
    if (found && found !== key) return unavailableKey;
    found = key;
  }
  return found ?? unavailableKey;
}

export function usageCaptions(rows: Reading[], field: Dimension) {
  const labels = new Map<string, string>();
  for (const row of rows) {
    const key = dimension(row, field);
    if (!labels.has(key)) labels.set(key, groupCaption(field, key, row));
  }
  return groupAliases(field, labels);
}

export function groupBy(
  rows: Reading[],
  field: Dimension | "day",
  metric: Metric | "cost",
  aliases?: ReadonlyMap<string, string>,
) {
  const map = new Map<
    string,
    { key: string; label: string; value: number; count: number; reported: number; partial?: boolean }
  >();
  for (const row of rows) {
    const key = field === "day" ? row.day : dimension(row, field);
    const prior = map.get(key) ?? {
      key,
      label: aliases?.get(key) ?? groupCaption(field, key, row),
      count: 0,
      value: 0,
      reported: 0,
    };
    prior.count++;
    const amount = metricValue(row, metric);
    if (amount !== null) {
      prior.value += amount;
      prior.reported++;
      if (metric === "total" && row.tokenState === "partial") prior.partial = true;
    }
    map.set(key, prior);
  }
  if (!aliases && (field === "job" || field === "repository" || field === "session")) {
    const labels = groupAliases(field, new Map([...map].map(([key, group]) => [key, group.label])));
    for (const group of map.values()) group.label = labels.get(group.key)!;
  }
  return [...map.values()].sort((a, b) =>
    field === "day"
      ? a.key.localeCompare(b.key)
      : b.value - a.value ||
        Number(!!b.reported) - Number(!!a.reported) ||
        a.label.localeCompare(b.label) ||
        a.key.localeCompare(b.key),
  );
}
export function summarize(rows: Reading[]) {
  let tokenCount = 0,
    partialCount = 0,
    tokens = 0,
    known = 0,
    billed = 0,
    estimate = 0,
    subscription = 0;
  let billedCount = 0,
    subscriptionCount = 0,
    estimateCount = 0,
    valued = 0,
    equivalent = 0;
  let background = 0,
    backgroundPartial = false,
    backgroundRows = 0,
    copies = 0;
  // The field list is fixed. Look up each accumulator once per summary
  // instead of reading and updating a Map for every field of every row.
  const counters = (Object.keys(fields) as Field[]).map((field) => ({ field, n: 0, total: 0 }));
  const sessions = new Set<string>();
  for (const row of rows) {
    if (row.tokenState !== "missing") {
      tokens += row.total;
      tokenCount++;
      if (row.tokenState === "partial") partialCount++;
    }
    if (row.sessionKey) sessions.add(row.sessionKey);
    if (row.cost !== null) {
      known++;
      if (row.kind === "estimate") {
        estimate += row.cost;
        estimateCount++;
      }
      if (row.kind === "billed") {
        billed += row.cost;
        billedCount++;
      }
      if (row.kind === "subscription") {
        subscription += row.cost;
        subscriptionCount++;
      }
    }
    if (row.equivalent !== undefined) {
      equivalent += row.equivalent;
      valued++;
    }
    if (row.tokenState !== "missing" && (row.jobId || row.activity === "automation")) {
      background += row.total;
      backgroundRows++;
      if (row.tokenState === "partial") backgroundPartial = true;
    }
    copies += (row.copies ?? 1) - 1;
    for (const bucket of counters) {
      const field = bucket.field;
      const amount = row[field];
      if (amount === null || (row.tokenState === "missing" && field !== "calls" && field !== "tools"))
        continue;
      bucket.n++;
      bucket.total += amount;
    }
  }
  const counts = new Map<Field, { n: number; total: number }>();
  for (const { field, n, total } of counters) if (n) counts.set(field, { n, total });
  return {
    tokens,
    tokenCount,
    partialCount,
    known,
    sessions: sessions.size,
    billed,
    estimate,
    subscription,
    expenses: billed + subscription,
    expenseCount: billedCount + subscriptionCount,
    billedCount,
    subscriptionCount,
    estimateCount,
    valued,
    equivalent,
    background,
    backgroundRows,
    backgroundPartial,
    copies,
    cost: billed + estimate + subscription,
    counts,
  };
}
export const budgetOptions = {
  expenses: "Recorded spend",
  billed: "Reported charges",
  estimate: "Estimates only",
  equivalent: "API equivalent",
};
export type BudgetBasis = keyof typeof budgetOptions;
export function monthStats(
  rows: Reading[],
  today: string,
  budget: number,
  basis: BudgetBasis | "cost" = "cost",
  limited?: ReadonlySet<string>,
) {
  const first = today.slice(0, 8) + "01";
  const month = rows.filter((r) => r.day >= first && r.day <= today);
  const sum = summarize(month);
  const day = Number(today.slice(8));
  const days = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 0)).getUTCDate();
  const known =
    basis === "expenses"
      ? sum.expenseCount
      : basis === "billed"
        ? sum.billedCount
        : basis === "estimate"
          ? sum.estimateCount
          : basis === "equivalent"
            ? sum.valued
            : sum.known;
  const total = sum[basis];
  // Fixed subscription entries count once. Price-equivalent projections are
  // token-based, even if a subscription charge also accompanies the same row.
  const fixed = basis === "expenses" || basis === "cost" ? sum.subscription : 0;
  const dates = new Set<string>();
  let last = "", reliable = true;
  for (const row of month) {
    if (metricValue(row, basis) === null) {
      if (missingMetric(row, basis)) reliable = false;
      continue;
    }
    if (row.conflict || limited?.has(sourceId(row))) reliable = false;
    if (row.kind === "subscription" && basis !== "equivalent") continue;
    if (reliable && !datedCounter(row)) reliable = false;
    dates.add(row.day);
    if (row.day > last) last = row.day;
  }
  const pricedDays = dates.size;
  const projection =
    reliable && pricedDays >= Math.max(3, measuredDaysNeeded(day)) && Number(last.slice(8)) >= day - 1
      ? fixed + ((total - fixed) * days) / day
      : null;
  return {
    sum,
    count: month.length,
    pricedDays,
    projection,
    known,
    total,
    used: budget && known ? (total / budget) * 100 : null,
  };
}
export function csv(rows: Reading[]) {
  const keys = [
    "at",
    "day",
    "source",
    "label",
    "provider",
    "model",
    "project",
    "agent",
    "job",
    "session",
    "elapsed",
    "total",
    "input",
    "output",
    "cacheRead",
    "cacheWrite",
    "reasoning",
    "calls",
    "tools",
    "cost",
    "kind",
    "assigned",
    "rateId",
    "equivalent",
    "equivalentRateId",
    "tokenState",
    "cacheWrite1h",
    "activity",
    "attribution",
    "copies",
    "chargeFrom",
    "conflict",
  ] as const;
  const quote = (v: unknown) => {
    let str = v == null ? "" : String(v);
    if (typeof v === "string" && credentialText(v)) str = "[private]";
    if (typeof v === "string" && /^\s*[=+\-@]/.test(str)) str = "'" + str;
    return '"' + str.replace(/"/g, '""') + '"';
  };
  return [
    keys.join(","),
    ...rows.map((row) =>
      keys
        .map((key) =>
          quote(
            row.tokenState === "missing" &&
              ["total", "input", "output", "cacheRead", "cacheWrite", "reasoning"].includes(key)
              ? null
              : row[key],
          ),
        )
        .join(","),
    ),
  ].join("\r\n");
}

// Map the recorded time, without spreading a multi-day session over invented buckets.
export function hourCell(row: Reading) {
  return ((new Date(row.day + "T12:00Z").getUTCDay() + 6) % 7) * 24 + row.hour;
}
export function hourly(rows: Reading[], metric: Metric | "cost") {
  const cells = Array.from({ length: 168 }, (): {
    value: number; reports: number; records: number; partial?: boolean;
  } => ({ value: 0, reports: 0, records: 0 }));
  // Readings are generally ordered by date. Resolve the local weekday
  // once per run of equal dates, including repeated daylight-saving hours.
  let day: string | undefined,
    offset = 0;
  for (const row of rows) {
    if (row.day !== day) {
      day = row.day;
      offset = hourCell(row) - row.hour;
    }
    const c = cells[offset + row.hour];
    c.records++;
    const v = metricValue(row, metric);
    if (v === null) continue;
    c.reports++;
    c.value += v;
    if (metric === "total" && row.tokenState === "partial") c.partial = true;
  }
  return cells;
}
export function warningLevel(used: number | null) {
  return used === null ? undefined : [100, 90, 75, 50].find((n) => used >= n);
}
export function usageSpike(rows: Reading[], today: string, limited?: ReadonlySet<string>) {
  const lastWeek = new Date(Date.parse(today + "T00:00Z") - 7 * 86400000).toISOString().slice(0, 10);
  const prior = new Map<string, number>();
  const before = new Set<string>(), now = new Set<string>();
  let current = 0;
  for (const row of rows) {
    if (row.day < lastWeek || row.day > today) continue;
    const value = metricValue(row, "total");
    if (value === null && !missingMetric(row, "total")) continue;
    const id = sourceId(row);
    if (value === null || row.conflict || row.tokenState || limited?.has(id) || !datedCounter(row)) return null;
    if (row.day === today) {
      now.add(id);
      current += value;
    } else {
      before.add(id);
      prior.set(row.day, (prior.get(row.day) ?? 0) + value);
    }
  }
  const active = [...prior.values()].filter(Boolean);
  if (current < 100 || active.length < measuredDaysNeeded(7) || !sameSources(before, now)) return null;
  const total = active.reduce((a, b) => a + b, 0);
  if (total < 100 || !Number.isSafeInteger(total) || !Number.isSafeInteger(current)) return null;
  const mean = total / active.length;
  return current >= 2 * mean
    ? { percent: Math.round((current / mean - 1) * 100), days: active.length }
    : null;
}
