import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";

const { dimension, groupBy, legacyGroup, readings, sessionGroups, summarize, usageCaptions } =
  await moduleAt("src/shared/analytics.ts");
const { automationChoices, missingKey, unlinkedKey, unavailableKey, usageJobs, providerModels } =
  await moduleAt("src/shared/usage-groups.ts");
const { groupLink, linkedGroup, linkedUsage } = await moduleAt("src/shared/usage-link.ts");
const { periods } = await moduleAt("src/lib/insight-data.ts");
const { usageFacts, combineInvestment } = await moduleAt("src/lib/insight-usage.ts");
const { newPlanner, usageEntry } = await moduleAt("src/shared/planner.ts");
const { projectMatcher } = await moduleAt("src/shared/attribution.ts");
const { getJobs, observedRuns } = await moduleAt("src/studio/operations.ts");
const { runFacts } = await moduleAt("src/studio/insight-progress.ts");

const first = "12222222-1234-4234-8123-100000000001";
const second = "12222222-1234-4234-8123-100000000002";
const local = (id, title = "Nightly") => ({ data: { id, title, agent: "Bench" } });
const saved = {
  ...newPlanner(),
  jobs: [local(second), local(first)],
  usage: ["Unassigned", "", "Unassigned", "Other"].map((name, i) => ({
    data: {
      id: "83333333-1234-4234-8123-10000000000" + i,
      at: "2025-01-0" + (i + 2) + "T09:00:00Z",
      provider: "Example",
      project: name,
      agent: name,
      model: name,
      session: "test-" + i,
      input: [600, 100, 200, 100][i],
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
      kind: "billed",
      cost: [6, 1, 2, 1][i],
      jobId: i % 2 ? second : first,
    },
  })),
};
const rows = readings(saved, undefined, "UTC");
const facts = (rows) =>
  usageFacts(periods("2025-01-06", 7, { items: [], projects: [] }, saved, rows), String);
const select = (rows, field, key) => rows.filter((r) => dimension(r, field) === key);
const check = (set, field) => {
  const groups = groupBy(set, field, "total");
  assert.equal(new Set(groups.map((g) => g.label)).size, groups.length);
  const captions = usageCaptions(set, field);
  for (const { key, label, count, value } of groups) {
    assert.equal(captions.get(key), label);
    assert(!/[\x00-\x1f]/.test(label));
    const selected = select(set, field, key);
    assert.equal(selected.length, count);
    assert.equal(summarize(selected).tokens, value);
    if (field !== "session") {
      const link = decodeURIComponent(encodeURIComponent(groupLink(30, field, key)));
      assert.deepEqual(linkedGroup(link), { period: "30", filters: { [field]: key } });
    }
  }
  return groups;
};
test("literal Unassigned, All, escape quotes and marker-like labels remain exact, including financial totals", () => {
  assert.equal(usageEntry.safeParse(saved.usage[0].data).success, true);
  assert.equal(usageEntry.safeParse({ ...saved.usage[0].data, project: missingKey }).success, false);
  for (const field of ["project", "agent", "model", "provider"]) {
    const set = rows.map((r) => ({ ...r, [field]: r.project }));
    const groups = check(set, field);
    const literal = groups.find((g) => g.key === "Unassigned");
    const absent = groups.find((g) => g.key === missingKey);
    assert.equal(literal.value, 800);
    assert.equal(absent.value, 100);
    assert.equal(groupBy(set, field, "billed").find((g) => g.key === "Unassigned").value, 8);
    assert.equal(legacyGroup(set, field, "Unassigned"), unavailableKey);
    assert.equal(legacyGroup(set, field, "Other"), "Other");
    assert.equal(
      legacyGroup(
        set.filter((r) => !r[field]),
        field,
        "Unassigned",
      ),
      missingKey,
    );
    const names = ["All", "“All”", "“Unassigned”", "Unlinked · Real", "Unlinked automation", "Unavailable"];
    const all = check([...set, ...names.map((name) => ({ ...rows[0], [field]: name }))], field);
    assert.equal(all.length, groups.length + names.length);
    assert(!all.some((g) => g.label === "All"));
  }
});

test("unconfirmed source labels cannot borrow project assignments, links or lead an Insight", () => {
  const uncertain = projectMatcher([])({
    ...rows[0],
    sourceProject: "Unassigned",
    project: "Unassigned",
    origin: first,
    source: "agentFeed",
    total: 1800,
  });
  assert.deepEqual(uncertain.projectCandidates, []);
  const set = [...rows, uncertain];
  const groups = check(set, "project");
  assert.equal(groups.length, 4);
  assert.equal(groups.find((g) => g.key === "Unassigned").value, 800);
  const canonical = set.filter((r) => r.project === "Unassigned" && !r.projectCandidates);
  assert.deepEqual(select(set, "project", "Unassigned"), canonical);
  assert(!facts(set).some((f) => f.id === "tokens-project"));
  for (const field of ["project", "model", "agent"]) {
    const fact = facts(rows).find((f) => f.id === "tokens-" + field);
    assert.match(fact.message, /80%/);
    const key = linkedUsage(fact.target, "2025-01-07").filters[field];
    assert.equal(key, "Unassigned");
    assert.equal(summarize(select(rows, field, key)).tokens, 800);
  }
  const time = { id: "invested", rows: [{ label: "Unassigned", value: "1h" }] };
  const usage = facts(rows).find((f) => f.id === "tokens-project");
  assert.equal(combineInvestment([time, usage])[0].id, "linked-usage");
  time.rows[0].label = "“Unassigned”";
  assert.equal(combineInvestment([time, usage]).length, 2);
});
test("duplicate job titles, stale IDs, explicit background work and an empty automation field are separate", () => {
  const extra = [
    { ...rows[0], jobId: "stale1", job: "Unavailable automation", jobUnavailable: true, total: 90 },
    { ...rows[0], jobId: "stale2", job: "Unavailable automation", jobUnavailable: true, total: 100 },
    { ...rows[0], jobId: undefined, job: "", activity: "automation", total: 75 },
    { ...rows[0], jobId: undefined, job: "", total: 50 },
  ];
  const all = [...rows, ...extra];
  const jobs = check(all, "job");
  assert.equal(jobs.length, 6);
  assert.equal(jobs.find((g) => g.key === unlinkedKey).value, 75);
  assert.equal(jobs.find((g) => g.key === missingKey).value, 50);
  assert.equal(jobs.find((g) => g.key === first).value, 800);
  assert.deepEqual(groupBy([...all].reverse(), "job", "total"), jobs);
  assert.equal(legacyGroup(rows, "job", "Nightly"), unavailableKey);
  const before = groupLink(7, "job", second);
  const renamed = readings({ ...saved, jobs: [local(first), local(second, "Renamed")] }, undefined, "UTC");
  assert.equal(legacyGroup(renamed, "job", "Nightly"), first);
  assert.equal(select(renamed, "job", linkedGroup(before).filters.job)[0].job, "Renamed");
  const auto = facts(all).find((f) => f.id === "automated");
  assert.match(auto.message, /63%/);
  assert.deepEqual(linkedUsage(auto.target, "2025-01-07").filters, { job: first });
  assert.equal(summarize(all).background, 1265);
  const session = sessionGroups(rows.map((r) => ({ ...r, sessionKey: rows[0].sessionKey })))[0];
  assert.equal(session.jobs.size, 2);
  assert.equal(usageJobs({ ...saved, jobs: [local(first)] }).labels.get(first), "Nightly");
});
test("reader job and session IDs stay scoped when names, titles, short prefixes and session names all repeat", () => {
  const connection = (id, x) => ({
    config: { id, source: "agentFeed", enabled: true, label: "Runner" },
    data: {
      jobs: [
        { id: "one", name: "Nightly" },
        { id: "two", name: "Nightly" },
      ],
      usage: ["one", "two"].map((job, i) => ({
        ...saved.usage[i].data,
        id: id + job,
        total: x + i,
        input: x + i,
        session: "shared",
        jobId: id + ":" + job,
      })),
    },
  });
  const a = connection(first, 120),
    b = connection(second, 520);
  const projects = {
    jobs: [local("a", "Nightly · 1"), local("b"), local("c"), local("d", "Unlinked automation")],
  };
  const source = { sources: [a, b] };
  const all = readings(newPlanner(), source, "UTC");
  const jobs = check(all, "job");
  assert.equal(jobs.length, 4);
  assert.equal(check(all, "session").length, 2);
  assert.deepEqual(groupBy(readings(newPlanner(), { sources: [b, a] }, "UTC"), "job", "total"), jobs);
  assert.equal(legacyGroup(all, "job", all[0].jobTitle), unavailableKey);
  const { labels } = usageJobs(projects, source);
  assert.equal(new Set([...labels.values(), "Unlinked automation"]).size, 9);
  assert.equal(labels.get("a"), "Nightly · 1");
  assert.equal(labels.get("b"), "Nightly · 2");
  assert.equal(labels.get("c"), "Nightly · 3");
  const manual = { jobs: [{ data: { id: "local", title: "Nightly", agent: "Bench" } }] };
  const clash = {
    sources: [{ ...a, config: { ...a.config, label: "Bench" }, data: { jobs: [a.data.jobs[0]], usage: [] } }],
  };
  assert.equal(new Set(automationChoices(manual, clash).map(([, label]) => label)).size, 2);
  const assigned = readings(
    {
      ...projects,
      assignments: [{ data: { session: "shared", source: "agentFeed", origin: second, jobId: "b" } }],
    },
    source,
    "UTC",
  );
  const matched = select(assigned, "job", "b");
  assert.equal(matched.length, 2);
  assert(matched.every((r) => r.origin === second && r.job === labels.get("b")));
  assert.equal(summarize(assigned).tokens, summarize(all).tokens);
});

test("repository evidence keeps all 64 characters internally, short labels never decide identity", () => {
  const keys = ["a".repeat(63) + "0", "a".repeat(63) + "1"];
  const set = rows.map((r, i) => ({ ...r, repoKey: keys[i % 2] }));
  const groups = check(set, "repository");
  assert.deepEqual(
    groups.map((g) => g.value),
    [800, 200],
  );
  assert(!groups.some((g) => g.label.includes("a".repeat(13))));
  assert.deepEqual(groupBy([...set].reverse(), "repository", "total"), groups);
  const filtered = groupBy(
    select(set, "repository", groups[0].key),
    "repository",
    "total",
    usageCaptions(set, "repository"),
  );
  assert.deepEqual(filtered, [groups[0]]);
  assert.equal(legacyGroup(set, "repository", "Repository · aaaaaaaaaaaa"), unavailableKey);
  const named = set.map((r, i) => ({ ...r, repository: i % 2 ? "example/b" : "example/a" }));
  assert.equal(legacyGroup(named, "repository", "example/a"), dimension(set[0], "repository"));
  assert.equal(check(named, "repository")[0].key, groups[0].key);
});
test("group links validate field, date window, marker and literal Unicode, with no executable key names", () => {
  for (const label of ["model:O4:pro", "Unassigned", "A/B", 'x"\\y #/?', "予定 → 🧪", "All", "__proto__"])
    assert.deepEqual(linkedGroup(groupLink(7, "model", label)), { period: "7", filters: { model: label } });
  assert(groupLink(7, "job", "x").length > 48);
  assert.deepEqual(linkedGroup(groupLink("all", "project", "Atlas")), {
    period: "all",
    filters: { project: "Atlas" },
  });
  for (const malformed of [
    groupLink(90, "model", "M"),
    groupLink(7, "model", ""),
    groupLink(7, "__proto__", "bad"),
    groupLink(7, "project", unlinkedKey),
    groupLink(7, "job", "bogus\nid"),
    groupLink(7, "model", "\x1funknown"),
    groupLink(7, "model", "x".repeat(256) + "a"),
    "usage-group/v1/[]",
    "usage-group/v1/bogus",
  ])
    assert.equal(linkedGroup(malformed), undefined);
});
test("human-readable separators cannot merge distinct provider/model pairs or their partial flags", () => {
  const base = rows[0];
  const values = providerModels([
    { ...base, provider: "Tool · Local", model: "Engine", total: 3, tokenState: "partial" },
    { ...base, provider: "Tool", model: "Local · Engine", total: 2 },
    { ...base, provider: "Tool", model: "Local · Engine", total: 3 },
    { ...base, provider: "Tool", model: "Local", total: 6 },
    { ...base, provider: "Other", model: "Missing", total: 0, tokenState: "missing" },
  ]);
  assert.equal(new Set(values.map((v) => v.label)).size, 3);
  assert.deepEqual(
    values.map((v) => [v.value, v.partial]),
    [
      [6, false],
      [5, false],
      [3, true],
    ],
  );
  assert.equal(values[0].label, "Tool · Local");
});

test("automation list, execution evidence, and AI aliases identify the same actions without changing records", () => {
  const logs = (failed) =>
    [2, 3, 4].map((n, i) => ({
      at: "2025-01-0" + n + "T10:00:00Z",
      result: failed && i < 2 ? "failed" : "success",
      note: "",
    }));
  const jobs = saved.jobs.map(({ data }) => ({ data: { ...data, history: logs(data.id === first) } }));
  const plan = { ...saved, jobs };
  const names = usageJobs(plan).labels;
  assert(getJobs(plan).every((job) => job.name === names.get(job.id)));
  assert(jobs.every(({ data }) => data.title === "Nightly"));
  const facts = runFacts({ first: "2025-01-01", last: "2025-01-07", days: 7 }, plan);
  assert.equal(facts[0].target, first);
  assert(facts[0].message.startsWith(names.get(first)));
  const sources = {
    sources: [first, second].map((id) => ({
      config: { id, source: "agentFeed", enabled: true, label: "Runner" },
      data: {
        jobs: [{ id: "x", name: "Runner", last: "2025-01-05T05:30:00Z", status: "success" }],
        usage: [],
      },
    })),
  };
  const visible = getJobs(undefined, sources);
  assert.equal(new Set(visible.map((job) => job.name)).size, 2);
  assert(visible.every((job) => job.name === usageJobs(undefined, sources).labels.get(job.id)));
  assert(
    observedRuns(sources).every((run) => visible.some((job) => job.name === run.name && job.id === run.id)),
  );
});
test("source names cannot impersonate the reset choice or an unavailable reader", async () => {
  const { legacyOrigin, originCaption, originNames, usageOrigin } = await moduleAt("src/shared/usage-origin.ts");
  const labels = ["All", "Unavailable", "“All”"];
  const names = originNames(labels.map((label, i) => ({ config: { id: "reader" + i, label } })));
  const captions = labels.map((label, i) => {
    const key = usageOrigin("reader" + i);
    assert.equal(legacyOrigin(names, label), key);
    return originCaption(names, key);
  });
  assert.equal(new Set([...captions, "All", originCaption(names, "deleted")]).size, 5);
});
