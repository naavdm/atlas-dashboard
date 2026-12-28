const { run, expect, assert } = require("./harness.cjs");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { check } = require("./audit.cjs");

run(async ({ p, visit, ready, button, label, ep, get, post, root, stop, start, shot }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const dialog = p.getByRole("dialog");
  const readings = label("Import personal readings and history on this device");
  const confirm = label("I’m ready to switch workspaces");
  const submit = button("Restore workspace");
  const remove = button("Remove all readings on this device");
  const restore = async () => {
    await Promise.all([p.waitForEvent("load"), submit.click()]);
    await ready();
    await visit("/");
    await expect(p.locator(".wu-panel textarea")).toHaveValue("Retain these preferences");
  };
  const clean = async () => {
    await expect(p.locator(".tw")).not.toContainText("7h 46m");
    await visit("/#personal");
    await expect(button("Export CSV")).toBeDisabled();
    await expect(remove).toHaveCount(0);
  };
  const restored = async () => {
    await expect(p.locator(".tw")).toContainText("7h 46m");
    await visit("/#personal");
    await p.getByText(/across 2 days/).waitFor();
    await expect(remove).toBeVisible();
  };
  const save = async (name) => {
    await visit("/#settings");
    await button("Back up here").click();
    await label("Backup name").fill(name);
    const include = dialog.getByRole("checkbox");
    await expect(include).not.toBeChecked();
    await include.check();
    await button("Create recovery point").click();
    await p.getByText("Recovery point saved and checked.").waitFor();
  };
  const review = async (name) => {
    await visit("/#settings");
    await p.locator(".st-points .st-row").filter({ hasText: name }).getByRole("button", {
      name: "Restore",
    }).click();
  };
  const open = async (name) => {
    await review(name);
    await expect(readings).toBeVisible();
    await expect(readings).not.toBeChecked();
    await expect(confirm).not.toBeChecked();
    await expect(submit).toBeDisabled();
  };
  const compact = async (name) => {
    await p.setViewportSize({ width: 360, height: 740 });
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(
      (await check(p)).filter((v) => ["critical", "serious"].includes(v.impact)),
      [],
    );
    await shot(name);
    await p.setViewportSize({ width: 1440, height: 940 });
  };
  await visit("/");
  await p.locator(".wu-panel textarea").fill("Retain these preferences");
  await visit("/#personal");
  const days = [2, 1].map((n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10));
  await button("Import CSV").click();
  await label("Daily CSV").setInputFiles({
    name: "manual.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("date,sleepMinutes\n" + days[0] + ",411\n" + days[1] + ",466"),
  });
  await button("Merge into manual log").click();
  await p.getByText(/across 2 days/).waitFor();
  await save("History only");
  await visit("/#personal");
  await button("Show manual readings on Twin").click();
  await p.getByText("Manual readings", { exact: true }).waitFor();
  await save("Active readings");
  assert(!JSON.stringify(await get(ep("portable"))).includes("sleepMinutes"));
  await visit("/#personal");
  await remove.click();
  await button("Confirm removal").click();
  await dialog.waitFor({ state: "detached" });
  await expect(remove).toHaveCount(0);

  await open("History only");
  await confirm.check();
  await readings.check();
  await expect(confirm).not.toBeChecked();
  await button("Close dialog").click();
  // An ordinary snapshot from another browser has no local settings attached.
  await post(ep("recovery"), { action: "snapshot", label: "Workspace only" });
  await p.reload();
  await ready();
  await review("Workspace only");
  await expect(dialog).toContainText("This browser has no device settings saved");
  await expect(readings).toHaveCount(0);
  await button("Close dialog").click();
  await open("Active readings");
  await compact("settings");
  await confirm.check();
  await restore();
  await clean();
  await open("Active readings");
  await readings.check();
  await confirm.check();
  await restore();
  await restored();
  console.log("Settings restores require separate consent. Declining preserves the saved point.");

  const select = p.getByRole("combobox", { name: "Restore from" });
  const startup = async () => {
    const active = (await get("/api/companies"))[0].id;
    await stop();
    // Only the disposable fixture's current workspace is damaged.
    writeFileSync(join(root, active, "todos.json"), "fixture damage");
    await start();
    await visit("/");
    await p.getByRole("heading", { name: "Recover your workspace" }).waitFor();
  };
  const choose = async (name) => {
    const option = select.getByRole("option", { name: new RegExp("^" + name) });
    await select.selectOption(await option.getAttribute("value"));
    await expect(readings).toBeVisible();
    await expect(readings).not.toBeChecked();
    await expect(submit).toBeDisabled();
  };
  const approve = label("Open this backup as a new copy");
  await startup();
  await choose("History only");
  await approve.check();
  await readings.check();
  await expect(approve).not.toBeChecked();
  await approve.check();
  await choose("Active readings");
  await compact("startup");
  await approve.check();
  await restore();
  await clean();
  await startup();
  await choose("Active readings");
  await readings.check();
  await approve.check();
  await restore();
  await restored();
  console.log("Startup default omission, opt-in and switching points verified.");
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
