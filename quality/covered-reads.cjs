// Synthetic private-profile test. Only the workspace header may be read
// before first reveal. Later covers pause periodic resource and quota checks.
const { run, assert, expect, save } = require("./harness.cjs");
const { randomUUID } = require("node:crypto");
run(async ({ p, visit, button, ready, companyId, shot, post, get, ep }) => {
  const key = "atlas.studio.v1:" + companyId;
  await post(ep("todos"), {
    action: "create",
    title: "A private test record",
    dueDate: null,
    project: "",
    expectedRevision: 0,
    id: randomUUID(),
    requestId: randomUUID(),
  });
  const layout = await get(ep("home-layouts"));
  layout.preferences.layout.hidden = layout.preferences.layout.hidden.filter((widget) => widget !== "focus");
  await post(ep("home-layouts"), { expectedRevision: layout.revision, preferences: layout.preferences });
  await p.clock.install();
  await p.addInitScript((key) => {
    if (location.protocol === "http:")
      localStorage.setItem(key, JSON.stringify({ coverAtStartup: true, reminders: true }));
  }, key);
  await p.route("**/api/companies", async (r) => {
    const response = await r.fetch();
    const data = await response.json();
    data[0].quotaSources.codex = true;
    await r.fulfill({ response, json: data });
  });
  await p.route("**/api/workspace/atlas/owner/quota/**", (r) =>
    r.fulfill({
      json: {
        status: "ready",
        at: Date.now(),
        windows: [{ minutes: 10080, reset: Date.now() + 3600000, used: 15 }],
      },
    }),
  );
  const reads = [];
  p.on("request", (r) => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith("/api/")) reads.push(r.method() + " " + (path.split("/")[5] ?? path.split("/")[2]));
  });
  const reveal = button("Reveal workspace");
  await visit();
  await expect(reveal).toBeVisible();
  await expect(p).toHaveTitle("Private · Atlas");
  await p.clock.fastForward(61000);
  await p.waitForTimeout(330);
  await shot("private-open");
  const early = [...reads];
  const initialWidgets = await p.locator("[data-widget]").count();
  reads.length = 0;
  await p.keyboard.press("Shift+P");
  await ready();
  await expect(p.getByText("A private test record").first()).toBeVisible();
  await expect.poll(() => early.includes("GET quota") || reads.includes("GET quota")).toBeTruthy();
  await p.waitForTimeout(350);
  const focus = p.locator("[data-widget=focus]");
  await focus.getByLabel("Session length").selectOption("25");
  await focus.getByRole("button", { name: "Start", exact: true }).click();
  await expect(focus.getByRole("timer")).toHaveText(/^(25:00|24:5\d)$/);
  await button("Privacy mode").click();
  // A dropped request may settle immediately after pressing the cover.
  await p.evaluate(() => window.dispatchEvent(new Event("atlas:local-unreachable")));
  await expect(reveal).toBeVisible();
  await p.waitForTimeout(400);
  reads.length = 0;
  // With the cover active, cross both standard and slow polling intervals.
  await p.clock.fastForward(90000);
  await p.waitForTimeout(270);
  await p.evaluate(() => window.dispatchEvent(new Event("online")));
  await p.clock.fastForward(240000);
  await p.waitForTimeout(270);
  const later = [...reads];
  await reveal.click();
  await expect(focus.getByRole("timer")).toHaveText(/^19:[0123]\d$/);
  await expect.poll(() => reads.includes("GET companies")).toBeTruthy();
  await expect(p.locator(".st-availability")).toHaveCount(0);
  await expect(p.getByText("A private test record").first()).toBeVisible();
  await p.clock.fastForward(65000);
  await expect
    .poll(() => reads.filter((r) => r === "GET todos").length)
    .toBeGreaterThan(later.filter((r) => r === "GET todos").length);
  await p.waitForTimeout(250);
  const result = { early, later, initialWidgets, resumed: reads.slice(later.length) };
  save("requests.json", result);
  console.log(JSON.stringify(result));
  assert.deepEqual(early, ["GET companies"]);
  assert.deepEqual(later, []);
  assert.equal(initialWidgets, 0);
  assert(result.resumed.includes("GET home-layouts"));
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
