const { run, expect, assert } = require("./harness.cjs");
const { randomUUID } = require("node:crypto");
run(async ({ p, visit, button, label, ep, get, post, ready, restart, shot }) => {
  const row = {
    id: randomUUID(),
    at: new Date(Date.now() - 60000).toISOString(),
    provider: "Local",
    model: "Engine",
    project: "Ship",
    agent: "Developer",
    session: "build",
    input: 1000000,
    output: 500000,
    cacheRead: 45000,
    cacheWrite: 0,
    reasoning: 100000,
    cost: null,
    kind: "estimate",
  };
  await post(ep("planner"), {
    expectedRevision: 0,
    requestId: randomUUID(),
    change: { action: "usage", data: row },
  });
  await visit("/#usage");
  const ledger = p.locator(".st-ledger");
  await expect(ledger).toContainText("—");
  await p.locator(".usage-tools > summary").click();
  await button("Model prices").click();
  await button("Add price").click();
  const part = p.getByRole("dialog");
  await part.getByLabel("Provider", { exact: true }).fill("Local");
  await part.getByLabel("Model", { exact: true }).fill("Engine");
  await label("Effective from").fill("2020-01-01");
  await label("Input price").fill("5");
  await label("Output price").fill("4");
  await button("Save price").click();
  await expect(part).toContainText("0 records priced");
  await part.getByRole("button", { name: /Local · Engine/ }).click();
  await label("Cache read price").fill("1");
  await button("Save price").click();
  await expect(part).toContainText("1 record priced");
  await p.keyboard.press("Escape");
  await expect(ledger).toContainText("7.05");
  await expect(ledger).toContainText("Est.");
  await restart();
  await p.reload();
  await ready();
  await expect(ledger).toContainText("7.05");
  await p.locator(".usage-tools > summary").click();
  await button("Model prices").click();
  await part.getByRole("button", { name: /Local · Engine/ }).click();
  await part.getByRole("button", { name: "Delete", exact: true }).click();
  await button("Confirm delete").click();
  await expect(part).toContainText("0 records priced");
  await p.keyboard.press("Escape");
  await expect(ledger).toContainText("—");
  assert.equal((await get(ep("planner"))).usage[0].data.cost, null);
  console.log(
    "Opt-in prices, missing cache, persisted estimate, delete and retained original unknown cost verified",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
