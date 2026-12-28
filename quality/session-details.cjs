const { run, expect, assert } = require("./harness.cjs");
const { randomUUID } = require("node:crypto");
const { writeFileSync } = require("node:fs");
run(
  async ({ p, visit, button, label, shot, get, post, ep, ready, restart, root, companyId }) => {
    const at = Date.now() - 4000,
      hour = 3600000,
      reset = at + 2 * hour;
    const ctx = (age) =>
      writeFileSync(
        root + "/claude-context.json",
        JSON.stringify({ at: at - age, used: 44, capacity: 200000 }),
        { mode: 0o600 },
      );
    const quota = (age) =>
      writeFileSync(
        root + "/claude-quota.json",
        JSON.stringify({ at: at - age, windows: [{ minutes: 300, used: 80, reset }] }),
        { mode: 0o600 },
      );
    ctx(0);
    quota(0);
    const rows = Array.from({ length: 4 }, (_, i) => ({
      at: at - ((4 - i) * hour) / 4,
      used: 60 + i * 5,
      reset,
      minutes: 300,
    }));
    await p.addInitScript(
      ({ key, rows }) => {
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(rows));
      },
      { key: "atlas.claude.v1:" + companyId, rows },
    );
    const records = Array.from({ length: 6 }, (_, i) => ({
      id: randomUUID(),
      provider: "Local",
      model: "Engine " + i,
      project: "Ship",
      agent: "Developer",
      session: "build-" + Math.floor(i / 2),
      input: 3000 + i * 540,
      output: i * 145,
      cacheRead: i * 90,
      cacheWrite: i * 32,
      reasoning: i * 14,
      cost: i === 4 ? null : i * 0.04,
      kind: i % 2 ? "estimate" : "billed",
      at: new Date(at - i * 5000).toISOString(),
    }));
    await visit("/#usage");
    await p.getByText("44% used", { exact: true }).waitFor();
    await p.getByText(/Estimated limit around/).waitFor();
    await p.getByText(/200,000 token window/).waitFor();
    await p.locator(".usage-tools > summary").click();
    await button("Import").click();
    await label("JSON file").setInputFiles({
      name: "usage.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(records)),
    });
    await button("Import entries").click();
    await p.getByText("6 records", { exact: true }).first().waitFor();
    await button("Sessions").click();
    await label("Order sessions by").selectOption("total");
    const top = p.locator(".st-ledger").first();
    await expect(top).toContainText("build-2");
    await expect(top).toContainText("1/2 priced");
    await top.click();
    await p.getByText("2 records", { exact: true }).first().waitFor();
    await expect(p.locator(".st-ledger")).toHaveCount(2);
    await button("Clear filters").click();
    ctx(hour * 2);
    quota(hour / 2);
    await restart();
    await p.reload();
    await ready();
    await p.getByText("44% used", { exact: true }).waitFor();
    await p
      .locator(".aq")
      .getByText(/Last known/)
      .waitFor();
    await expect(p.getByText(/Estimated limit around/)).toHaveCount(0);
    await button("Sessions").click();
    await expect(p.locator(".st-ledger")).toHaveCount(3);
    await shot("session-details");
    console.log(
      "Sessions, partial costs, sorting, drill-down, reported context, quota projection, stale reading and restart verified",
    );
  },
  { env: { ATLAS_CLAUDE: "1" } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
