const { readFileSync } = require("node:fs");
const { randomUUID } = require("node:crypto");
const { run, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const parts = [];
const source = Array.from({ length: 501 }, (_, n) => ({
  id: randomUUID(),
  at: new Date(Date.now() - n * 120000 - 60000).toISOString(),
  provider: "Local",
  model: "Fixture",
  agent: "",
  project: "Test release",
  session: "lab-" + n,
  input: 120,
  output: 40,
  cacheRead: 30,
  cacheWrite: 0,
  reasoning: 5,
  kind: "billed",
  cost: 0.03,
}));
async function open(p, button) {
  await p.locator(".usage-tools > summary").click();
  await button("Import").click();
}
(async () => {
  await run(async ({ p, visit, button, label, post, ep, shot }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    for (const [i, entries] of [source.slice(0, 500), source.slice(500)].entries()) {
      await post(ep("planner"), {
        expectedRevision: i,
        requestId: randomUUID(),
        change: { action: "usageImport", id: randomUUID(), entries },
      });
    }
    await visit("/#usage");
    await open(p, button);
    await p.setViewportSize({ width: 390, height: 844 });
    const modal = p.getByRole("dialog");
    await expect(modal).toContainText("501–501");
    assert.deepEqual(await check(p), []);
    await shot("split-ledger");
    for (let i = 0; i < 2; i++) {
      await p.getByRole("combobox", { name: "File to export" }).selectOption(String(i));
      const dl = p.waitForEvent("download");
      await button("Export part " + (i + 1)).click();
      const file = await dl,
        buffer = readFileSync(await file.path());
      assert.equal(JSON.parse(buffer).length, i === 0 ? 500 : 1);
      parts.push({ name: file.suggestedFilename(), mimeType: "application/json", buffer });
    }
  });
  await run(async ({ p, visit, button, get, ep, post, restart }) => {
    for (const file of parts) {
      await visit("/#usage");
      await open(p, button);
      await p.getByRole("dialog").locator('input[type="file"]').setInputFiles(file);
      await p
        .getByRole("dialog")
        .getByText(/tokens$/)
        .waitFor();
      await button("Import entries").click();
      await p.getByRole("dialog").waitFor({ state: "detached" });
    }
    await restart();
    await visit("/#usage");
    const restored = await get(ep("planner"));
    assert.equal(restored.usage.length, 501);
    assert.deepEqual(restored.usage.map((r) => r.data.id).sort(), source.map((r) => r.id).sort());
    await post(ep("planner"), {
      expectedRevision: restored.revision,
      requestId: randomUUID(),
      change: { action: "usage", data: { ...source[0], project: "Bearer synthetic-marker-2026" } },
    });
    // The write came from another client. Re-open the page to retrieve its revision.
    await p.reload();
    await open(p, button);
    let downloads = 0;
    p.on("download", () => downloads++);
    await button("Export part 1").click();
    const warning = p.getByRole("dialog", { name: "Check private information" });
    await expect(warning).toBeVisible();
    await expect(warning).not.toContainText("synthetic-marker");
    await button("Back to review").click();
    assert.equal(downloads, 0);
  });
  console.log(
    "Two separate instances, 501 records, encrypted backup path offered, safe multipart transfer and ordinary export blocked on a synthetic credential marker",
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
