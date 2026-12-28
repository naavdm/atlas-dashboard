// Both reports are synthetic. This test never invokes a CLI or a provider.
const { run, assert, expect, save } = require("./harness.cjs");
run(async ({ p, visit, companyId, button, label, shot, restart }) => {
  const stamp = Date.now() - 4000,
    day = 86400000;
  const codex = "atlas.quota.v1:" + companyId,
    claude = "atlas.claude.v1:" + companyId;
  const read = (k) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), k);
  const requests = [];
  await p.route("**/api/companies", async (r) => {
    const response = await r.fetch(),
      data = await response.json();
    data[0].quotaSources = { codex: true, claude: true };
    await r.fulfill({ response, json: data });
  });
  await p.route("**/api/workspace/atlas/owner/*quota/**", (r) => {
    const other = r.request().url().includes("claude-quota");
    requests.push(other ? "claude" : "codex");
    return r.fulfill({
      json: {
        status: "ready",
        at: Date.now() - 1,
        windows: [{ minutes: 10080, used: other ? 41 : 15, reset: stamp + 3 * day }],
      },
    });
  });
  async function settings() {
    await visit("/#settings");
    await p.getByText("Workspace storage", { exact: true }).click();
    await p.getByText("Data on this device", { exact: true }).click();
  }
  await settings();
  const extended = label("Keep 28 days for both quota readers");
  await expect(extended).not.toBeChecked();
  const prior = Array.from({ length: 42 }, (_, i) => ({
    at: stamp - (21 - i * 0.5) * day,
    minutes: 10080,
    reset: stamp + 3 * day,
    used: i / 3,
  }));
  await p.evaluate(({ k, rows }) => localStorage.setItem(k, JSON.stringify(rows)), { k: codex, rows: prior });
  await extended.check();
  await visit("/#integrations/quota");
  const modal = p.getByRole("dialog", { name: "AI quota setup" });
  const act = (name) => modal.getByRole("button", { name, exact: true });
  await expect(act("Check Codex limits")).toBeVisible();
  assert.deepEqual(requests, []);
  await act("Check Codex limits").click();
  await expect(modal).toContainText("85% remaining");
  await act("Claude Code").click();
  await act("Check Claude Code limits").click();
  await expect(modal).toContainText("59% remaining");
  assert.deepEqual(requests, ["codex", "claude"]);
  assert.equal((await read(codex))[0].at, prior[0].at);
  assert.equal((await read(claude))[0].used, 41);
  await restart();
  await visit("/#usage");
  const panel = p.locator(".aq");
  await expect(panel).toContainText("85%");
  await expect(label("Chart history")).toHaveValue("7");
  const previous = await panel.getByRole("slider").getAttribute("aria-valuemax");
  await label("Chart history").selectOption("28");
  await expect(panel).toContainText("hourly samples");
  const next = await panel.getByRole("slider").getAttribute("aria-valuemax");
  assert(Number(next) > Number(previous));
  await panel.scrollIntoViewIfNeeded();
  await shot("archive");
  await button("Clear history").click();
  assert.equal(await read(codex), null);
  assert.equal((await read(claude))[0].used, 41);
  await settings();
  await expect(extended).toBeChecked();
  await label("Save quota history").uncheck();
  await visit("/#integrations/quota");
  await act("Check Codex limits").click();
  await expect(modal).toContainText("85% remaining");
  assert.equal(await read(codex), null);
  save("requests.json", { requests, previous, next });
  console.log(
    "Opt-in, both providers without extra polling, restart, short and long history, independent clear and opt-out passed.",
  );
});
