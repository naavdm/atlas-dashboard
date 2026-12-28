const { run, save, assert, expect } = require("./harness.cjs");
const { randomUUID } = require("node:crypto");
const { writeFileSync } = require("node:fs");
const name = "bench";
run(async ({ p, b, url, ep, get, root, companyId, visit, button, label, restart }) => {
  const plan = await get(ep("planner"));
  const todos = await get(ep("todos"));
  todos.audit = [];
  todos.version = 1;
  const created = new Date().toISOString();
  const date = (i) => new Date(Date.now() + 86400000 * i).toISOString().slice(0, 10);
  const count = 10000,
    todoCount = 1000;
  for (let i = 0; i < count; i++) {
    const at = new Date(Date.now() - i * 60000).toISOString();
    plan.usage.push({
      created,
      modified: created,
      data: {
        id: randomUUID(),
        at,
        provider: "Provider " + (i % 4),
        model: "Model " + (i % 12),
        project: "Test " + (i % 9),
        agent: "Tester " + (i % 20),
        session: "record-" + i,
        input: (i % 90) + 100,
        output: (i % 120) + 900,
        cacheRead: i % 5,
        cacheWrite: 20,
        reasoning: 24,
        cost: (i % 20) / 9000,
        kind: "estimate",
      },
    });
  }
  for (let i = 0; i < todoCount; i++)
    todos.items.push({
      id: randomUUID(),
      createdAt: created,
      completedAt: null,
      dueDate: date(i % 60),
      project: "Test " + (i % 9),
      title: "Fixture task " + i,
      meta: {
        description: "Local-only stress test",
        tags: ["test", "medium"],
        priority: i % 14 ? "normal" : "high",
        stage: ["queue", "waiting", "doing"][i % 3],
      },
    });
  writeFileSync(root + "/" + companyId + "/planner.json", JSON.stringify(plan));
  writeFileSync(root + "/" + companyId + "/todos.json", JSON.stringify(todos));
  await restart();
  assert.equal((await get(ep("planner"))).usage.length, count);
  assert.equal((await get(ep("todos"))).items.length, todoCount);
  const cd = await p.context().newCDPSession(p);
  await cd.send("Performance.enable");
  const metrics = async () =>
    Object.fromEntries((await cd.send("Performance.getMetrics")).metrics.map((v) => [v.name, v.value]));
  const events = [];
  const observe = async (name, f) => {
    let a = await metrics();
    const before = Date.now();
    await f();
    await p.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(0)))),
    );
    let b = await metrics();
    const row = {
      name,
      ms: Date.now() - before,
      threadMs: Math.round((b.TaskDuration - a.TaskDuration) * 1000),
      heapMB: Math.round(b.JSHeapUsedSize / 1048576),
      elements: await p.locator("*").count(),
    };
    events.push(row);
    console.log(row);
  };
  await observe("Home", () => visit());
  // Native planner checks may yield to the first paint. Only ask for a
  // second, unchanged snapshot once both full reads have reached the UI.
  await button("Add manual allowance").waitFor();
  await p.locator(".task-row").first().waitFor();
  const poll = async (kind) => p.waitForResponse((r) => r.url().includes(ep(kind)) && r.status() === 200);
  const [planner, tasks] = await Promise.all([
    poll("planner"),
    poll("todos"),
    button("Refresh workspace").click(),
  ]);
  const stamps = await Promise.all([planner, tasks].map((p) => p.json()));
  assert.ok(stamps.every((s) => s.unchanged));
  console.log("Unchanged polls, total bytes", JSON.stringify(stamps).length);
  assert.equal(await p.locator(".task-row").count(), 30);
  await p.locator("button.task-more").first().click();
  assert.equal(await p.locator(".task-row").count(), 60);
  await observe("Tasks", async () => {
    await p.evaluate(() => (location.hash = "tasks"));
    await p.locator(".st-task").first().waitFor();
  });
  assert.equal(await p.locator(".st-task").count(), 75);
  await p
    .getByRole("button", { name: /Show more.*75/ })
    .first()
    .click();
  assert.equal(await p.locator(".st-task").count(), 150);
  await observe("Search", async () => {
    await label("Search tasks").fill("task 999");
    await p.locator(".st-task").filter({ hasText: "Fixture task 999" }).waitFor();
  });
  assert.equal(await p.locator(".st-task").count(), 1);
  await observe("Usage", async () => {
    await p.evaluate(() => (location.hash = "usage"));
    await p.locator(".st-ledger").first().waitFor();
  });
  await observe("Calendar", async () => {
    await p.evaluate(() => (location.hash = "calendar"));
    await p.getByRole("heading", { name: "Calendar", exact: true }).first().waitFor();
  });
  // On direct entry, slow integration reads must not hold back the local
  // ledger. Once they settle, the totals should remain unchanged.
  const tokens = plan.usage.reduce(
    (total, { data: r }) => total + r.input + r.output + r.cacheRead + r.cacheWrite,
    0,
  );
  const verifyLedger = async () => {
    const band = p.locator(".overview-band");
    await expect(band).toContainText(count.toLocaleString("en-GB") + " records");
    await expect(band).toContainText(tokens.toLocaleString("en-GB") + " total");
  };
  await p.goto("about:blank");
  const path = url + ep("connections");
  let release;
  const delayed = new Promise((resolve) => (release = resolve));
  const hold = async (route) => {
    await delayed;
    await route.continue();
  };
  await p.route(path, hold);
  try {
    await observe("Cold manual usage", async () => {
      await visit("/#usage");
      await verifyLedger();
    });
    const resume = poll("connections");
    release();
    await resume;
    await expect(p.getByText("Loading…", { exact: true })).toHaveCount(0);
    await verifyLedger();
  } finally {
    release();
    await p.unroute(path, hold);
  }
  const totals = p.getByRole("dialog", { name: "Explain totals" });
  await observe("Explain totals", async () => {
    await button("Explain totals").click();
    await expect(totals.locator(".us-band")).toContainText(tokens.toLocaleString("en-GB"));
  });
  await observe("10,000 session groups", async () => {
    await totals.getByLabel("Break down by").selectOption("session");
    await expect(totals).toContainText("1–8 of 10,000");
    await expect(totals.locator(".us-line")).toHaveCount(8);
  });
  await observe("More groups", async () => {
    await button("Next groups").click();
    await expect(totals).toContainText("9–16 of 10,000");
    await expect(totals.locator(".us-line")).toHaveCount(8);
  });
  await p.keyboard.press("Escape");
  await expect(button("Explain totals")).toBeFocused();
  save(name + ".json", { events, count, todoCount });
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
