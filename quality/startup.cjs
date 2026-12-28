const { run, expect, assert } = require("./harness.cjs");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { check } = require("./audit.cjs");
run(
  async ({ p, visit, button, label, root, companyId, post, ep, get, stop, start, ready, restart, shot }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    await post(ep("todos"), {
      action: "create",
      title: "Keep this task",
      dueDate: null,
      project: "",
      requestId: crypto.randomUUID(),
      id: crypto.randomUUID(),
      expectedRevision: 0,
    });
    await visit("/");
    await p.locator(".wu-panel textarea").fill("Local recovery test");
    await p.getByRole("link", { name: "Settings", exact: true }).click();
    await button("Back up here").click();
    await label("Backup name").fill("Saved before damage");
    await button("Create recovery point").click();
    await p.getByText("Recovery point saved and checked.").waitFor();
    await button("Export").click();
    await label("Backup password").fill("temporary test password");
    await label("Confirm password").fill("temporary test password");
    const [backup] = await Promise.all([
      p.waitForEvent("download"),
      button("Download encrypted file").click(),
    ]);
    const contents = readFileSync(await backup.path());
    const breakFile = async (file) => {
      await stop();
      writeFileSync(file, "test damage");
      await start();
      await button("Refresh workspace").click();
      await Promise.all([p.waitForEvent("load"), button("Open recovery").click()]);
      await ready();
      await p.getByRole("heading", { name: "Recover your workspace" }).waitFor();
      await expect(button("Create dashboard")).toHaveCount(0);
    };
    const taskFile = join(root, companyId, "todos.json");
    await breakFile(taskFile);
    const select = p.getByRole("combobox", { name: "Restore from" });
    await select.selectOption({ index: 1 });
    await expect(button("Restore workspace")).toBeDisabled();
    await p.setViewportSize({ width: 320, height: 640 });
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(
      (await check(p)).filter((issue) => ["critical", "serious"].includes(issue.impact)),
      [],
    );
    await shot("small");
    const restore = async () => {
      await label("Open this backup as a new copy").check();
      await Promise.all([p.waitForEvent("load"), button("Restore workspace").click()]);
      await ready();
      const active = (await get("/api/companies"))[0].id;
      assert.notEqual(active, companyId);
      assert.equal((await get(ep("todos").replace(companyId, active))).items[0].title, "Keep this task");
      await expect(p.locator(".wu-panel textarea")).toHaveValue("Local recovery test");
      return active;
    };
    const copied = await restore();
    assert.equal(readFileSync(taskFile, "utf8"), "test damage");
    await p.setViewportSize({ width: 1366, height: 840 });
    await breakFile(join(root, "workspace.json"));
    await expect(p.getByText(/index is missing/)).toBeVisible();
    await select.selectOption("archive");
    await label("Atlas backup").setInputFiles({
      name: "restore.atlas",
      mimeType: "application/octet-stream",
      buffer: contents,
    });
    await label("Backup password").fill("wrong test password");
    await button("Check file").click();
    await expect(p.getByRole("alert")).toContainText("incorrect");
    assert.equal(readFileSync(join(root, "workspace.json"), "utf8"), "test damage");
    await label("Backup password").fill("temporary test password");
    await button("Check file").click();
    await button("Restore workspace").waitFor();
    await shot("checked");
    assert.deepEqual(
      (await check(p)).filter((issue) => ["critical", "serious"].includes(issue.impact)),
      [],
    );
    const last = await restore();
    assert.notEqual(last, copied);
    await restart();
    await p.reload();
    await ready();
    await expect(p.locator(".wu-panel textarea")).toHaveValue("Local recovery test");
    assert.equal((await get("/api/companies"))[0].id, last);
    console.log(
      "Boot recovery from broken tasks and damaged workspace index, wrong password, mobile and restart verified.",
    );
  },
).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
