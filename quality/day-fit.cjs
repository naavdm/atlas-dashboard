const { desktop, desktopSizes } = require("./review-screens.cjs");
const { run, expect, assert, save } = require("./harness.cjs");
const { randomUUID: uuid } = require("node:crypto");
const { check } = require("./audit.cjs");

run(async ({ p, visit, button, label, post, get, ep, shot, restart }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const [past, day, later] = await p.evaluate(() =>
    [-1, 1, 3].map((n) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return d.toLocaleDateString("en-CA");
    }),
  );
  const block = (from, until, date = day) => ({ day: date, from, until });
  const event = (expectedRevision, from, until) =>
    post(ep("planner"), {
      requestId: uuid(),
      expectedRevision,
      change: {
        action: "events",
        data: {
          id: uuid(),
          day,
          title: "Morning meeting",
          project: "",
          from,
          until,
          color: "mint",
          location: "",
          repeat: null,
          ends: null,
        },
      },
    });
  const fixtures = [
    ["Review pull request", past, { priority: "urgent", minutes: 60 }],
    ["Missed follow-up", later, { minutes: 45, planned: past, block: block("12:00", "12:45", past) }],
    ["Read the draft", day, { time: "11:45", minutes: 15 }],
    ["Team lunch", null, { minutes: 60, block: block("12:00", "13:00") }],
    ["Review slides", null, { planned: day }],
    ["Waiting for access", null, { planned: day, stage: "waiting", minutes: 30 }],
    ["Check staging URLs", null, { tags: ["oauth"], minutes: 20 }],
    ["Finish report", later, { minutes: 45, planned: later }],
    ["Prepare agenda", null, { minutes: 10 }],
    ["Collect feedback", null, { minutes: 20 }],
  ];
  for (const [expectedRevision, [title, dueDate, meta]] of fixtures.entries())
    await post(ep("todos"), {
      action: "create",
      requestId: uuid(),
      id: uuid(),
      expectedRevision,
      title,
      dueDate,
      meta,
      project: "Studio",
    });
  await event(0, "09:00", "10:00");
  const baseline = await get(ep("todos"));
  await visit();
  await button("Plan my day").click();
  await button("Plan tomorrow").click();
  const plan = p.getByRole("dialog", { name: "Plan my day" });
  const review = p.getByRole("dialog", { name: "Find time" });
  const proposed = review.getByRole("list", { name: "Proposed time blocks" });
  const pick = (name) => plan.getByRole("checkbox", { name });
  const open = label("Filter open tasks");
  await open.selectOption("ready");
  await expect(pick(/Finish report/)).toHaveCount(0);
  await label("Find open tasks").fill("oauth");
  await expect(pick(/Check staging URLs/)).toBeVisible();
  await label("Find open tasks").press("Enter");
  await label("Find open tasks").fill("");
  await open.selectOption("missed");
  await expect(plan.getByRole("checkbox")).toHaveCount(2);
  await pick(/Review pull request/).check();
  await pick(/Missed follow-up/).check();
  await open.selectOption("picked");
  await label("Project for new tasks").selectOption("new");
  await label("Project name").fill("Pilot");
  await label("Task 1").fill("Write launch notes");
  await label("Estimate for task 1 in minutes").fill("30");
  await button("Due date for task 1").click();
  await plan.getByLabel("Due date", { exact: true }).fill(later);
  await button("Add another task").click();
  await label("Task 2").fill("Post recap");
  await button("Plan task 2 tomorrow").click();
  await expect(plan).toContainText("estimated for 6 of 7");
  await button("Find time").click();
  await expect(proposed).toContainText("10:00–11:00");
  await expect(review).toContainText("3 proposed blocks");
  await p.keyboard.press("Escape");
  await expect(review).toHaveCount(0);
  await expect(label("Task 1")).toHaveValue("Write launch notes");
  assert.deepEqual(await get(ep("todos")), baseline);
  const audits = {};
  async function capture(dialog, name) {
    await p.evaluate(() => document.fonts.ready);
    await dialog.locator(".dp-body").evaluate((d) => (d.scrollTop = 0));
    const fit = await dialog.evaluate((e) => {
      const body = e.querySelector(".dp-body");
      const action = e.querySelector(".st-actions").getBoundingClientRect();
      return {
        outside: e.scrollWidth - e.clientWidth,
        inside: body.scrollWidth - body.clientWidth,
        footer: action.bottom - innerHeight,
      };
    });
    assert(fit.outside < 2 && fit.inside < 2 && fit.footer <= 1, name + " " + JSON.stringify(fit));
    await shot(name);
    audits[name] = await check(p);
  }
  await capture(plan, "missed-work");
  await button("Find time").click();
  await expect(proposed).toContainText("10:00–11:00");
  await review.locator(".df-evidence summary").click();
  await expect(review).toContainText("09:00–10:00 · Morning meeting");
  await review.locator(".df-evidence summary").click();
  await expect(review).toContainText("Waiting on other work");
  await expect(review).toContainText("Already reserved");
  await expect(review).toContainText(/6h open before booking|Clock change · exact slots only/);
  await label("Limit in minutes").fill("0");
  await expect(review.getByRole("alert")).toBeVisible();
  await label("Limit in minutes").fill("45");
  await button("Short first").click();
  await expect(proposed).toContainText("Read the draft");
  await expect(proposed).not.toContainText("Review pull request");
  await expect(review).toContainText("45m · 2 proposed blocks");
  await label("Limit in minutes").fill("");
  await button("Due first").click();
  await button("Set block length for Review pull request").click();
  await label("Block minutes").fill("45");
  await button("Apply").click();
  await button("Move missed block for Missed follow-up").click();
  await button("Try 30m for 1 without estimates").click();
  await button("Leave Review slides unscheduled").click();
  await expect(proposed).not.toContainText("Review slides");
  await button("Include Review slides").click();
  await expect(review).toContainText("5 proposed blocks");
  for (const [width, height] of desktop ? desktopSizes : [
    [320, 568],
    [390, 844],
    [768, 1024],
    [1440, 940],
    [2560, 1440],
  ]) {
    await p.setViewportSize({ width, height });
    await capture(review, "draft-" + width);
  }
  await p.setViewportSize({ width: 1440, height: 940 });
  assert.deepEqual(await get(ep("todos")), baseline);

  // A local calendar update after review must invalidate approval and refresh the proposed times.
  await event(1, "10:00", "10:30");
  if (!(await button("Reviewed changes").isVisible())) await button("Save plan + 5 blocks").click();
  await expect(button("Reviewed changes")).toBeVisible();
  await expect(button("Save plan + 5 blocks")).toBeDisabled();
  await expect(proposed).toContainText("10:30–11:15");
  assert.deepEqual(await get(ep("todos")), baseline);
  await capture(review, "calendar-change");
  await button("Reviewed changes").click();
  const sent = [];
  await p.route("**/todos/*", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    sent.push(route.request().postDataJSON());
    if (sent.length <= 2) {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      return route.abort();
    }
    await route.continue();
  });
  await button("Save plan + 5 blocks").click();
  await expect(button("Retry original save")).toBeVisible();
  await expect(review).toHaveCount(0);
  await shot("recover-ack");
  await button("Retry original save").click();
  await expect(button("Open calendar")).toBeVisible();
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[0], sent[1]);
  assert.deepEqual(sent[0], sent[2]);
  assert(!JSON.stringify(sent[0]).includes("Morning meeting"));
  const saved = await get(ep("todos"));
  assert.equal(saved.revision, baseline.revision + 1);
  assert.equal(saved.originalDays[0].day,day);
  assert.equal(saved.originalDays.length,1);
  assert.equal(saved.items.length, fixtures.length + 2);
  const row = (title) => saved.items.find((t) => t.title === title);
  assert.equal(row("Review pull request").dueDate, past);
  assert.equal(row("Review pull request").meta.minutes, 60);
  assert.equal(row("Review pull request").meta.planned, day);
  assert.deepEqual(row("Review pull request").meta.block, block("10:30", "11:15"));
  assert.equal(row("Read the draft").meta.planned, undefined);
  assert.equal(row("Read the draft").meta.time, "11:45");
  assert.equal(row("Read the draft").meta.block.until, "11:30");
  assert.equal(row("Review slides").meta.minutes, 0);
  assert.equal(row("Waiting for access").meta.block, undefined);
  assert.deepEqual(row("Team lunch").meta.block, block("12:00", "13:00"));
  assert.equal(row("Missed follow-up").meta.block.day, day);
  assert.equal(row("Missed follow-up").dueDate, later);
  assert.equal(row("Write launch notes").meta.minutes, 30);
  assert.equal(row("Write launch notes").meta.planned, day);
  assert.equal(row("Write launch notes").dueDate, later);
  assert.equal(row("Write launch notes").project, "Pilot");
  assert.equal(row("Post recap").meta.planned, null);
  assert.equal(row("Post recap").meta.block, undefined);
  await p.unroute("**/todos/*");
  await button("Open calendar").click();
  await expect(p.locator(".cal-agenda")).toContainText("10:30");
  await expect(p.locator(".cal-agenda")).toContainText("Review pull request");
  await restart();
  await visit();
  assert.deepEqual(await get(ep("todos")), saved);
  await button("Plan my day").click();
  await button("Plan tomorrow").click();
  await label("Task 1").fill("Prepare for stand-up");
  await label("Estimate for task 1 in minutes").fill("10");
  const now = Date.now();
  // Only the browser sees this synthetic, stale file calendar. It should never suggest a time.
  await p.route("**/calendars/*", (route) =>
    route.fulfill({
      json: [
        {
          id: uuid(),
          visible: true,
          color: "mint",
          name: "Team calendar",
          refreshed: now,
          checked: now,
          provider: "file",
          importedAt: now - 30 * 3600000,
          events: [],
          failed: false,
        },
      ],
    }),
  );
  await button("Find time").click();
  await expect(review).toContainText("Suggestions paused");
  await expect(review).toContainText("older file snapshot");
  await expect(proposed).toHaveCount(0);
  await capture(review, "outdated-calendar");
  await button("Save without blocks").click();
  await expect(button("Open calendar")).toBeVisible();
  const last = await get(ep("todos"));
  const added = last.items.find((t) => t.title === "Prepare for stand-up");
  assert.equal(added.meta.planned, day);
  assert.equal(added.meta.block, undefined);
  assert.equal(added.meta.minutes, 10);
  await p.unroute("**/calendars/*");
  await button("Done").click();
  await button("Plan my day").click();
  await label("Find open tasks").fill("staging");
  await pick(/Check staging URLs/).check();
  const staged = last.items.find((t) => t.title === "Check staging URLs");
  const changed = await post(ep("todos"), {
    action: "batch",
    requestId: uuid(),
    expectedRevision: last.revision,
    ids: [staged.id],
    patch: { planned: later },
  });
  await button("Find time").click();
  await expect(review).toContainText("The plan changed");
  await button("Back").click();
  await expect(plan).toContainText("Selected tasks changed");
  await expect(button("Save plan")).toBeDisabled();
  await button("Keep available picks").click();
  await expect(button("Save plan")).toBeEnabled();
  await button("Cancel").click();
  await button("Discard plan").click();
  assert.deepEqual(await get(ep("todos")), changed);
  await button("Plan my day").click();
  await label("Project for new tasks").selectOption({ label: "Pilot" });
  await label("Task 1").fill("Draft from first project");
  const removed = await post(ep("projects"), {
    action: "removeProject",
    requestId: uuid(),
    expectedRevision: changed.revision,
    previous: "Pilot",
  });
  const replacement = await post(ep("projects"), {
    action: "saveProject",
    requestId: uuid(),
    previous: null,
    expectedRevision: removed.revision,
    project: {
      name: "Pilot",
      color: "mint",
      repository: "",
      cover: null,
      target: null,
      release: "",
      milestones: [],
      links: [],
    },
  });
  await button("Find time").click();
  await expect(review).toContainText("The plan changed");
  await button("Back").click();
  await expect(plan).toContainText("This project changed");
  await expect(button("Save plan")).toBeDisabled();
  await expect(label("Task 1")).toHaveValue("Draft from first project");
  await label("Project for new tasks").selectOption({ label: "Pilot" });
  await expect(button("Save plan")).toBeEnabled();
  await button("Cancel").click();
  await button("Discard plan").click();
  assert.deepEqual(await get(ep("todos")), replacement);
  save("audit.json", audits);
  assert.deepEqual(
    Object.values(audits)
      .flat()
      .filter((x) => ["serious", "critical"].includes(x.impact)),
    [],
  );
  console.log(
    "Missed work, budget, calendar change, exact retry, restart, stale calendars, changed picks and project reuse passed",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
