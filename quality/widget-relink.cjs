const { run, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, visit, button, label, ep, post, get, restart, ready, shot }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const day = await p.evaluate(() => new Date().toLocaleDateString("en-CA"));
  const projects = (name, expectedRevision) =>
    post(ep("projects"), {
      requestId: id(),
      expectedRevision,
      action: "saveProject",
      previous: null,
      project: {
        name,
        color: "mint",
        repository: "",
        links: [],
        target: day,
        cover: null,
        release: "",
        milestones: [],
      },
    });
  await projects("Orion", 0);
  await projects("News", 1);
  await post(ep("todos"), {
    action: "create",
    title: "Unrelated work",
    dueDate: day,
    project: "News",
    expectedRevision: 2,
    id: id(),
    requestId: id(),
  });
  const dialog = p.getByRole("dialog");
  const select = (name, value) => dialog.getByRole("combobox", { name, exact: true }).selectOption(value);
  async function create(slot, source, target, initial) {
    await visit("/#widgets/" + slot);
    await button("Create widget").click();
    await label("Widget title").fill(initial);
    await select("Data source", source);
    if (source === "countdown") await select("Count down to", "project");
    await select(target, "Orion");
    await button("Save widget").click();
    await expect(dialog).toHaveCount(0);
  }
  await create("customA", "checklist", "Project", "Launch tasks");
  await button("Place on Home").click();
  await button("Save").click();
  const card = p.locator(".ac-customA");
  await expect(card).toBeVisible();
  await expect(card).not.toContainText("Unrelated work");
  await create("customB", "countdown", "Project target", "Launch window");
  await expect(p.locator("button.st-countdown")).toContainText("Today");
  await post(ep("projects"), {
    action: "removeProject",
    previous: "Orion",
    expectedRevision: 3,
    requestId: id(),
  });
  await projects("Orion", 4);
  await post(ep("todos"), {
    action: "create",
    title: "Another launch",
    dueDate: day,
    project: "Orion",
    expectedRevision: 5,
    id: id(),
    requestId: id(),
  });
  await restart();
  await visit();
  await ready();
  await expect(card).toContainText("This widget is paused");
  await expect(card.getByRole("checkbox")).toHaveCount(0);
  await expect(card).not.toContainText("Unrelated work");
  await expect(card).not.toContainText("Another launch");
  await button("Launch tasks").click();
  await p.setViewportSize({ width: 320, height: 650 });
  await button("Edit widget").click();
  await expect(button("Save widget")).toBeDisabled();
  await expect(dialog).not.toContainText("Unrelated work");
  await shot("paused");
  assert.deepEqual(
    (await check(p)).filter((e) => ["critical", "serious"].includes(e.impact)),
    [],
  );
  await button("Include all projects").click();
  await expect(dialog).toContainText("Unrelated work");
  await select("Project", "News");
  await expect(dialog).not.toContainText("Another launch");
  await button("Save widget").click();
  await expect(dialog).toHaveCount(0);
  await visit("/#widgets/customB");
  await expect(p.getByText("This widget is paused.", { exact: false })).toBeVisible();
  await button("Edit widget").click();
  await expect(button("Save widget")).toBeDisabled();
  await select("Project target", "News");
  await button("Save widget").click();
  await expect(dialog).toHaveCount(0);
  await expect(p.locator("button.st-countdown")).toContainText("News");
  assert(
    (await get(ep("planner"))).widgets.every((w) => w.data.project === "News" && !w.data.awaitingProject),
  );
  await visit();
  await expect(card).toContainText("Unrelated work");
  await expect(card).not.toContainText("Another launch");
  console.log(
    "Widget removal, name reuse, explicit relinking, Home filters, countdowns and retained placement passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
