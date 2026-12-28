import { activityTrend } from "@shared/usage-period";
import { dimension, groupBy, summarize, type Reading } from "@shared/analytics";
import { sourceId } from "@shared/usage-evidence";
import { usageLink } from "@shared/usage-link";
import { groupCaption, identified } from "@shared/usage-groups";
import { counted } from "@shared/wording";
import { amount, dailyRows, percent, type Insight, type Periods } from "./insight-data";

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 2 }).format;
const known = (row: Reading) => row.tokenState !== "missing";
function comparable(s: Periods, limited?: ReadonlySet<string>) {
  if (s.tokens < 100 || s.then.tokens < 100) return false;
  const range = {
    first: s.first,
    last: s.last,
    previous: { first: s.prior[0].day, last: s.prior[s.days - 1].day },
    valid: true,
  };
  return activityTrend(s.used, s.previous, "total", range, limited).percent !== null;
}
const tokenBasis =
  "Records follow their source timestamp. Session totals follow the latest activity and may include earlier work. Missing counters are excluded.";
const chargeBasis =
  "Reported charges include manual charge entries. Subscription fees, API equivalents and separate organization reports are excluded.";
const daysWith = (rows: Reading[]) => new Set(rows.map((r) => r.day)).size;
function split(
  rows: Reading[],
  dimension: "project" | "model" | "agent" | "provider" | "job",
  metric: "total" | "billed",
) {
  const groups = groupBy(rows, dimension, metric);
  const top = groups[0];
  if (!top || !identified(top.key) || top.value <= 0 || top.value === groups[1]?.value) return;
  return { top, groups: groups.filter((g) => g.reported > 0) };
}
// Look inside a reliable trend. A single burst on one day, a missing
// baseline, a tie or a project with changed sources should not be named.
function projectChange(s: Periods, limited?: ReadonlySet<string>) {
  const groups = new Map<string, { recent: Reading[]; prior: Reading[] }>();
  function add(data: Reading[], side: "recent" | "prior") {
    for (const row of data) {
      const name = dimension(row, "project");
      if (!identified(name) || row.assignmentConflict?.length || row.projectCandidates) continue;
      let group = groups.get(name);
      if (!group) {
        group = { recent: [], prior: [] };
        groups.set(name, group);
      }
      group[side].push(row);
    }
  }
  add(s.used, "recent");
  add(s.previous, "prior");
  const shift = s.tokens - s.then.tokens;
  const changes = [];
  for (const [name, { recent, prior }] of groups) {
    if (Math.min(recent.length, prior.length) < Math.ceil(0.7 * s.days)) continue;
    const trend = activityTrend(
      recent,
      prior,
      "total",
      {
        first: s.first,
        last: s.last,
        previous: { first: s.prior[0].day, last: s.prior[s.days - 1].day },
        valid: true,
      },
      limited,
    );
    const n = trend.difference;
    if (
      n === null ||
      !trend.prior.value ||
      Math.sign(n) !== Math.sign(shift) ||
      Math.abs(n) < Math.max(100, Math.abs(shift) * 0.35)
    )
      continue;
    changes.push({
      name,
      n,
      prior: trend.prior.value,
      recent: trend.now.value,
      days: trend.now.days,
      earlier: trend.prior.days,
    });
  }
  changes.sort((a, b) => Math.abs(b.n) - Math.abs(a.n));
  if (!changes.length || changes[0].n === changes[1]?.n) return;
  const best = changes[0];
  return {
    label:
      groupCaption("project", best.name) +
      " · " +
      amount(Math.abs(best.n)) +
      (best.n > 0 ? " more" : " fewer") +
      " tokens",
    area: "usage" as const,
    action: "See project records",
    target: usageLink(s, "total", ["project", best.name]),
    how:
      "Largest matching project change in this direction among comparable projects. " +
      amount(best.prior) +
      " → " +
      amount(best.recent) +
      " tokens, measured on " +
      best.earlier +
      " and " +
      best.days +
      " dates. Other projects can move in the opposite direction.",
  };
}

export function usageFacts(s: Periods, money: (usd: number) => string, limited?: ReadonlySet<string>) {
  const facts: Insight[] = [];
  if (!s.used.length || s.used.some((r) => limited?.has(sourceId(r)))) return facts;
  const sum = summarize(s.used),
    tokens = sum.tokens;
  const trustworthy =
    Number.isSafeInteger(tokens) && !s.partial && !s.used.some((r) => r.conflict && known(r));
  const weeks = s.days + " complete days";
  if (trustworthy && tokens >= 100 && s.tokenRecords >= 3 && s.recent.filter((d) => d.records).length >= 2) {
    for (const field of ["project", "model", "agent"] as const) {
      const parts = split(s.used, field, "total");
      if (!parts) continue;
      const { top, groups } = parts;
      if (groups.length < 2 || top.value < 0.35 * tokens || top.value === tokens) continue;
      const share = percent(top.value, tokens);
      const explanation =
        field === "project"
          ? "Project totals reflect your current assignments, including any corrections. "
          : "";
      facts.push({
        area: "usage",
        id: "tokens-" + field,
        topic: { project: "Project share", agent: "Agent share", model: "Model mix" }[field],
        message:
          field === "agent"
            ? share + " of the recorded tokens are linked to " + top.label + "."
            : field === "model"
              ? top.label + " led the model mix with " + share + " of recorded tokens."
              : top.label + " accounted for " + share + " of the tokens recorded over " + weeks + ".",
        detail: compact(top.value) + " of " + compact(tokens) + " tokens",
        how:
          "Divide the leading " +
          field +
          "’s tokens by all recorded tokens. Unassigned usage stays in the total. " +
          explanation,
        bars: groups
          .slice(0, 4)
          .map((g) => ({ label: g.label, value: percent(g.value, tokens), n: g.value })),
        rows: groups.slice(0, 12).map((g) => ({
          label: g.label,
          value: amount(g.value),
          note: percent(g.value, tokens) + " · " + counted(g.reported, "reading"),
        })),
        note: (groups.length > 12 ? "Showing the twelve largest groups. " : "") + tokenBasis,
        target: usageLink(s, "total", [field, top.key]),
        action: "Open " + field + " usage",
      });
    }
    const automated = s.used.filter((r) => known(r) && dimension(r, "activity") === "Automation");
    const auto = automated.reduce((n, r) => n + r.total, 0);
    const jobs = split(automated, "job", "total");
    if (auto > 0 && automated.length >= 3 && daysWith(automated) >= 2) {
      const assigned =
        jobs &&
        jobs.top.value >= 0.35 * auto &&
        !automated.some((r) => r.jobId === jobs.top.key && (!r.job || r.jobUnavailable));
      if (jobs && assigned) {
        facts.push({
          area: "usage",
          id: "automated",
          topic: "Background usage",
          message:
            jobs.top.label +
            " accounted for " +
            percent(jobs.top.value, auto) +
            " of tokens in recorded automations.",
          detail: compact(jobs.top.value) + " of " + compact(auto) + " automation tokens",
          how: "Divide this automation’s total by tokens from jobs and sessions identified as automated. Unlinked automated work stays in the denominator.",
          rows: jobs.groups.slice(0, 12).map((g) => ({
            label: g.label,
            value: amount(g.value),
            note: percent(g.value, auto) + " of automation tokens",
          })),
          note: (jobs.groups.length > 12 ? "Showing the twelve largest groups. " : "") + tokenBasis,
          target: usageLink(s, "total", ["job", jobs.top.key]),
          action: "Open automation usage",
        });
      } else if (auto >= tokens * 0.1 && auto < tokens) {
        facts.push({
          area: "usage",
          id: "background",
          topic: "Background usage",
          message:
            "Recorded automations accounted for " +
            percent(auto, tokens) +
            " of the tokens over " +
            weeks +
            ".",
          detail: compact(auto) + " of " + compact(tokens) + " tokens",
          how: "Count records tagged as automated or linked to a job once. Subagents without that evidence are a separate group.",
          rows: groupBy(s.used, "activity", "total")
            .filter((g) => g.reported)
            .map((g) => ({ label: g.label, value: amount(g.value) })),
          note: tokenBasis,
          target: usageLink(s, "total", ["activity", "Automation"]),
          action: "Open automation usage",
        });
      }
    }
    if (
      comparable(s, limited) &&
      Number.isSafeInteger(s.then.tokens) &&
      Math.abs(tokens - s.then.tokens) >= 0.15 * s.then.tokens
    ) {
      const change = percent(Math.abs(tokens - s.then.tokens), s.then.tokens);
      facts.push({
        area: "usage",
        id: "token-change",
        topic: "Token trend",
        message:
          "You recorded " +
          change +
          (tokens > s.then.tokens ? " more" : " fewer") +
          " tokens than in the previous " +
          s.days +
          " days.",
        detail: compact(s.then.tokens) + " → " + compact(tokens) + " tokens",
        how: "Compare recorded totals across the same source set. Both periods have readings on at least 70% of days. Changes use the earlier period as their base.",
        bars: [
          { label: "Previous period", value: amount(s.then.tokens), n: s.then.tokens },
          { label: "Selected period", value: amount(tokens), n: tokens },
        ],
        companion: projectChange(s, limited),
        rows: dailyRows(s, "tokens"),
        note:
          "Incomplete, conflicting or long-running session counters prevent this comparison. Blank days are unknown. " +
          tokenBasis,
        target: usageLink(s, "total"),
        action: "Compare AI usage",
      });
    }
  }
  if (sum.billed > 0 && sum.billedCount >= 2) {
    const costs = split(s.used, "provider", "billed");
    const paid = s.used.filter((r) => r.kind === "billed" && r.cost !== null);
    if (costs && costs.groups.length > 1 && costs.top.value >= 0.45 * sum.billed && daysWith(paid) >= 2) {
      facts.push({
        area: "usage",
        id: "charges",
        topic: "Reported charges",
        message:
          costs.top.label +
          " accounted for " +
          money(costs.top.value) +
          " of " +
          money(sum.billed) +
          " in reported charges.",
        detail: counted(sum.billedCount, "charge record") + " · " + weeks,
        how: "Total only charge records dated in this window and group them by provider.",
        rows: costs.groups
          .slice(0, 12)
          .map((g) => ({
            label: g.label,
            value: money(g.value),
            note: counted(g.reported, "charge record"),
          })),
        note: (costs.groups.length > 12 ? "Showing the twelve largest groups. " : "") + chargeBasis,
        target: usageLink(s, "billed"),
        action: "Inspect charges",
      });
    }
  }
  const priced = s.used.filter((r) => r.equivalent !== undefined && r.tokenState !== "missing");
  const valued = priced.reduce((n, r) => n + r.total, 0);
  if (
    trustworthy &&
    tokens >= 100 &&
    sum.equivalent > 0 &&
    priced.length >= 3 &&
    valued >= tokens * 0.5 &&
    daysWith(priced) >= 2
  ) {
    const groups = groupBy(s.used, "model", "equivalent").filter((g) => g.reported);
    facts.push({
      area: "usage",
      id: "rates",
      topic: "At API rates",
      message:
        "At your saved rates, " +
        compact(valued) +
        " recorded tokens have an estimated API value of " +
        money(sum.equivalent) +
        ".",
      detail: percent(valued, tokens) + " of tokens priced · Estimate",
      how: "Include only records with an applicable model rate and sufficient counters. Rates are matched to the recording date.",
      rows: groups
        .slice(0, 12)
        .map((g) => ({ label: g.label, value: money(g.value), note: counted(g.reported, "priced record") })),
      note:
        (groups.length > 12 ? "Showing the twelve largest groups. " : "") +
        "This is a hypothetical API equivalent. It does not measure spending or plan allowance.",
      target: usageLink(s, "equivalent"),
      action: "Check API estimates",
    });
  }
  if (sum.subscription > 0 && (sum.subscriptionCount >= 2 || sum.billed > 0)) {
    facts.push({
      area: "usage",
      id: "plans",
      topic: "Subscription fees",
      message:
        "Recorded subscription fees came to " +
        money(sum.subscription) +
        (sum.billed > 0
          ? ". Separate reported charges came to " + money(sum.billed) + "."
          : " over " + weeks + "."),
      detail: counted(sum.subscriptionCount, "subscription entry", "subscription entries"),
      how: "Add only subscription entries with a recorded amount. Each fee counts on its recorded date.",
      rows: groupBy(s.used, "provider", "subscription")
        .filter((g) => g.reported)
        .slice(0, 12)
        .map((g) => ({
          label: g.label,
          value: money(g.value),
          note: counted(g.reported, "entry", "entries"),
        })),
      note:
        "Showing up to twelve providers. No fee is inferred from token use or remaining quota. " +
        chargeBasis,
      target: usageLink(s, "subscription"),
      action: "Inspect fees",
    });
  }
  return facts;
}

// When a single project leads two categories, make the shared context clear
// without implying causation or combining incompatible units. Operate after
// topic filtering so this never brings a hidden topic back onto the screen.
export function combineInvestment(rows: Insight[]) {
  const work = rows.find((f) => f.id === "invested");
  const usage = rows.find((f) => f.id === "tokens-project");
  if (
    !work ||
    !usage ||
    !work.rows.length ||
    !usage.rows.length ||
    groupCaption("project", work.rows[0].label) !== usage.rows[0].label
  )
    return rows;
  const time = work.rows[0];
  const combined: Insight = {
    ...usage,
    id: "linked-usage",
    message: usage.message + " You also logged " + time.value + " there.",
    companion: {
      label: time.label + " · " + work.detail,
      how: work.how,
      area: "time",
      target: work.target,
      action: "See project time",
    },
  };
  return rows.filter((r) => r !== work).map((r) => (r === usage ? combined : r));
}
