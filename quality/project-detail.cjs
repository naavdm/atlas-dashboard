const { run, assert, expect, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { randomUUID: id, createHash } = require("node:crypto");
const todayStamp = Date.now();
const zone = new Date(todayStamp).getUTCHours() < 10 ? "Pacific/Honolulu" : "Pacific/Kiritimati";
const at = (mins = 0) => new Date(todayStamp + mins * 60000).toISOString();
const day = (days = 0) =>
  new Date(todayStamp + days * 86400000).toLocaleDateString("en-CA", { timeZone: zone });
const digest = (s) => createHash("sha256").update(s).digest("hex");
const make = (length, callback) => Array.from({ length }, (_, i) => callback(i));
const names = [
  "Indexer",
  "Native app",
  "API",
  "Review bot",
  "Build runner",
  "Cloud relay",
  "Support tools",
  "Public docs",
  "CLI",
  "Data exports",
  "Cache worker",
  "Playground",
];
const titles = [
  "Measure cold starts on supported devices",
  "Implement effective cache invalidation",
  "Export the reproducible test case",
  "Confirm migration with release engineering",
  "Document how to retry a restore",
  "Stage release notes and screenshots",
  "Verify changes in low connectivity",
  "Test the service against a large archive",
  "Add a permissions matrix to operator docs",
  "Collect package integrity hashes",
  "Review open issues with the team",
  "Publish rollback instructions",
  "Confirm new workspace ownership",
  "Benchmark parallel imports",
  "Add missing calendar snapshots",
];
const name = "Asteria";
async function seed({ post, get, ep }) {
  let tasks = 0,
    planner = 0;
  const req = (expectedRevision) => ({ expectedRevision, requestId: id() });
  const project = (payload) => post(ep("projects"), { ...req(tasks++), ...payload });
  const plan = (change) => post(ep("planner"), { ...req(planner++), change });
  const prerequisite = {
    name: "Trust service",
    color: "mint",
    cover: null,
    target: day(4),
    release: "v1.1",
    repository: "",
    links: [],
    milestones: [],
    tracking: { method: "manual", manual: 70, status: "active" },
  };
  await project({ action: "saveProject", previous: null, project: prerequisite });
  const info = {
    name,
    color: "ocean",
    category: "Developer tooling",
    priority: "high",
    hourlyRate: 85,
    cover: null,
    target: day(15),
    release: "Desktop 2.8",
    repository: "test/asteria",
    repositories: [
      "github.com/test/web",
      "gitlab.com/group/asteria/relay",
      "github.com/test/native",
      "bitbucket.org/test/indexer",
      "github.com/test/docs",
    ],
    directories: ["App", "API", "Native", "Extension"].map((label) => ({
      label,
      key: digest("synthetic:" + label),
    })),
    links: [{ url: "https://example.org/review", label: "Release brief" }],
    tracking: {
      method: "hybrid",
      hybrid: ["tasks", "weighted", "agent"],
      hours: 48,
      budget: 40,
      status: "active",
      description:
        "Ship reliable offline builds for teams sharing a workspace. This release adds trusted local backups and faster indexing.",
      start: day(-24),
      depends: ["Trust service"],
    },
    milestones: make(18, (i) => ({
      title: [
        "Package nightly build",
        "Verify deployment rehearsal",
        "Publish recovery guide",
        "Sign release candidate",
        "Audit retention defaults",
        "Check dry run",
        "Resolve release warnings",
        "Add installer repair",
        "Review migrated metadata",
        "Profile lookup times",
        "Confirm platform matrix",
        "Review scheduling changes",
        "Sign-off with security",
        "Run 24h soak",
        "Publish changelog",
        "Verify all desktop packages",
        "Enable stable channel",
        "Send internal release notes",
      ][i],
      done: i < 10,
      weight: (i % 3) + 1,
      date: day((i - 12) * 2 + 1),
    })),
  };
  await project({ action: "saveProject", previous: null, project: info });
  const rows = make(180, (i) => ({
    id: id(),
    title: names[i % names.length] + " · " + titles[Math.floor(i / names.length)],
    project: name,
    dueDate: day(i < 105 ? -25 + Math.floor(i / 5) : (i % 19) - 3),
    meta: {
      priority: i % 13 === 0 ? "high" : "normal",
      stage: i >= 105 && i % 7 === 0 ? "waiting" : i >= 105 && i % 11 === 0 ? "doing" : "queue",
      minutes: 15 * ((i % 5) + 1),
      tags: ["check", "release"],
      checklist: [
        { title: "Confirm local changes", done: true },
        { title: "Update checklist", done: i < 105 },
      ],
    },
    createdAt: at(-54000 + i * 7),
    completedAt: i < 105 ? at(-30000 + 260 * i) : null,
  }));
  rows.at(-1).title = "Approve the recovery guide with the maintainers";
  rows[121].title = "Check the final installer on Windows and Linux";
  rows[121].meta = {
    ...rows[121].meta,
    block: { day: day(), from: "09:00", until: "10:00" },
    planned: day(),
  };
  await post(ep("task-transfer"), { ...req(tasks++), action: "transfer", items: rows });
  rows.at(-1).meta.depends = [rows[128].id];
  const { id: taskId, title, dueDate, meta } = rows.at(-1);
  await post(ep("todos"), {
    ...req(tasks++),
    action: "edit",
    id: taskId,
    title,
    dueDate,
    meta,
    project: name,
  });
  const report = {
    project: name,
    agent: "QA assistant",
    observedAt: at(-240),
    percent: 61,
    summary: "Offline builds verified. Recovery guide remains open.",
    evidence: ["12 packaging jobs passed"],
    blockers: ["Waiting on final key rotation"],
  };
  await project({ action: "propose", report });
  await project({ action: "review", reportId: (await get(ep("todos"))).reports[0].id, approved: 60 });
  await project({
    action: "propose",
    report: {
      ...report,
      observedAt: at(-60),
      percent: 73,
      summary: "Published test binaries for three platforms.",
    },
  });
  const p = (await get(ep("todos"))).projects.find((x) => x.name === name);
  await project({
    action: "logRelease",
    projectName: name,
    projectId: p.id,
    timeZone: zone,
    entry: {
      title: "Preview 2.7",
      day: day(-2),
      notes: "Two platform-specific patches and a migration tool.",
    },
  });
  await plan({
    action: "usageImport",
    id: id(),
    entries: make(440, (i) => ({
      id: id(),
      at: at(-30 - i * 70),
      provider: i % 2 ? "Provider one" : "Provider two",
      model: i % 3 ? "Builder Pro" : "Assistant Mini",
      agent: i % 4 ? "Code review" : "Nightly build",
      project: name,
      session: "test-" + Math.floor(i / 6),
      input: 4500 + i * 10,
      output: 420,
      cacheRead: 60,
      cacheWrite: 0,
      reasoning: 20,
      cost: i % 2 === 0 ? 0.25 : 0.03,
      kind: i % 2 === 0 ? "billed" : "estimate",
    })),
  });
  await plan({
    action: "timeImport",
    id: id(),
    entries: make(65, (i) => ({
      id: id(),
      at: at(-180 - i * 460),
      title: names[i % names.length] + " review",
      project: name,
      minutes: [15, 30, 45, 60, 90][i % 5],
      kind: "manual",
      imported: true,
    })),
  });
  for (let i = 0; i < 11; i++)
    await plan({
      action: "notes",
      data: {
        id: id(),
        title: [
          "Keep the full rollback log",
          "Adopt calendar-based versions",
          "Preserve local recovery keys",
          "Scope the dry run",
          "Delay public access",
          "Set stable channel policy",
          "Package tests",
          "Sign-off process",
          "Workflow matrix",
          "Archive strategy",
          "Mobile checks",
        ][i],
        color: "mint",
        body: "Release notes and implementation details for the review.",
        pinned: false,
        project: name,
        ...(i < 3 ? { decision: true } : {}),
      },
    });
  await plan({
    action: "goals",
    data: {
      id: id(),
      title: "Ship a reviewed release",
      source: "project",
      unit: "%",
      target: 80,
      due: day(12),
      description: "",
      color: "iris",
      project: name,
      archived: false,
      parent: null,
      routine: null,
    },
  });
  const child = {
    id: id(),
    title: "Publish the guide",
    source: "linked",
    unit: "tasks",
    target: 1,
    due: day(7),
    description: "",
    color: "mint",
    project: "",
    archived: false,
    parent: null,
    routine: null,
  };
  await plan({ action: "goals", data: child });
  await post(ep("todos"), {
    ...req(tasks++),
    action: "batch",
    ids: [rows.at(-1).id],
    patch: { toggleGoal: child.id, expectedPlanner: planner },
  });
  const aux = {
    ...prerequisite,
    name: "Preflight",
    tracking: { method: "tasks", budget: 0, hours: 0, start: day(4) },
  };
  await project({ action: "saveProject", previous: null, project: aux });
  await plan({
    action: "time",
    data: {
      id: id(),
      project: aux.name,
      title: "Brief check",
      at: at(-15),
      kind: "timer",
      minutes: 1,
      durationMs: 1000,
    },
  });
  await plan({
    action: "usage",
    data: {
      id: id(),
      at: at(-18),
      provider: "Local test",
      model: "Small",
      agent: "QA",
      project: aux.name,
      session: "test-aux",
      elapsed: 21,
      input: 920,
      output: 18,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 2,
      cost: 0.45,
      kind: "billed",
    },
  });
  return { p, info, rows, child };
}
run(
  async (ctx) => {
    const { p, post, get, ep, visit, button, label, ready, shot, restart, url } = ctx;
    const remote = [];
    p.on("request", (r) => {
      if (/^https?:/.test(r.url()) && !r.url().startsWith(url + "/")) remote.push(1);
    });
    await p.addInitScript({ path: require.resolve("axe-core") });
    const saved = await seed(ctx);
    const audits = {};
    const dlg = p.getByRole("dialog");
    const overview = p.locator(".project-overview-band");
    const taskRows = p.locator(".project-detail .st-task");
    const section = (s) => p.locator("#setting-project-" + s);
    const focused = async (s) => {
      await expect(section(s)).toBeFocused();
      await expect(section(s)).toBeInViewport();
      const box = await section(s).boundingBox();
      assert(box.y > 45, "Heading " + s + " underneath app bar: " + box.y);
    };
    const jump = async (re, part) => {
      await button("Project sections").click();
      await dlg.getByRole("button", { name: re }).click();
      if (part) await focused(part);
    };
    const capture = async (tag) => {
      await p.evaluate(() => document.fonts.ready);
      const clipped = await p.evaluate(() =>
        [
          document.body,
          ...document.querySelectorAll(
            "main,main section,main .st-row,main button,dialog[open],dialog[open] button",
          ),
        ]
          .filter((e) => e.clientWidth > 0 && e.scrollWidth - e.clientWidth > 2)
          .map((e) => [e.className, e.textContent.slice(0, 40), e.clientWidth, e.scrollWidth]),
      );
      assert.deepEqual(clipped, [], tag + " " + JSON.stringify(clipped));
      await shot(tag);
      audits[tag] = await check(p);
      save("audit.json", audits);
    };
    await visit("/#projects/" + name);
    await expect(overview).toContainText("57%");
    await expect(overview).toContainText("105 / 180");
    await expect(overview).toContainText("52h");
    await expect(overview).toContainText("4h over plan");
    await expect(p.locator("[aria-label='Planned hours used']")).toHaveAttribute("value", "100");
    await expect(p.locator("[aria-label='Project AI budget used']")).toHaveAttribute("value", "100");
    const readings = (await get(ep("todos"))).history.filter((h) => h.name === name);
    const instants = [];
    for (const point of readings) {
      if (point.percent === null) break;
      instants.push(point.at);
    }
    assert(instants.length > 1);
    const stamps = await p.evaluate(({ instants, zone }) => {
      const format = (t, options) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: zone })
        .format(Date.parse(t));
      const date = { month: "short", day: "numeric" };
      return instants.map((t) => ({
        day: format(t, date),
        full: format(t, { ...date, year: "numeric" }),
        time: format(t, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
      }));
    }, { instants, zone });
    const first = stamps.at(-1), last = stamps[0];
    const chart = p.getByRole("figure", { name: "Progress by recorded change" });
    const stamp = last.full + " · " + last.time;
    await expect(chart.locator("figcaption small")).toContainText(stamp);
    assert((await chart.getByRole("slider").getAttribute("aria-valuetext")).startsWith(stamp + " 57%"));
    const tick = first.full !== last.full ? last.day : first.time !== last.time ? last.time : "#" + stamps.length;
    await expect(chart.locator(".st-axis small").last()).toHaveText(tick);
    await capture("project-1440");
    await p.setViewportSize({ width: 390, height: 844 });
    await expect(p.locator(".project-mobile-cost")).toContainText(/3\.16m tokens/i);
    await expect(p.locator(".project-mobile-cost")).toContainText("55.00");
    await expect(p.getByText(/Next milestone · .*Sign-off with security/)).toBeInViewport();
    await capture("project-390");
    await button("Project sections").click();
    await capture("sections-390");
    await p.keyboard.press("Escape");
    await expect(button("Project sections")).toBeFocused();
    await button("12 tasks blocked").click();
    await focused("tasks");
    await expect(label("Show project tasks")).toHaveValue("blocked");
    await expect(taskRows).toHaveCount(12);
    await capture("blocked-390");
    await label("Search project tasks").fill("maintainers");
    await expect(taskRows).toHaveCount(1);
    await expect(taskRows).toContainText("Approve the recovery guide");
    await label("Search project tasks").fill("unmatched");
    await expect(p.getByText("No matching tasks.")).toBeVisible();
    await button("Clear task filters").click();
    await focused("tasks");
    await expect(label("Show project tasks")).toHaveValue("all");
    await button("12 tasks overdue").click();
    await focused("tasks");
    await expect(label("Show project tasks")).toHaveValue("overdue");
    await button("6 in progress").click();
    await focused("tasks");
    await expect(taskRows).toHaveCount(6);
    await button("2 milestones late").click();
    await focused("steps");
    const steps = section("steps").locator("xpath=../..");
    await expect(steps.getByRole("checkbox")).toHaveCount(2);
    await steps.getByRole("checkbox", { name: /^Confirm platform matrix/ }).click();
    await expect(steps.getByRole("checkbox")).toHaveCount(1);
    await expect(overview).toContainText("59%");
    const updated = (await get(ep("todos"))).projects.find((x) => x.name === name);
    assert.deepEqual(
      updated.milestones,
      saved.p.milestones.map((m, i) => (i === 10 ? { ...m, done: true } : m)),
    );
    await button("Show all milestones").click();
    await expect(steps.getByRole("checkbox")).toHaveCount(18);
    await steps.getByRole("checkbox", { name: /^Confirm platform matrix/ }).click();
    await expect(overview).toContainText("57%");
    await button("1 report to review").click();
    await focused("reports");
    await p.locator(".project-mobile-cost").click();
    await focused("effort");
    const cost = section("effort").locator("xpath=../..");
    await expect(cost).toContainText(/55\.00.*40\.00/);
    await expect(cost).toContainText("6.60");
    await cost.locator("summary").filter({ hasText: "Models, agents and sessions" }).click();
    await expect(cost).toContainText("Builder Pro");
    await expect(cost).toContainText("Nightly build");
    await capture("investment-390");
    await jump(/^Project activity/, "activity");
    await label("Show project activity").selectOption("Releases");
    await expect(p.getByText(/Recorded release · Preview 2.7/)).toBeVisible();
    await label("Show project activity").selectOption("Progress");
    await expect(p.getByText("Progress · 57%", { exact: true }).first()).toBeVisible();
    await label("Show project activity").selectOption("Decisions");
    await expect(p.getByText("Decision saved", { exact: true })).toHaveCount(3);
    await jump(/^Release log/);
    await expect(dlg).toContainText("Preview 2.7");
    await button("Close dialog").click();
    await jump(/^Repository and links/, "links");
    await expect(p.getByText("gitlab.com/group/asteria/relay", { exact: true })).toBeVisible();
    await jump(/^Project notebook/, "notebook");
    await expect(p.getByRole("button", { name: /^Goal · Publish the guide/ })).toBeVisible();
    await expect(p.getByRole("button", { name: /^Goal · Ship a reviewed release/ })).toBeVisible();
    await button("Show more notes · 3 left").click();
    await expect(button("Package tests")).toBeVisible();
    await capture("notebook-390");
    await button("Add decision").click();
    await expect(label("Record as a project decision")).toBeChecked();
    await expect(dlg.getByLabel("Project", { exact: true })).toHaveValue(name);
    const original = await get(ep("planner"));
    assert.equal(original.notes.length, 11);
    await button("Close dialog").click();
    assert.deepEqual(await get(ep("planner")), original);
    await button("Add decision").click();
    await label("Title").fill("Keep exports local");
    await label("Note text").fill("No automatic publishing");
    await button("Save note").click();
    await expect(dlg).toHaveCount(0);
    const decision = (await get(ep("planner"))).notes.find((n) => n.data.title === "Keep exports local").data;
    assert.equal(decision.project, name);
    assert.equal(decision.decision, true);
    await button("Add note").click();
    await expect(label("Record as a project decision")).not.toBeChecked();
    await button("Close dialog").click();
    await button("Add decision").click();
    await label("Record as a project decision").uncheck();
    await label("Title").fill("Archive work");
    await button("Save note").click();
    await expect(dlg).toHaveCount(0);
    assert(!(await get(ep("planner"))).notes.find((n) => n.data.title === "Archive work").data.decision);
    await restart();
    await p.reload();
    await ready();
    await jump(/^Project notebook/, "notebook");
    await p.locator("summary").filter({ hasText: "Decisions" }).click();
    await expect(button("Archive work")).toBeVisible();
    await expect(p.getByRole("button", { name: /^Keep exports local/ })).toBeVisible();
    await p.setViewportSize({ width: 320, height: 568 });
    await button("Project sections").click();
    await capture("sections-320");
    await dlg.getByRole("button", { name: /^Project tasks/ }).click();
    await focused("tasks");
    await capture("tasks-320");
    await p.setViewportSize({ width: 1440, height: 940 });
    await visit("/#projects/Preflight");
    await expect(overview).toContainText("1s");
    await expect(overview).toContainText("Starts");
    await expect(cost).toContainText("1s / 0 min");
    await expect(cost.locator("strong.st-late").last()).toContainText(/0\.45.*0\.00/);
    await expect(cost.getByRole("progressbar")).toHaveCount(0);
    await cost.locator("summary").filter({ hasText: "Models, agents and sessions" }).click();
    await expect(cost).toContainText("21s span");
    assert.deepEqual(remote, []);
    assert.deepEqual(
      Object.values(audits)
        .flat()
        .filter((v) => v.impact === "serious" || v.impact === "critical"),
      [],
    );
    console.log(
      "Project navigation, attention, history, linked goals, consent, AI spend, elapsed time and restart passed.",
    );
  },
  { starter: "full", timezoneId: zone },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
