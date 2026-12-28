const { run, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(
  async ({ p, visit, ready, button, label, get, restart, shot }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    await visit();
    await p.getByRole("button", { name: /Set up Atlas with AI/ }).click();
    await expect(p.locator("#az-proposal")).toBeVisible();
    await ready();
    const id = (await get("/api/companies"))[0].id;
    const todos = "/api/workspace/atlas/owner/todos/" + id;
    const plan = {
      version: 1,
      aims: ["build", "plan"],
      create: {
        project: { name: "Field notes" },
        tasks: [
          {
            title: "Inspect diagrams",
            planned: "2030-07-14",
            due: "2030-07-15",
            minutes: 40,
            checklist: ["Check the units", "Label each diagram"],
          },
          { title: "Request review", today: true, minutes: 20 },
          { title: "Print", checklist: ["Omitted step"] },
        ],
      },
    };
    await p.locator("#az-proposal").fill(JSON.stringify(plan));
    await button("Review plan").click();
    const wizard = p.getByRole("dialog", { name: "AI setup" });
    await expect(wizard).toContainText("Planned 2030-07-14 · Due 2030-07-15 · 40 min estimated");
    await p.getByRole("checkbox", { name: /Print/ }).uncheck();
    await button("Edit records").click();
    await expect(label("Task 3")).toHaveCount(0);
    await button("Task 1 details").click();
    const edit = p.getByRole("dialog", { name: "Plan your first day" });
    const steps = edit.getByRole("textbox", { name: "Subtasks", exact: true });
    await expect(steps).toHaveValue("Check the units\nLabel each diagram");
    await expect(edit.getByLabel("Planned date", { exact: true })).toHaveValue("2030-07-14");
    await expect(label("Task 1 in My Day")).not.toBeChecked();
    await label("Task 1 in My Day").check();
    await expect(edit).toContainText("2 in My Day · 60 min estimated");
    await expect(edit.getByLabel("Planned date", { exact: true })).not.toHaveValue("2030-07-14");
    await edit.getByLabel("Planned date", { exact: true }).fill("2030-07-16");
    await expect(label("Task 1 in My Day")).not.toBeChecked();
    await steps.fill("Recheck\nrecheck");
    await button("Task 1 details").click();
    await button("Review records").click();
    await expect(steps).toBeFocused();
    await expect(steps).toHaveAccessibleDescription(/different title/);
    await steps.fill("Check scales\n\nCheck titles");
    await edit.getByLabel("Estimate in minutes", { exact: true }).fill("50");
    await expect(edit).toContainText("1 in My Day · 20 min estimated");
    await shot("task-details");
    assert(await edit.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
    const audited = await check(p);
    assert(!audited.some((v) => ["serious", "critical"].includes(v.impact)), JSON.stringify(audited));
    await button("Review records").click();
    await expect(wizard).toContainText("Planned after deadline · 50 min estimated");
    const fold = p.locator("summary", { hasText: "2 subtasks for Inspect diagrams" });
    await fold.click();
    await expect(p.getByText("Check scales", { exact: true })).toBeVisible();
    await expect(wizard).not.toContainText("Print");
    assert.equal((await get(todos)).items.length, 0);
    await shot("review-subtasks");
    await button("Finish later").click();
    await button("Save draft and close").click();
    assert.equal((await get(todos)).items.length, 0);
    await restart();
    await visit("/#settings");
    await button("Resume setup").click();
    await expect(wizard).toContainText("Planned after deadline");
    await button("Apply changes").click();
    await expect(button("Open Home")).toBeVisible();
    await button("Open Home").click();
    const data = await get(todos);
    assert.equal(data.items.length, 2);
    const task = data.items.find((t) => t.title === "Inspect diagrams");
    assert.equal(task.project, "Field notes");
    assert.deepEqual(task.meta.checklist, [
      { title: "Check scales", done: false },
      { title: "Check titles", done: false },
    ]);
    assert.equal(task.meta.minutes, 50);
    assert.equal(task.meta.planned, "2030-07-16");
    assert.equal(task.dueDate, "2030-07-15");
    const today = data.items.find((t) => t.title === "Request review");
    assert.equal(today.meta.minutes, 20);
    assert.equal(today.dueDate, null);
    assert(!today.completedAt);
    await expect(p.getByText("Request review", { exact: true }).first()).toBeVisible();
    console.log(
      "Reviewed estimates, planned dates and subtasks from isolated JSON survived local edits and saved draft",
    );
  },
  { empty: true, viewport: { width: 390, height: 844 }, touch: true },
);
