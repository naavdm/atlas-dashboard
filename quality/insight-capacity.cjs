const { run, save, assert, expect } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, visit, button, label, get, post, ep, shot, url, restart }) => {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" });
  const day = (n) => new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10);
  let d = 1;
  while ([0, 6].includes(new Date(day(d)).getUTCDay())) d++;
  const target = day(d);
  const external = [];
  p.on("request", (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(url + "/")) external.push("unexpected");
  });
  await p.addInitScript({ path: require.resolve("axe-core") });
  const go = async (kind, body) =>
    post(ep(kind), {
      expectedRevision: (await get(ep(kind === "projects" ? "todos" : kind))).revision,
      requestId: id(),
      ...body,
    });
  for (const [name, minutes] of [
    ["Orbit", 660],
    ["Studio", 600],
  ]) {
    await go("projects", {
      action: "saveProject",
      previous: null,
      project: {
        name,
        color: "mint",
        cover: null,
        target,
        release: "",
        repository: "",
        links: [],
        milestones: [],
      },
    });
    await go("todos", {
      action: "create",
      id: id(),
      title: "Build " + name,
      project: name,
      meta: { minutes },
      dueDate: null,
    });
  }
  const entries = Array.from({ length: 14 }, (_, i) => ({
    id: id(),
    provider: "Sample",
    model: "Sample-M",
    agent: "Dev",
    session: "fixture",
    at: day(-1 - i) + "T12:30:00Z",
    project: "Orbit",
    input: i < 7 ? 9000 : 2000,
    output: 1000,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 90,
    cost: null,
    kind: "estimate",
  }));
  await go("planner", { change: { action: "usageImport", id: id(), entries } });
  await p.setViewportSize({ width: 1920, height: 1080 });
  await visit("/#insights");
  const pressure = button("How Atlas calculated Deadline pressure");
  await pressure.click();
  const modal = p.getByRole("dialog", { name: "Deadline pressure" });
  await expect(modal).toContainText("2 projects");
  await expect(modal).toContainText("Studio");
  await expect(modal.locator(".ix-bars")).toContainText("21h");
  const violations = await check(p);
  save("axe.json", violations);
  assert.deepEqual(violations, []);
  await shot("pressure");
  await button("Open Orbit").click();
  await expect(button("Forecast")).toBeVisible();
  await visit("/#insights");
  await button("How Atlas calculated Token trend").click();
  await expect(p.getByRole("dialog")).toContainText("49,000 more tokens");
  await shot("change");
  await button("See project records").click();
  await expect(label("From")).toHaveValue(day(-7));
  await expect(button("Project · Orbit ×")).toBeVisible();
  await visit("/#insights");
  await button("Previous insight period").click();
  await expect(pressure).toHaveCount(0);
  await button("Back to latest").click();
  await pressure.waitFor();
  await button("Topics").click();
  await p.getByRole("dialog").getByLabel("Calendar", { exact: true }).uncheck();
  await button("Done").click();
  await expect(pressure).toHaveCount(0);
  await p.goto("about:blank");
  await restart();
  await visit("/#insights");
  await expect(button("How Atlas calculated Token trend")).toBeVisible();
  await expect(pressure).toHaveCount(0);
  assert.deepEqual(external, []);
  console.log(
    "Shared deadline, project and usage links, historical suppression, topics and offline restart passed",
  );
});
