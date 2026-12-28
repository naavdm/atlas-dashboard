// Synthetic standalone workspace for UI tests only. Never imported by Atlas.
const { randomUUID: id } = require("node:crypto");
const { writeFileSync } = require("node:fs");
const { assert, expect } = require("./harness.cjs");
async function populate({ p, post, ep, get, root, companyId, restart, visit, button }, prepareExamples) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(Date.now());
  const day = (n) => new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10);
  const now = Date.now(),
    ago = (hours) => new Date(now - hours * 3600000).toISOString();
  const projects = ["Orbit SDK", "Northwind", "Open Handbook", "Observatory"];
  const colors = ["mint", "iris", "ocean", "sunset"];
  for (const [i, name] of projects.entries()) {
    const milestones = ["Interface contract", "Implementation", "Validation", "Release"].map((title, j) => ({
      title,
      done: j < [3, 2, 2, 1][i],
      date: day(i * 5 + j * 8 - 12),
    }));
    const project = {
      name,
      release: ["v1.2", "v2.0", "Edition 3", "v0.8"][i],
      tracking: { method: "weighted", start: day(i * 4 - 18) },
      color: colors[i],
      target: day(14 + i * 10),
      repository: "",
      links: [],
      cover: null,
      milestones,
    };
    await post(ep("projects"), {
      requestId: id(),
      expectedRevision: i,
      project,
      previous: null,
      action: "saveProject",
    });
  }
  await post(ep("deadlines"), {
    requestId: id(),
    expectedRevision: 0,
    action: "create",
    id: id(),
    title: "Beta release",
    dueDate: day(14),
  });
  const plan = await get(ep("planner"));
  const todos = await get(ep("todos"));
  todos.audit = [];
  todos.version = 1;
  const add = (kind, data, n = 0) => {
    const created = ago(n);
    plan[kind].push({ data: { ...data, id: id() }, created, modified: created });
    return plan[kind].at(-1).data.id;
  };
  const tasks = [
    "Review the caching changes",
    "Run a clean install on Linux",
    "Publish the migration notes",
    "Check mobile navigation",
    "Record the onboarding demo",
    "Try the new search index",
    "Refresh the API examples",
    "Confirm the release checklist",
    "Compare startup traces",
    "Prepare the field guide",
    "Read the weekly report",
    "Triage incoming reviews",
    "Update the benchmark suite",
  ];
  for (const [i, title] of tasks.entries()) {
    todos.items.push({
      id: id(),
      createdAt: ago(48 + i),
      completedAt: null,
      dueDate: day(i < 4 ? 0 : i < 7 ? 1 : i - 4),
      project: projects[i % 4],
      title,
      meta: {
        description: "Isolated browser test",
        tags: [["review", "desktop", "docs", "design"][i % 4]],
        minutes: 15 * (1 + (i % 4)),
        priority: i < 2 ? "high" : "normal",
        stage: i % 3 === 0 ? "doing" : "queue",
      },
    });
  }
  const agents = ["Scout", "Relay", "Echo"];
  for (let i = 0; i < 3; i++) {
    const title = agents[i],
      agent = title,
      project = projects[i],
      color = colors[i],
      model = ["Editor", "Reasoner", "Local small"][i];
    add(
      "agents",
      {
        title,
        color,
        project,
        provider: ["API", "Desktop", "Local"][i],
        model,
        role: ["Review", "Maintenance", "Analysis"][i],
        description: "Isolated browser test",
        active: true,
      },
      500,
    );
    const job = add(
      "jobs",
      {
        title: ["Pull request review", "Integration checks", "Usage digest"][i],
        agent,
        color,
        schedule: ["Weekdays", "Every 4 hours", "Daily"][i],
        next: ago(-2 - 3 * i),
        enabled: true,
        description: "Isolated browser test",
        history: Array.from({ length: 10 }, (_, k) => ({
          at: ago(k * 24 + i + 1),
          result: k === 3 && i === 1 ? "failed" : "success",
          note: "",
        })),
      },
      500,
    );
    add(
      "notes",
      {
        title: ["Launch checklist", "API review notes", "Design decisions"][i],
        project,
        body: [
          "Verify the two installers.\nCheck first launch on a clean device.",
          "Keep the client backwards compatible.",
          "Prioritize fast navigation and accessible controls.",
        ][i],
        color,
        pinned: i === 0,
      },
      12 * i,
    );
    add(
      "events",
      {
        title: ["Sprint planning", "Architecture review", "Documentation workshop"][i],
        day: day(i === 2 ? 1 : 0),
        project,
        from: ["09:00", "13:30", "16:00"][i],
        until: ["10:00", "14:00", "17:00"][i],
        location: "",
        ends: null,
        repeat: null,
        color,
      },
      71 + i,
    );
    const habit = add(
      "routines",
      {
        title: ["Deep work", "Walk outside", "Write a daily note"][i],
        start: day(-35),
        archived: false,
        description: "",
        color,
        time: ["09:00", "12:00", "17:30"][i],
        schedule: { unit: "day", every: 1 },
      },
      950,
    );
    const goal = add(
      "goals",
      {
        title: ["Complete the release plan", "Review accessibility fixes", "Finish the migration guide"][i],
        color,
        archived: false,
        description: "",
        unit: ["checks", "reviews", "pages"][i],
        target: [20, 40, 30][i],
        weekly: 4,
        due: day(9 + i * 5),
        project,
        source: "manual",
        routine: null,
        parent: null,
      },
      900,
    );
    for (let k = 0; k < 32; k++) {
      if ((k + 4 * i) % 7 > 0 && (!i || k)) plan.checks.push({ id: habit, day: day(-k), result: "done" });
      if (k % 2 === 0)
        plan.progress.push({ id: goal, day: day(-k), value: Math.ceil((32 - k) * (0.5 + i * 0.1)) });
      const hours = k * 24 + 1 + ((3 * i + k * 7) % 12);
      const at = ago(hours);
      const input = 11800 + ((k * 2131 + i * 3953) % 10270),
        output = 921 + ((k * 331 + i * 423) % 1105);
      add(
        "usage",
        {
          at,
          calls: 1 + ((k * 13 + i * 11) % 25),
          ...(i === 1 ? {} : { tools: (k * 5 + i * 19) % 28 }),
          provider: ["API", "Desktop", "Local"][i],
          model,
          project,
          agent,
          jobId: job,
          elapsed: 90 + k * 8,
          session: "work-" + i + "-" + k,
          input,
          output,
          reasoning: Math.floor(output / 3),
          cacheRead: k * 75,
          cacheWrite: i * 145,
          cost: i === 1 ? null : i === 2 ? 0 : (input + 4 * output) / 750000,
          kind: i === 1 ? "subscription" : "estimate",
        },
        hours,
      );
      if (i === 2) continue;
      add(
        "time",
        {
          title: ["Development", "Project review"][i],
          at,
          kind: i ? "manual" : "focus",
          minutes: 30 + 5 * (k % 6),
          project,
        },
        hours,
      );
      todos.items.push({
        id: id(),
        title: ["Verify navigation", "Review updates"][i],
        createdAt: ago(k * 24 + 13),
        completedAt: at,
        dueDate: day(-k),
        project,
      });
    }
  }
  prepareExamples?.(plan);
  writeFileSync(root + "/" + companyId + "/planner.json", JSON.stringify(plan));
  writeFileSync(root + "/" + companyId + "/todos.json", JSON.stringify(todos));
  await restart();
  assert.equal((await get(ep("planner"))).usage?.length, plan.usage.length);
  assert.equal((await get(ep("todos"))).items?.length, todos.items.length);
  await p.route("**/api/companies", async (r) => {
    const out = await r.fetch(),
      data = await out.json();
    data[0].quotaSources.codex = true;
    await r.fulfill({ response: out, json: data });
  });
  const reset = now + 3 * 86400000;
  await p.route("**/api/workspace/atlas/owner/quota/**", (r) =>
    r.fulfill({
      json: {
        status: "ready",
        at: Date.now(),
        windows: [
          { minutes: 10080, reset, used: 37 },
          { minutes: 300, reset: Date.now() + 11200000, used: 12 },
        ],
      },
    }),
  );
  const quota = Array.from({ length: 167 }, (_, i) => ({
    at: now - (167 - i) * 3600000,
    used: Math.floor((i < 71 ? (i + 97) * 0.46 : (i - 71) * 0.34) + (i % 23) * 0.18),
    reset: i < 71 ? reset - 7 * 86400000 : reset,
    minutes: 10080,
  }));
  await p.addInitScript(
    ({ companyId, quota }) => localStorage.setItem("atlas.quota.v1:" + companyId, JSON.stringify(quota)),
    { companyId, quota },
  );
  await visit("/#personal");
  await button("Manage wearables").click();
  await button("Garmin Connect").click();
  const readings = Object.entries({
    sleepMinutes: 467,
    bodyBattery: 84,
    stress: 24,
    restingHeartRate: 53,
    steps: 6905,
  }).map(([metric, value]) => ({ metric, value, calendarDate: today }));
  await p.locator(".ws input[type=file]").setInputFiles({
    name: "test-readings.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ readings })),
  });
  await button("Save to Home").click();
  await p.getByRole("dialog").waitFor({ state: "hidden" });
  await visit("/");
  await expect(p.locator(".tw")).toContainText("7h 47m");
}
module.exports = { populate };
