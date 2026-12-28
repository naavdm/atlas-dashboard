import assert from "node:assert/strict";
import { test } from "node:test";
import { moduleAt } from "./modules.mjs";

const { setupClientPlan, parseProposal, setupPrompt } = await moduleAt("src/shared/setup-plan.ts");
const { readyConnections, reviewSelection, suggestedLayout, sourceWidgets } = await moduleAt(
  "src/studio/setup/suggestions.ts",
);
const { sourceSummary } = await moduleAt("src/shared/connections.ts");
const { standard, widgetIds } = await moduleAt("src/components/home/home-layout.ts");
const { builderSlots, setupNeeds } = await moduleAt("src/shared/setup-needs.ts");

const at = new Date(Date.now() - 3_600_000).toISOString();
const read = (source, data = {}) => ({
  config: { source, enabled: true, minutes: 5 },
  updated: Date.now(),
  data: { usage: [], jobs: [], items: [], ...data },
});
const api = sourceSummary(read("openai", { usage: [{ at, total: 45, model: "Sample" }] }));
const site = read("site");
site.config.history = true;
site.observations = [{ at, result: "success" }];
const repo = read("github", {
  items: ["issue", "review", "commit", "release"].map((kind) => ({ kind })),
});
const sources = [
  api,
  repo,
  site,
  read("weather"),
  read("docker"),
  read("oneDrive", { capacity: [{}] }),
  read("hermes", { agent: {}, jobs: [{}] }),
];
const planner = { agents: [], jobs: [], usage: [], goals: [], time: [], routines: [] };
const evidence = {
  planner,
  connections: sources,
  personal: true,
  quota: true,
  calendars: true,
  deadline: true,
  preview: false,
  tasks: { projects: [{}], items: [{}] },
};
const plan = {
  version: 1,
  aims: ["build", "personal", "usage"],
  screen: "desk",
  tracking: "both",
  tools: sources.map((s) => s.config.source),
};
const widgets = (...ids) => ids.map((id) => ({ id, lane: "left", size: "small" }));
const layout = (params = {}, options = {}, policy = "suggest") =>
  suggestedLayout(
    standard,
    parseProposal(JSON.stringify({ ...plan, ...params })),
    { ...evidence, ...options },
    policy,
  );

test("each advertised widget can be proposed, and unsupported choices have actionable reasons", () => {
  const guide = setupPrompt();
  const ids = setupClientPlan.shape.widgets.unwrap().element.shape.id.options;
  assert.deepEqual(
    ids,
    widgetIds.filter((id) => !builderSlots.includes(id)),
  );
  for (const id of widgetIds) {
    const params = { widgets: widgets(id) };
    const manual = builderSlots.includes(id);
    assert.equal(setupClientPlan.safeParse({ ...plan, ...params }).success, !manual, id);
    const review = layout(params);
    if (manual) {
      assert(!guide.includes(id));
      assert.deepEqual(review.held, [id]);
      assert.match(setupNeeds[id], /Widget Library/);
      continue;
    }
    assert(guide.includes(id));
    assert.deepEqual(review.held, [], id);
    assert.deepEqual(review.picked, [id]);
    const empty = layout(params, {
      connections: [],
      personal: false,
      quota: false,
      deadline: false,
      preview: true,
      tasks: { projects: [], items: [] },
    });
    if (empty.held.includes(id)) {
      assert.ok(setupNeeds[id], id);
      assert(guide.includes(setupNeeds[id]));
    }
  }
  assert(!sourceWidgets(repo).includes("commits"), "automatic suggestions remain unchanged");
  assert.deepEqual(layout({ widgets: widgets("usage", "budget", "distribution", "insight") }).picked, [
    "usage",
    "budget",
    "distribution",
    "insight",
  ]);
});

test("by hand takes priority without destroying the original plan or reading unselected tools", () => {
  const manual = { ...plan, widgets: widgets("usage", "budget", "commits"), tracking: "manual" };
  const without = reviewSelection(manual);
  assert.deepEqual(without.tools, []);
  assert.deepEqual(layout(without).held, ["usage", "budget", "commits"]);
  const adjusted = reviewSelection(manual, { manual: false, selected: ["openai"] });
  assert.equal(adjusted.tracking, "both");
  assert.deepEqual(adjusted.tools, ["openai"]);
  assert.deepEqual(layout(adjusted).picked, ["usage", "budget"]);
  assert.deepEqual(layout(adjusted).held, ["commits"]);
  assert.deepEqual(manual.tools, plan.tools);
  assert.equal(manual.tracking, "manual");
  assert.deepEqual(reviewSelection(adjusted, { manual: true, selected: ["openai"] }).tools, []);
  assert.deepEqual(layout({ ...adjusted, tools: [] }).held, ["usage", "budget", "commits"]);
  assert.deepEqual(layout(adjusted, {}, "keep").layout, standard);
});

test("stale and unavailable readers cannot authorize new cards or reveal session details", () => {
  const now = Date.now();
  const chosen = { widgets: widgets("usage", "budget", "commits", "serverMonitor", "uptime") };
  const stale = [api, repo, site].map((s) => ({ ...s, updated: now - 11 * 60_000 }));
  const missing = [api, repo, site].map((s) => ({ ...s, updated: null }));
  for (const blocked of [stale, missing]) {
    const connections = readyConnections(blocked, now, "auto");
    assert.deepEqual(connections, []);
    assert.deepEqual(
      layout(chosen, { connections }).held,
      chosen.widgets.map((w) => w.id),
    );
  }
  assert.equal(api.data.usage.length, 0);
  assert(!JSON.stringify(api).includes("Sample"));
  const readable = readyConnections([api, repo, site], now, "auto");
  assert.deepEqual(layout(chosen, { connections: readable }).held, []);
  assert.deepEqual(
    layout(chosen, { connections: [] }).held,
    chosen.widgets.map((w) => w.id),
  );
});

test("evidence respects permission, private topics, existing record state and accepted proposals", () => {
  const wanted = {
    widgets: widgets("insight", "distribution", "trajectory", "budget", "uptime", "commits", "serverMonitor"),
  };
  const off = {
    connections: [
      { ...api, auth: "needed" },
      { ...repo, error: "offline" },
      { ...site, config: { ...site.config, enabled: false } },
    ],
    tasks: { projects: [{ archived: true }], items: [] },
  };
  assert.deepEqual(
    layout(wanted, off).held,
    wanted.widgets.map((w) => w.id),
  );
  const created = { ...wanted, create: { tasks: [{ title: "Deploy" }] } };
  assert.deepEqual(layout(created, off).picked, ["insight", "distribution"]);
  const withoutPersonal = { ...created, aims: ["build"] };
  assert.deepEqual(layout(withoutPersonal, { ...off, personalInsights: true }).picked, ["distribution"]);
  assert.deepEqual(layout(wanted, { ...off, tasks: { projects: [], items: [{ completedAt: at }] } }).picked, [
    "insight",
  ]);
  assert.deepEqual(layout(wanted, { ...off, budget: 15 }).picked, ["budget"]);
  assert.deepEqual(
    layout(wanted, {
      ...off,
      planner: {
        ...planner,
        usage: [{ data: { at, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 } }],
      },
    }).picked,
    ["budget"],
  );
  const unknown = { ...site, observations: [{ at, result: "unknown" }] };
  const untracked = { ...site, config: { ...site.config, history: false } };
  for (const service of [unknown, untracked, read("kuma")]) {
    const params = { ...wanted, tools: [service.config.source] };
    assert.deepEqual(layout(params, { ...off, connections: [service] }).picked, ["serverMonitor"]);
  }
  const gitlab = read("gitlab", repo.data);
  const github = read("github", { items: [{ kind: "issue" }] });
  const commits = { widgets: widgets("commits"), tools: ["gitlab", "github"] };
  assert.deepEqual(layout(commits, { connections: [gitlab, github] }).held, ["commits"]);
  assert.deepEqual(
    layout(commits, { connections: [{ ...gitlab, config: { ...gitlab.config, gitlabTracking: true } }] })
      .picked,
    ["commits"],
  );
});

test("repair tips and prompts never expose source labels, project names or rejected values", () => {
  const marker = "PrivateMarker";
  for (const [invalid, repair] of [
    [{ tools: [marker] }, /12 unique integration IDs/],
    [{ widgets: widgets(marker) }, /16 unique widget IDs/],
    [{ widgets: widgets("focus", "focus") }, /16 unique widget IDs/],
    [{ [marker]: "private" }, /Remove fields/],
    [{ create: { goal: { title: marker, source: "manual", target: -1 } } }, /whole number/],
  ])
    assert.throws(
      () => parseProposal(JSON.stringify({ ...plan, ...invalid })),
      (error) => !error.message.includes(marker) && repair.test(error.message),
    );
  const guide = setupPrompt({ ...plan, create: { project: { name: marker } } });
  assert(!guide.includes(marker));
  assert.match(guide, /manual tracking omit tools/);
  assert.match(guide, /openrouter checks a key/);
  assert.match(guide, /Include required tool IDs/);
});
