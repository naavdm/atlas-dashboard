// The only source used here is an isolated local Hermes job file.
const { run, expect, assert, scratch } = require("./harness.cjs");
const { mkdirSync, writeFileSync } = require("node:fs");
const { check } = require("./audit.cjs");
const home = scratch + "/fixture";
mkdirSync(home + "/.hermes/cron", { recursive: true });
writeFileSync(
  home + "/.hermes/cron/jobs.json",
  JSON.stringify({ jobs: [{ id: "fixture", name: "Review test builds", last_status: "ok" }] }),
);
run(
  async ({ p, visit, button, ready, shot, restart, get, ep, post }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const read = async () => get(ep("home-layouts"));
    const before = await read();
    before.preferences.layout.settings = { clock: ["24"], todos: ["day"] };
    await post(ep("home-layouts"), { expectedRevision: before.revision, preferences: before.preferences });
    const current = (await read()).preferences;
    await visit("/#integrations/connect%3Ahermes");
    const modal = p.getByRole("dialog", { name: "Home suggestions", exact: true });
    await p.getByRole("combobox", { name: "Refresh while open" }).selectOption("0");
    await button("Connect and check").click();
    await p.getByText("Read verified", { exact: true }).waitFor();
    await button("Done").click();
    const show = p.getByRole("button", { name: /^Home suggestions/ });
    await show.click();
    await expect(modal).toContainText("Run monitor");
    for (const width of [1440, 390, 320]) {
      await p.setViewportSize({ width, height: width > 420 ? 910 : 750 });
      await expect(modal).toBeVisible();
      assert.deepEqual(await check(p), []);
      assert(await modal.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
      if (width !== 320) await shot("matches-" + width);
    }
    await button("Live preview").click();
    await p.getByRole("dialog", { name: "Home preview" }).waitFor();
    await button("Back to review").click();
    await modal.getByRole("button", { name: "Cancel" }).click();
    assert.deepEqual((await read()).preferences, current);
    await show.click();
    const boxes = modal.getByRole("checkbox");
    for (const box of await boxes.all()) await box.uncheck();
    await expect(button("Add 0 widgets")).toBeDisabled();
    await modal.getByRole("checkbox", { name: /Run monitor/ }).check();
    await button("Add 1 widget").click();
    const undo = button("Undo layout");
    await undo.waitFor();
    const appended = (await read()).preferences;
    const expected = structuredClone(current);
    expected.layout.hidden = expected.layout.hidden.filter((id) => id !== "jobs");
    expected.layout.lanes.center = expected.layout.lanes.center.filter((id) => id !== "jobs").concat("jobs");
    assert.deepEqual(appended, expected);
    await undo.click();
    await expect(modal).toContainText("previous layout");
    await expect.poll(async () => (await read()).preferences).toEqual(current);
    await button("Open Home").click();
    await ready();
    await restart();
    await visit("/#integrations");
    await expect(show).toHaveCount(0);
    await button("Refresh Hermes").click();
    await expect(show).toBeVisible();
    await visit("/#settings/access");
    await button("Review data sources").click();
    await button("Manage Hermes").click();
    await expect(p.getByRole("dialog")).toContainText("Manage Hermes");
    console.log(
      "Evidence-based suggestions, isolated preview, cancel, selective append, undo and reconnect passed",
    );
  },
  { env: { ATLAS_USER_HOME: home }, starter: "overview" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
