const { run, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { randomUUID } = require("node:crypto");
run(async ({ p, visit, button, label, shot, ep, get, post, restart }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const record = {
    id: randomUUID(),
    provider: "Local",
    model: "Synthetic",
    project: "Workspace",
    agent: "",
    session: "",
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    input: 10,
    output: 20,
    kind: "billed",
    cost: 10,
    at: new Date(Date.now() - 10000).toISOString(),
  };
  await post(ep("planner"), {
    expectedRevision: 0,
    requestId: randomUUID(),
    change: { action: "usageImport", id: randomUUID(), entries: [record] },
  });
  const original = JSON.stringify((await get(ep("planner"))).usage);
  await visit("/#settings/costs");
  await p.getByLabel("Hide workspace name").check();
  await p.getByLabel("Open Atlas on").selectOption("tasks");
  await p.getByLabel("Default task view").selectOption("scheduled");
  await p.getByLabel("Workspace refresh").selectOption("manual");
  await button("Display currency").click();
  const modal = p.getByRole("dialog");
  const selector = modal.getByRole("combobox", { name: "Currency on this device" });
  await selector.selectOption("EUR");
  await expect(button("Save currency")).toBeDisabled();
  await label("EUR per US dollar").fill("0.90");
  await expect(modal).toContainText(/≈ EUR\s+9.00/);
  await selector.selectOption("GBP");
  await expect(button("Save currency")).toBeDisabled();
  await selector.selectOption("EUR");
  await label("EUR per US dollar").fill("0.92");
  for (const w of [320, 390, 768, 1440]) {
    await p.setViewportSize({ width: w, height: w > 740 ? 910 : 692 });
    assert.deepEqual(await check(p), []);
    assert(await modal.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
    if ([390, 1440].includes(w)) await shot("currency-" + w);
  }
  await button("Save currency").click();
  for (const name of ["Model prices", "Project rules", "Review data sources"]) {
    await button(name).click();
    await expect(modal).toContainText(name === "Review data sources" ? "No integration sources" : name);
    assert.deepEqual(await check(p), []);
    await p.keyboard.press("Escape");
  }
  await button("Restore defaults").click();
  await button("Reset preferences").click();
  await restart();
  await visit("/#settings");
  await expect(p.getByLabel("Hide workspace name")).toBeChecked();
  await expect(p.getByLabel("Open Atlas on")).toHaveValue("home");
  await expect(p.getByLabel("Default task view")).toHaveValue("scheduled");
  await expect(p.getByLabel("Workspace refresh")).toHaveValue("manual");
  await expect(p.locator("body")).toContainText("≈ EUR");
  await visit("/#usage");
  await expect(p.locator(".usage-values")).toContainText(/≈ EUR\s+9.20/);
  await button("Set budget").click();
  await expect(modal).toContainText("Target in USD");
  await p.keyboard.press("Escape");
  await visit("/#settings/costs");
  await button("Display currency").click();
  await selector.selectOption("USD");
  await button("Save currency").click();
  await visit("/#usage");
  await expect(p.locator(".usage-values")).toContainText("$10.00");
  assert.equal(JSON.stringify((await get(ep("planner"))).usage), original);
  console.log(
    "Money display conversion and reset preserved the private record, privacy, task and resource preferences",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
