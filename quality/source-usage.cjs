// Two independent feeds can share a human label and even a session key.
const { run, expect, assert, scratch } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
const { join } = require("node:path");
const { mkdtempSync, mkdirSync, writeFileSync } = require("node:fs");
const home = mkdtempSync(join(scratch, "identical-sources-"));
const dir = join(home, ".atlas-agents");
mkdirSync(dir);
run(
  async ({ p, visit, button, label, ep, post, get, restart }) => {
    const at = new Date(Date.now() - 1000).toISOString();
    const connect = async (target, total) => {
      const row = {
        id: "work",
        session: "alpha",
        provider: "Test",
        model: target,
        at,
        total,
        input: total - 12,
        output: 12,
      };
      writeFileSync(
        join(dir, target + ".json"),
        JSON.stringify({ version: 1, agent: target, status: "Idle", at, usage: [row] }),
      );
      const config = { id: id(), label: "Builder", source: "agentFeed", target, enabled: true, minutes: 0 };
      const { sources } = await post(ep("connections"), {
        action: "connect",
        expectedRevision: null,
        config,
      });
      const source = sources.find((s) => s.config.id === config.id);
      assert.equal(source.error, null);
      assert.equal(source.data.usage.length, 1);
      return source;
    };
    const blue = await connect("oceans", 125);
    const gold = await connect("sunrise", 348);
    await visit("/#agents");
    const sourceCards = p.locator(".st-agent-source");
    await expect(sourceCards).toHaveCount(2);
    await sourceCards.first().getByRole("button", { name: "Source usage" }).click();
    const records = p.locator(".st-ledger");

    await expect(records.first()).toBeVisible();
    assert.equal(await records.count(), 1, "a single reader opens only its own usage");
    const link = p.url();
    const chosen = [blue, gold].find((s) => link.includes(s.config.id));
    assert(chosen);
    const other = chosen.config.id === blue.config.id ? gold : blue;
    await expect(records.first()).toContainText(chosen.config.target);
    await button("Filters").click();
    const fields = p.getByRole("dialog", { name: "Filter usage" });
    const picker = fields.getByRole("combobox", { name: "Source", exact: true });
    await expect(picker.locator("option")).toHaveCount(3);
    assert.equal(new Set(await picker.locator("option").allTextContents()).size, 3);
    const values = await picker.evaluate((e) => Array.from(e.options, (x) => x.value));
    const alternative = values.find((key) => key && key.includes(other.config.id));
    assert(alternative);
    await picker.selectOption(alternative);
    await button("Apply filters").click();
    await expect(records).toHaveCount(1);
    await expect(records.first()).toContainText(other.config.target);
    await button("Clear filters").click();
    await expect(records).toHaveCount(2);
    await label("Group by").selectOption("label");
    const groups = p.locator(".st-rank");
    await expect(groups).toHaveCount(2);
    const captions = await groups.locator("strong").allTextContents();
    assert.equal(new Set(captions).size, 2);
    assert(captions.every((c) => c.includes("Builder") && c.length < 30));
    await groups.last().click();
    await expect(records).toHaveCount(1);
    await expect(records.first()).toContainText("oceans");
    await visit("/#integrations");
    const inspect = p.getByRole("button", { name: "View usage", exact: true });
    await expect(inspect).toHaveCount(2);
    await inspect.last().click();
    await expect(records).toHaveCount(1);
    const destination = [blue, gold].find((s) => p.url().includes(s.config.id));
    assert(destination);
    await expect(records.first()).toContainText(destination.config.target);
    const edited = await post(ep("connections"), {
      action: "edit",
      config: { ...destination.config, label: "Renamed feed" },
      expectedRevision: destination.configRevision,
    });
    const updated = edited.sources.find((s) => s.config.id === destination.config.id);
    assert.equal(updated.config.label, "Renamed feed");
    await restart();
    // Minutes=0 leaves the private, transient snapshots empty on restart.
    // Read both explicitly to ensure the saved link still selects one origin.
    for (const { config } of [blue, gold])
      await post(ep("connections"), { action: "refresh", id: config.id, force: true });
    await p.reload();
    await expect(records).toHaveCount(1);
    await expect(records.first()).toContainText(destination.config.target);
    await expect(p.getByRole("button",{name:/Source · Renamed feed/})).toBeVisible();
    const remove={action:"remove",id:destination.config.id,expectedRevision:updated.configRevision};
    // Configuration revisions are deliberately invalid after a restart.
    await post(ep("connections"),remove,409);
    const fresh=(await get(ep("connections"))).sources.find(s=>s.config.id===destination.config.id);
    assert.notEqual(fresh.configRevision,updated.configRevision);
    await post(ep("connections"),{...remove, expectedRevision:fresh.configRevision});
    await p.reload();
    await expect(button("Clear filters")).toBeVisible();
    await expect(p.getByText("No matching usage", { exact: true })).toBeVisible();
    await expect(p.getByRole("button", { name: /Source · Unavailable/ })).toBeVisible();
    await expect(records).toHaveCount(0);
    await button("Clear filters").click();
    await expect(records).toHaveCount(1);
    console.log("Exact source identity, filter, breakdown, link, restart and removal passed");
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
