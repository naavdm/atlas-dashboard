// Exercise a single large release as well as the separate portfolio stress case.
const { run, save, expect, assert } = require("./harness.cjs");
const { randomUUID } = require("node:crypto");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
run(async ({ p, ep, get, root, companyId, stop, start, visit, button }) => {
  const createdAt = new Date().toISOString();
  const target = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
  const todos = await get(ep("todos"));
  todos.version = 1;
  todos.audit = [];
  todos.projects = [
    {
      name: "Orbit",
      id: randomUUID(),
      target,
      release: "v1",
      color: "mint",
      links: [],
      repository: "",
      cover: null,
      milestones: [],
    },
  ];
  todos.items = Array.from({ length: 2000 }, (_, i) => ({
    id: randomUUID(),
    createdAt,
    completedAt: null,
    dueDate: null,
    project: "Orbit",
    title: "Work item " + i,
    meta: { minutes: 15 },
  }));
  await stop();
  writeFileSync(join(root, companyId, "todos.json"), JSON.stringify(todos));
  await start();
  const before = await get(ep("todos"));
  assert.equal(before.items.length, 2000);
  const results = {};
  async function measure(label, f) {
    const then = performance.now();
    await f();
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    results[label] = { ms: Math.round(performance.now() - then), elements: await p.locator("*").count() };
    save("scale.json", results);
    console.log(label, results[label]);
  }
  await measure("Project", async () => {
    await visit("/#projects/Orbit");
    await button("Forecast").waitFor();
  });
  await measure("Forecast", async () => {
    await button("Forecast").click();
    await expect(p.locator(".pf-task")).toHaveCount(12);
  });
  await measure("Find last task", async () => {
    await p.locator(".pf-forecast summary").filter({ hasText: "Task estimates" }).click();
    await p.getByLabel("Find a forecast task").fill("item 1999");
    await expect(p.locator(".pf-task")).toHaveCount(1);
  });
  await measure("Schedule", async () => {
    await button("Schedule work").click();
    await expect(p.locator(".pf-session")).toHaveCount(256);
    await expect(p.getByText(/Showing the first 256 sessions/)).toBeVisible();
  });
  await measure("Deselect", async () => {
    await button("Clear selection").click();
    await expect(button("Save to Calendar")).toBeDisabled();
    await expect(p.locator(".pf-session input:checked")).toHaveCount(0);
  });
  await p.keyboard.press("Escape");
  await p.keyboard.press("Escape");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  assert.deepEqual(await get(ep("todos")), before);
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
