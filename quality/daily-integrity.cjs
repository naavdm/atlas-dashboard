const { run, assert, expect } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, post, get, ep, companyId, visit, button, label, ready, shot, restart }) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(Date.now());
  const write = async (kind, body) =>
    post(ep(kind), {
      expectedRevision: (await get(ep(kind === "projects" ? "todos" : kind))).revision,
      requestId: id(),
      ...body,
    });
  const project = {
    name: "Orion",
    color: "mint",
    cover: null,
    target: null,
    release: "",
    repository: "",
    links: [],
    milestones: [],
  };
  const goal = {
    title: "Test coverage",
    id: id(),
    project: "",
    unit: "checks",
    target: 10,
    color: "ocean",
    source: "manual",
    description: "",
    due: null,
    archived: false,
    parent: null,
    routine: null,
  };
  await write("projects", { action: "saveProject", previous: null, project });
  await write("planner", { change: { action: "goals", data: goal } });
  const routine = {
    id: id(),
    title: "Morning walk",
    description: "",
    color: "mint",
    start: "2025-01-01",
    time: null,
    weeklyTarget: 2,
    schedule: { unit: "day", every: 1 },
    archived: false,
  };
  await write("planner", { change: { action: "routines", data: routine } });
  const a = id(),
    b = id(),
    longTitle = "Prepare " + "technical notes and deployment details ".repeat(3);
  for (const [key, title, linked] of [
    [a, longTitle.trim(), goal.id],
    [b, "Examine calendar", null],
  ])
    await write("todos", {
      action: "create",
      id: key,
      title,
      project: "Orion",
      dueDate: null,
      meta: { goal: linked },
    });
  await visit("/#time");
  await button("Log time").click();
  const dialog = p.getByRole("dialog");
  await dialog.getByText("Link to work", { exact: true }).click();
  const linked = dialog.getByLabel("Linked task"),
    target = dialog.getByLabel("Linked goal");
  await linked.selectOption(a);
  await expect(target).toHaveValue(goal.id);
  await linked.selectOption(b);
  await expect(target).toHaveValue("");
  await expect(dialog.getByLabel("Activity")).toHaveValue("Examine calendar");
  await linked.selectOption(a);
  await dialog.getByLabel("Project", { exact: true }).selectOption("");
  await expect(target).toHaveValue("");
  await linked.selectOption(b);
  await target.selectOption(goal.id);
  await linked.selectOption("");
  await expect(target).toHaveValue(goal.id);
  await p.keyboard.press("Escape");
  const projectField = p
    .locator("label")
    .filter({ hasText: "Save completed focus sessions" })
    .locator("..")
    .getByRole("combobox", { name: "Project", exact: true });
  await projectField.selectOption("Orion");
  await button("Start").click();
  await write("projects", {
    action: "saveProject",
    previous: "Orion",
    project: { ...project, name: "Nova" },
  });
  await p.evaluate((id) => {
    const key = "atlas.focus:atlas.home.layout.v1:" + id;
    const s = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify({ ...s, until: Date.now() - 1 }));
    window.dispatchEvent(new Event("atlas:focus"));
  }, companyId);
  await expect.poll(async () => (await get(ep("planner"))).time[0]?.data.project).toBe("Nova");
  await restart();
  await p.reload();
  await ready();
  await expect(projectField).toHaveValue("Nova");
  assert.equal((await get(ep("planner"))).time.length, 1);
  await visit("/#goals/" + goal.id);
  await expect(p.locator(".st-metrics")).toContainText("Add a measurement");
  await label("Recorded total (checks)").fill("3");
  await write("planner", { change: { action: "progress", id: goal.id, day: today, value: 5 } });
  await button("Refresh workspace").click();
  await expect(p.getByText(/The latest total for this date is 5 checks/)).toBeVisible();
  await expect(button("Update measurement")).toBeDisabled();
  await expect(label("Recorded total (checks)")).toHaveValue("3");
  await shot("stale-goal");
  await button("Review my entry against this version").click();
  await label("Recorded total (checks)").fill("0");
  await button("Update measurement").click();
  await expect(p.locator(".st-metrics")).toContainText("0%");
  await expect.poll(async () => (await get(ep("planner"))).progress[0]?.value).toBe(0);
  await visit("/#routines");
  await p.locator(".routine-week button").last().click();
  await write("planner", { change: { action: "check", day: today, id: routine.id, result: "done" } });
  // A conflicting save reloads data. The stale dialog must require a review.
  await dialog.getByRole("button", { name: "Skip", exact: true }).click();
  await expect(dialog).toContainText("Reopen this day");
  await expect(dialog.getByRole("button", { name: "Skip", exact: true })).toBeDisabled();
  assert.equal((await get(ep("planner"))).checks[0].result, "done");
  console.log(
    "Task goal inference and manual override, project rename during focus, explicit zero and stale edits passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
