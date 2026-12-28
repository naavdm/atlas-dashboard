// Guided setup against a disposable session database. No real user profile or CLI.
const { run, expect, assert, scratch } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { mkdtempSync, mkdirSync } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const home = mkdtempSync(scratch + "/tracking-");
mkdirSync(home + "/.codex");
function sql(statement) {
  const db = new DatabaseSync(home + "/.codex/state_5.sqlite");
  try {
    db.exec(statement);
  } finally {
    db.close();
  }
}
sql("CREATE TABLE threads(id TEXT, updated_at INTEGER, tokens_used INTEGER)");
const env = { ATLAS_USER_HOME: home, ATLAS_CODEX_BIN: home + "/absent/codex" };

run(async ({ p, visit, button, shot, get, restart }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  await visit();
  await p.getByRole("button", { name: /Guide me/ }).click();
  await p.getByRole("button", { name: /Track AI usage/ }).click();
  await button("Continue").click();
  await button("Continue").click();
  await button("Codex").click();
  const panel = p.getByRole("region", { name: "Codex tracking" });
  const action = (name) => panel.getByRole("button", { name, exact: true });
  const path = "/api/workspace/atlas/owner/connections/" + (await get("/api/companies"))[0].id;
  const read = async () => (await get(path)).sources[0];
  const totals = p.getByRole("checkbox", { name: "Measure token changes between checks" });
  const detail = p.getByRole("checkbox", { name: "Keep session breakdowns" });
  const form = p.getByRole("dialog", { name: "Connect Codex sessions" });
  await action("Connect").click();
  await expect(totals).not.toBeChecked();
  await expect(detail).toHaveCount(0);
  await totals.check();
  await expect(detail).not.toBeChecked();
  await detail.check();
  await totals.uncheck();
  await totals.check();
  await expect(detail).not.toBeChecked();
  const more = form.getByText("More options", { exact: true });
  const name = form.getByRole("textbox", { name: "Connection name" });
  await more.click();
  await name.fill("");
  await more.click();
  await button("Connect and check").click();
  await expect(name).toBeVisible();
  await p.keyboard.press("Escape");
  await expect(form).toBeHidden();
  assert.equal(await read(), undefined);
  await action("Connect").click();
  await expect(totals).not.toBeChecked();
  await p.getByRole("combobox", { name: "Session location" }).selectOption("cli");
  await p.getByRole("combobox", { name: "Refresh while open" }).selectOption("0");
  await totals.check();
  await detail.check();
  await shot("options");
  assert.deepEqual(await check(p), []);
  await p.setViewportSize({ width: 320, height: 680 });
  await detail.scrollIntoViewIfNeeded();
  assert(await form.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
  await shot("phone");
  await button("Connect and check").click();
  const result = p.getByRole("dialog", { name: "Codex sessions", exact: true });
  await expect(result).toContainText("Waiting for a baseline");
  assert.equal((await read()).counterBaseline, undefined);
  await button("Done").click();
  await expect(panel).toContainText("Waiting for a baseline");
  async function retry(change, message) {
    sql(change);
    await p.waitForTimeout(1100); // Server coalesces consecutive successes for one second.
    await action("Check again").click();
    await expect(panel).toContainText(message);
    assert(await panel.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    return read();
  }
  const first = await retry("INSERT INTO threads VALUES ('private-id',unixepoch(),147)", "Baseline saved");
  assert(!first.config.breakdown && !first.config.pathMatching);
  assert.equal(first.counterBaseline.sessions, 1);
  assert.equal(first.counterBaseline.detailed, true);
  assert(first.intervals.windows.every(w => w.tokens === 0));
  await p.setViewportSize({ width: 1440, height: 940 });
  await action("Manage").click();
  await expect(totals).toBeChecked();
  await expect(detail).toBeChecked();
  await button("Save and check").click();
  await expect(result).toContainText("Baseline saved");
  await expect(result).toContainText("Check counters");
  await expect(result).not.toContainText("private-id");
  assert.deepEqual(await check(p), []);
  await shot("baseline");
  await button("Done").click();
  const next = await retry("UPDATE threads SET tokens_used=194, updated_at=unixepoch()", "Token increase recorded");
  assert.equal(next.intervals.windows.at(-1).tokens, 47);
  assert.equal(next.intervals.windows.at(-1).increases.length, 1);
  await shot("increase");
  await action("Manage").click();
  await detail.uncheck();
  await expect(p.getByText(/Saving clears local breakdowns/)).toBeVisible();
  await button("Save and check").click();
  await expect(result).toContainText("Only total changes are tracked");
  await button("Done").click();
  await restart();
  const saved = await read();
  assert.equal(saved.counterBaseline.detailed, false);
  assert.equal(saved.intervals.windows.at(-1).tokens, 47);
  assert.equal(saved.intervals.windows.at(-1).increases, undefined);
  console.log("Opt-in, cancellation, empty reader, baseline, increase, privacy, restart and accessibility passed.");
}, { empty: true, env }).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
