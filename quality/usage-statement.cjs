// Isolated generated activity. No external credentials or traffic.
const { run, save, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { randomUUID } = require("node:crypto");
run(async ({ p, visit, button, shot, post, ep, restart }) => {
  const now = Date.now() - 4000,
    hour = 3600000;
  await p.addInitScript({ path: require.resolve("axe-core") });
  const entries = Array.from({ length: 240 }, (_, i) => ({
    id: randomUUID(),
    provider: i % 3 === 0 ? "Anthropic" : "OpenAI",
    model: i % 3 === 0 ? "claude-sonnet-4-6" : "gpt-5.3-codex",
    agent: i % 2 ? "Claude Code" : "Codex",
    session: "build-" + Math.floor(i / 4),
    project: ["Release", "Orbit", "Orbit", "Client", "Website", "Documentation", "Tools"][i % 7],
    jobId: i % 7 === 0 ? "QA" : undefined,
    input: Math.round(14000 * ((i % 13) + 1)),
    output: 4300 * ((i % 11) + 1),
    cacheRead: 450,
    cacheWrite: 0,
    reasoning: 300,
    tools: i % 23,
    calls: 1,
    kind: i === 3 ? "subscription" : i % 3 ? "billed" : "estimate",
    cost: i === 3 ? 15 : i % 3 === 0 ? null : (i % 11) * 0.043,
    at: new Date(now - i * 6 * hour).toISOString(),
  }));
  await post(ep("planner"), {
    expectedRevision: 0,
    requestId: randomUUID(),
    change: { action: "usageImport", id: randomUUID(), entries },
  });
  await visit("/#usage");

  await button("Explain totals").click();
  const modal = p.getByRole("dialog", { name: "Explain totals" });
  const by = modal.getByRole("combobox", { name: "Break down by" });
  await expect(by).toHaveValue("project");
  const controls = modal.locator(".us-controls");
  const band = modal.locator(".us-band");
  await expect(band).toContainText("Change");
  await expect(modal.locator(".us-proof")).toContainText("Subscription fees");
  await expect(modal.locator(".us-proof")).toContainText("without a usable API price");
  const sizes = [];
  for (const [width, height] of [
    [1850, 896],
    [2515, 1283],
    [1366, 768],
    [344, 720],
    [1920, 1080],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(140);
    const size = await modal.evaluate((d) => ({
      w: d.offsetWidth,
      h: d.offsetHeight,
      overflow: d.scrollWidth - d.clientWidth,
      child: d.querySelector(".us-report").scrollWidth - d.querySelector(".us-report").clientWidth,
    }));
    sizes.push({ width, height, ...size });
    save("layout.json", sizes);
    assert(size.w <= width && size.h <= height && size.overflow <= 1 && size.child <= 1);
    if (width > 1200) {
      assert(size.w >= 940);
      const line = await modal.locator(".us-line").first().boundingBox();
      assert(line.height < 115, "Group summary wraps excessively");
    }
    if (width === 1920) await shot("projects");
  }
  const violations = await check(p);
  save("axe.json", violations);
  assert.deepEqual(violations, []);
  await modal.getByRole("checkbox", { name: "Largest changes first" }).check();
  const total = await band.locator("strong").first().innerText();
  for (const key of [
    "provider",
    "agent",
    "model",
    "job",
    "session",
    "label",
    "activity",
    "repository",
    "project",
  ]) {
    await by.selectOption(key);
    await expect(band.locator("strong").first()).toHaveText(total);
    if (key === "session") {
      await button("Next groups").click();
      await button("Previous groups").click();
    }
    if (key === "job") await expect(modal.locator(".us-ledger")).toContainText("No automation link");
  }
  await modal.locator(".us-basis").filter({ hasText: "API equivalent" }).click();
  await expect(band.locator("strong").first()).toHaveText("—");
  await controls.getByRole("combobox", { name: "Measure" }).selectOption("total");
  await button("Show records for Orbit").click();
  await expect(modal).toHaveCount(0);
  await expect(p.locator(".st-ledger").first()).toContainText("Orbit");
  // A server restart keeps the open view. A full reload starts fresh.
  // Visiting the same fragment can do either, depending on the browser.
  await expect(button("Project · Orbit ×")).toBeVisible();
  await restart();
  await expect(button("Project · Orbit ×")).toBeVisible();
  await button("Clear filters").click();
  await p.goto("about:blank");
  await visit("/#usage");
  await button("Explain totals").click();
  await expect(band.locator("strong").first()).toHaveText(total);
  await p.keyboard.press("Escape");
  await button("Last week").click();
  await button("Explain totals").click();
  await expect(band).toContainText("28 / 28");
  await p.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(button("Explain totals")).toBeFocused();
  console.log("Usage statement passed");
});
