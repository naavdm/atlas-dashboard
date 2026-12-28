const { run, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, visit, button, label, ep, post, get, shot }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const day = await p.evaluate(() => new Date().toLocaleDateString("en-CA"));
  await post(ep("projects"), {
    action: "saveProject",
    requestId: id(),
    expectedRevision: 0,
    previous: null,
    project: {
      name: "Orbit",
      release: "First edition",
      target: day,
      color: "mint",
      cover: null,
      repository: "",
      links: [],
      milestones: [
        { title: "Final check", done: false, date: day },
        { title: "Second check", done: false, date: day },
      ],
    },
  });
  await post(ep("task-transfer"), {
    action: "transfer",
    expectedRevision: 1,
    requestId: id(),
    items: Array.from({ length: 85 }, (_, i) => ({
      id: id(),
      title: "Research note " + (i + 1),
      project: "Orbit",
      dueDate: null,
      meta: {},
      createdAt: new Date().toISOString(),
      completedAt: null,
    })),
  });
  await post(ep("deadlines"), {
    action: "create",
    title: "Orbit release cutoff",
    dueDate: day,
    id: id(),
    requestId: id(),
    expectedRevision: 0,
  });
  const notesBefore = (await get(ep("planner"))).notes;
  await visit("/#settings");
  const field = p.getByRole("searchbox", { name: "Search Atlas" }),
    dialog = p.getByRole("dialog"),
    list = dialog.getByRole("listbox"),
    chosen = list.getByRole("option", { selected: true }),
    scope = dialog.getByRole("combobox", { name: "Search scope" });
  const show = async (term) => {
    await p.keyboard.press("Control+k");
    await expect(field).toBeFocused();
    await field.fill(term);
  };
  const cancel = async () => {
    await p.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  };
  await show("");
  await expect(list).not.toContainText("Orbit");
  await scope.selectOption("tasks");
  await expect(field).toBeFocused();
  await expect(dialog).toContainText("1–40 of 85");
  await field.press("PageDown");
  await expect(dialog).toContainText("41–80 of 85");
  await field.press("PageDown");
  await expect(dialog).toContainText("81–85 of 85");
  await expect(chosen).toHaveId("st-result-0");
  await field.press("PageDown");
  await expect(chosen).toHaveId("st-result-4");
  await field.press("ArrowDown");
  await expect(dialog).toContainText("1–40 of 85");
  await field.press("ArrowUp");
  await expect(dialog).toContainText("81–85 of 85");
  await dialog.getByRole("button", { name: "Previous", exact: true }).click();
  await expect(dialog).toContainText("41–80 of 85");
  await expect(field).toBeFocused();
  await field.fill("release cutoff");
  await expect(list).toContainText("No matches");
  await scope.selectOption("calendar");
  await expect(chosen).toContainText("Orbit release cutoff");
  await field.press("Enter");
  await expect(p).toHaveURL(new RegExp("#calendar/" + day + "$"));
  await show("check");
  await scope.selectOption("projects");
  await expect(list.getByRole("option")).toHaveCount(2);
  await field.press("Enter");
  await expect(button("Edit project")).toBeVisible();
  await show(">Note Keep São Paulo on the list");
  await expect(chosen).toContainText("New note");
  await field.press("Enter");
  await expect(label("Title")).toHaveValue("Keep São Paulo on the list");
  await cancel();
  await show(">task Confirm at 8:00");
  await field.press("Enter");
  await expect(label("Task title")).toHaveValue("Confirm at 8:00");
  await cancel();
  assert.deepEqual((await get(ep("planner"))).notes, notesBefore);
  assert.equal((await get(ep("todos"))).items.length, 85);
  await show(">ai");
  await expect(scope).toHaveValue("action");
  for (const [width, height] of [
    [320, 568],
    [390, 810],
    [768, 924],
    [1440, 940],
    [2560, 1440],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(100);
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    if (width === 390 || width === 1440) await shot("actions-" + width);
    if (width === 320 || width === 1440) assert.deepEqual(await check(p), []);
  }
  await field.fill(">plan");
  await expect(chosen).toContainText("Plan my day");
  await field.press("Enter");
  await expect(p.getByRole("dialog", { name: "Plan my day" })).toBeVisible();
  await cancel();
  await show(">backups");
  await field.press("Enter");
  await expect(p.locator("#setting-backups")).toBeFocused();
  await show(">configure");
  await field.press("Enter");
  await expect(p.locator("#az-proposal")).toBeVisible();
  console.log(
    "Scoped search, all pages, command drafts, onboarding, planning, recovery and responsive keyboard control passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
