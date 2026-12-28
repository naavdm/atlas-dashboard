const { run, assert, expect } = require("./harness.cjs");
const { randomUUID } = require("node:crypto");
const { writeFileSync } = require("node:fs");
run(async ({ p, get, ep, root, companyId, restart, visit, button, label, shot }) => {
  const todos = await get(ep("todos"));
  todos.audit = [];
  todos.version = 1;
  const now = new Date();
  const day = (i) => new Date(+now + 86400000 * i).toISOString().slice(0, 10);
  const title = (i) => "Product " + String(i).padStart(4, "0");
  todos.projects = Array.from({ length: 100 }, (_, i) => ({
    name: title(i),
    id: randomUUID(),
    target: day(120 - i),
    repository: "",
    links: [],
    cover: null,
    color: "mint",
    release: "Version " + i,
    milestones: Array.from({ length: 12 }, (_, j) => ({
      title: "Milestone " + j,
      done: j < i % 12,
      date: day(30 + j),
    })),
  }));
  todos.items = Array.from({ length: 2000 }, (_, i) => ({
    id: randomUUID(),
    createdAt: now.toISOString(),
    completedAt: i === 1998 ? now.toISOString() : null,
    dueDate: i === 1999 ? day(-4) : null,
    project: title(i),
    title: "Test task " + i,
  }));
  writeFileSync(root + "/" + companyId + "/todos.json", JSON.stringify(todos));
  await restart();
  const saved = await get(ep("todos"));
  assert.equal(saved.projects.length, 100);
  assert.equal(saved.items.length, 2000);
  const cdp =
    typeof p.context().newCDPSession === "function" &&
    p.context().browser().browserType().name() === "chromium"
      ? await p.context().newCDPSession(p)
      : null;
  await cdp?.send("Performance.enable");
  const thread = async () =>
    cdp ? (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration").value : 0;
  async function measure(phase, fn, selector) {
    const before = await thread();
    const start = Date.now();
    await fn();
    await p.locator(selector).first().waitFor({ state: "attached", timeout: 35000 });
    await p.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(0)))),
    );
    const ms = Date.now() - start;
    const threadMs = Math.round(((await thread()) - before) * 1000);
    const count = await p.locator(selector).count();
    console.log(JSON.stringify({ phase, ms, threadMs, count, elements: await p.locator("*").count() }));
    return count;
  }
  const front = ".pr-cards .pr-card",
    list = "button.portfolio-line",
    grid = ".st-cover-btn",
    lane = ".st-road-item";
  const homeCount = await measure("Home", () => visit(), front);
  assert.equal(homeCount, 24);
  await label("Project range").selectOption("83");
  await expect(button("Open Product 1992")).toBeFocused();
  assert.equal(await p.locator(front).count(), 8);
  assert.equal(await p.locator(".pr-cards").evaluate((el) => el.scrollTop), 0);
  await expect(button("Open Product 1999")).toHaveCount(1);
  const overview = await measure(
    "Projects",
    () =>
      p.evaluate(() => {
        location.hash = "projects";
      }),
    list,
  );
  const field = label("Search projects");
  await measure("Search", () => field.fill("1999"), list);
  await expect(button("Track Product 1999")).toHaveCount(1);
  await measure("Clear", () => field.fill(""), list);
  const review = await measure("Review",()=>button("Review").click(),".prv-list button");
  assert.equal(review,24);
  await expect(p.locator(".prv-detail h2")).toHaveText("Product 1999");
  await label("Project range").selectOption("83");
  await expect(p.locator(".prv-list button")).toHaveCount(8);
  const last=p.locator(".prv-list button").last();
  await last.click();
  const picked=await p.locator(".prv-detail h2").textContent();
  await button("Open project").click();
  await button("All projects").click();
  await expect(label("Project range")).toHaveValue("83");
  await expect(p.locator(".prv-detail h2")).toHaveText(picked);
  await p.locator(".prv-filters").getByRole("button",{name:/Overdue/}).click();
  await expect(p.locator(".prv-list button")).toHaveCount(1);
  await expect(p.locator(".prv-detail h2")).toHaveText("Product 1999");
  const gallery = await measure("Gallery", () => button("Gallery").click(), grid);
  const roadmap = await measure("Roadmap", () => button("Roadmap").click(), lane);
  for (const n of [overview, gallery, roadmap]) assert.equal(n, 24);
  const page = label("Project range");
  await page.selectOption("83");
  await expect(button("Track Product 1998")).toContainText("100%");
  await expect(button("Track Product 1999")).toContainText("0%");
  await label("Open only").check();
  await expect(page).toHaveValue("0");
  await page.selectOption("83");
  await expect(button("Track Product 1998")).toHaveCount(0);
  await expect(button("Track Product 1999")).toHaveCount(1);
  await button("Overview").click();
  await expect(page).toHaveValue("0");
  const next = button("Next projects");
  await next.click();
  await expect(page).toHaveValue("1");
  await expect(button("Track Product 0024")).toBeVisible();
  await expect(button("Track Product 1999")).toHaveCount(0);
  await button("Next 24 projects").click();
  await expect(page).toBeFocused();
  await expect(page).toHaveValue("2");
  await expect(button("Track Product 0048")).toBeVisible();
  await field.fill("1999");
  await expect(page).toHaveCount(0);
  await expect(button("Track Product 1999")).toContainText("1 task");
  await field.clear();
  await expect(page).toHaveValue("0");
  await label("Filter projects").selectOption("attention");
  await expect(p.locator(list)).toHaveCount(1);
  await expect(button("Track Product 1999")).toBeVisible();
  await label("Filter projects").selectOption("all");
  await label("Sort projects").selectOption("target");
  await expect(p.locator(list).first()).toHaveAttribute("aria-label", "Track Product 0099");
  await shot("project-range");
  await p.setViewportSize({ width: 320, height: 640 });
  await page.selectOption("83");
  await expect(next).toHaveAttribute("aria-disabled", "true");
  await expect(p.locator(list)).toHaveCount(8);
  assert(
    await page.evaluate(
      (el) => el.getBoundingClientRect().right <= innerWidth && el.getBoundingClientRect().left >= 0,
    ),
  );
  await shot("project-range-320");
  await button("Track Product 1999").click();
  await expect(p.getByRole("heading", { level: 1 })).toHaveText("Product 1999");
  await expect(p.getByText("Test task 1999", { exact: true }).first()).toBeVisible();
  await button("All projects").click();
  await expect(page).toHaveValue("83");
  console.log("Project library and implicit task progress across all 2,000 names passed");
});
