// One isolated workspace crosses every step. No external accounts or user records.
const { run, expect, save, assert } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, visit, button, label, get, post, ep, shot, restart }) => {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" });
  const due = new Date(Date.parse(today) + 2 * 86400000).toISOString().slice(0, 10);
  const title = "Verify offline startup",
    task = id(),
    routine = id();
  const read = (kind) => get(ep(kind));
  const write = async (kind, body) =>
    post(ep(kind), {
      expectedRevision: (await read(kind === "projects" ? "todos" : kind)).revision,
      requestId: id(),
      ...body,
    });
  await write("projects", {
    action: "saveProject",
    previous: null,
    project: {
      name: "Orbit",
      color: "mint",
      cover: null,
      target: null,
      release: "",
      repository: "",
      links: [],
      milestones: [],
    },
  });
  await write("todos", {
    action: "create",
    title,
    project: "Orbit",
    id: task,
    dueDate: due,
    meta: { minutes: 30, planned: today },
  });
  await write("planner", {
    change: {
      action: "routines",
      data: {
        id: routine,
        title: "Morning review",
        description: "",
        color: "mint",
        time: null,
        archived: false,
        start: today,
        schedule: { unit: "day", every: 1 },
      },
    },
  });
  await write("planner", { change: { action: "check", id: routine, day: today, result: "done" } });
  await p.setViewportSize({ width: 1920, height: 1080 });
  const modal = p.getByRole("dialog");
  await visit("/#goals");
  await button("New goal").click();
  await label("Goal title").fill("Ship the beta");
  const select = (name) => p.getByRole("combobox", { name, exact: true });
  await select("How to measure").selectOption("project");
  await select("Tracked project").selectOption("Orbit");
  await label("Target").fill("100");
  await button("Save goal").click();
  await button("Open Orbit").waitFor();
  const g = (await read("planner")).goals[0].data;
  const goal = async (percent) => {
    await visit("/#goals/" + g.id);
    await expect(button("Open Orbit")).toBeVisible();
    await expect(p.getByText(percent + "%", { exact: true }).first()).toBeVisible();
  };
  await goal(0);
  await visit("/#calendar/" + today);
  const agenda = p.locator(".cal-agenda");
  for (const start of ["14:00", "15:30"]) {
    await button("Schedule task").click();
    await p.locator(".ts-task").filter({ hasText: title }).click();
    await label("Start time").fill(start);
    await modal.getByRole("button", { name: "Schedule task" }).click();
    await expect(agenda).toContainText(start);
    const t = (await read("todos")).items;
    assert.equal(t.length, 1);
    assert.equal(t[0].meta.block.from, start);
    assert.equal(t[0].dueDate, due);
  }
  await expect(agenda).not.toContainText("14:00");
  await shot("reserved");
  await visit("/#time/task%3A" + task);
  await button("Log time").click();
  await expect(modal.getByLabel("Activity")).toHaveValue(title);
  await label("Minutes").fill("35");
  await button("Save entry").click();
  await modal.waitFor({ state: "detached" });
  await p.locator("button.st-row").filter({ hasText: title }).first().click();
  await label("Minutes").fill("25");
  await button("Save entry").click();
  await modal.waitFor({ state: "detached" });
  const logged = async () => {
    const entries = (await read("planner")).time;
    assert.equal(entries.length, 1);
    assert.equal(entries[0].data.minutes, 25);
    assert.equal(entries[0].data.taskId, task);
    assert.equal(entries[0].data.project, "Orbit");
  };
  await logged();
  await visit("/#calendar/" + today);
  await p
    .getByRole("checkbox", { name: "Complete " + title })
    .first()
    .click();
  await expect(agenda).not.toContainText(title);
  await expect(modal).toHaveCount(0);
  await goal(100);
  await p.goto("about:blank");
  await restart();
  await visit();
  await button("Plan my day").click();
  await button("Review today").click();
  const review = p.getByRole("dialog", { name: "Review today" });
  await expect(review).toContainText("1 completed");
  await expect(review).toContainText("25 min tracked");
  await expect(review).toContainText("1 of 1 done");
  await review.locator("summary").filter({ hasText: "Completed today" }).click();
  await expect(review.locator("details").filter({hasText:"Completed today"}).getByText(title,{exact:true})).toBeVisible();
  await shot("review");
  await p.keyboard.press("Escape");
  await p.keyboard.press("Escape");
  await visit("/#tasks");
  await button("Done").click();
  await p.getByRole("checkbox", { name: title, exact: true }).click();
  await expect(button("Edit " + title)).toHaveCount(0);
  await goal(0);
  await logged();
  const item = (await read("todos")).items[0];
  assert.equal(item.completedAt, null);
  assert.equal(item.dueDate, due);
  assert.equal(item.meta.block.from, "15:30");
  await visit("/#calendar/" + today);
  await expect(agenda).toContainText("15:30");
  save("conditions.json", {
    taskCount: 1,
    moves: 1,
    minutes: 25,
    retainedEntries: 1,
    goal: [0, 100, 0],
    restart: true,
    undone: true,
  });
  console.log(
    "Calendar reschedule, time correction, completion, linked project goal, routine review, restart and reopen passed",
  );
});
