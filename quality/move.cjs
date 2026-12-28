// Separate servers and separate browser profiles on either side of the transfer.
const { run, assert, expect, save } = require("./harness.cjs");
const { readFileSync } = require("node:fs");
const { check } = require("./audit.cjs");
const { randomUUID } = require("node:crypto");
const pass = "temporary test only";
async function verify() {
  let archive;
  await run(async ({ p, visit, post, ep, label, button }) => {
    await post(ep("todos"), {
      action: "create",
      id: randomUUID(),
      requestId: randomUUID(),
      expectedRevision: 0,
      title: "Travel with this task",
      dueDate: null,
      project: "",
    });
    await visit("/");
    await label("Quick note text").fill("Cross-device note · café");
    await visit("/#personal");
    await button("Import CSV").click();
    const day = await p.evaluate(() => new Intl.DateTimeFormat("sv-SE").format(new Date()));
    const csv =
      "date,sleepMinutes\n" +
      Array.from(
        { length: 7 },
        (_, i) => new Date(Date.parse(day) - (6 - i) * 86400000).toISOString().slice(0, 10) + ",379",
      ).join("\n");
    await label("Daily CSV").setInputFiles({
      name: "sleep.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    });
    await button("Merge into manual log").click();
    await p.getByText(/across 7 days/).waitFor();
    await button("Show manual readings on Twin").click();
    await p.getByText("Manual readings", { exact: true }).waitFor();
    await visit("/#settings");
    await button("Export").click();
    await label("Backup password").fill(pass);
    await label("Confirm password").fill(pass);
    await label("Include personal readings and history without a file link").check();
    const dl = p.waitForEvent("download");
    await button("Download encrypted file").click();
    archive = readFileSync(await (await dl).path());
    assert(!archive.includes("Travel with this task"));
  });
  await run(
    async ({ p, get, url, visit, restart, ready, button, label, shot }) => {
      const writes = [];
      p.on("request", (r) => {
        if (r.method() === "POST") writes.push([r.url(), r.postData()]);
      });
      await p.addInitScript({ path: require.resolve("axe-core") });
      const file = { name: "travel.atlas", mimeType: "application/octet-stream", buffer: archive };
      const move = async () => {
        await label("Backup file").setInputFiles(file);
        await label("Backup password").fill(pass);
        await button("Check file").click();
        await p.getByText(/1 task · 0 projects · 0 notes · Quick note/).waitFor();
        await expect(button("Restore workspace")).toBeDisabled();
        await expect(label("Import personal readings and history on this device")).not.toBeChecked();
      };
      await p.setViewportSize({ width: 320, height: 568 });
      await visit();
      await button("Restore backup").click();
      await move();
      await expect(p.getByText("Atlas test", { exact: true })).toBeFocused();
      assert.equal(writes.length, 0);
      assert.deepEqual(await get("/api/companies"), []);
      const audit = await check(p);
      save("audit.json", audit);
      assert.deepEqual(
        audit.filter((i) => ["critical", "serious"].includes(i.impact)),
        [],
      );
      assert(await p.locator("dialog").evaluate((n) => n.scrollWidth <= n.clientWidth));
      await shot("check");
      await p.keyboard.press("Escape");
      await expect(button("Restore backup")).toBeFocused();
      await button("Restore backup").click();
      await move();
      await label("Use this backup as my starting workspace").check();
      await Promise.all([p.waitForURL("**/LOCAL/workspace/home#home"), button("Restore workspace").click()]);
      await ready();
      const details = writes.filter(([url]) => url.endsWith("/setup-import"));
      assert.equal(details.length, 1);
      assert(!/sleepMinutes|Cross-device note|temporary test only/i.test(details[0][1]));
      const first = (await get("/api/companies"))[0];
      assert.equal(first.name, "Atlas test");
      await p.setViewportSize({ width: 1600, height: 1000 });
      await expect(label("Quick note text")).toHaveValue("Cross-device note · café");
      await expect(p.locator(".tw")).not.toContainText("6h 19m");
      await expect(p.getByRole("checkbox", { name: "Travel with this task", exact: true })).toBeVisible();
      await p.getByRole("link", { name: "Settings", exact: true }).click();
      await button("Import").click();
      await move();
      await expect(p.getByRole("combobox", { name: "Import destination", exact: true })).toHaveValue("copy");
      await expect(label("Name after import")).toHaveValue("Atlas test (copy)");
      await p.getByRole("combobox", { name: "Import destination", exact: true }).selectOption("restore");
      await expect(label("Name after import")).toHaveValue("Atlas test");
      await p.getByRole("combobox", { name: "Import destination", exact: true }).selectOption("copy");
      await label("Name after import").fill("Restored copy");
      await label("Import personal readings and history on this device").check();
      await label("I’m ready to switch workspaces").check();
      await shot("copy");
      await Promise.all([p.waitForEvent("load"), button("Restore workspace").click()]);
      await ready();
      assert.equal((await get("/api/companies"))[0].name, "Restored copy");
      await restart();
      await visit("/");
      await expect(p.locator(".tw")).toContainText("6h 19m");
      await expect(label("Quick note text")).toHaveValue("Cross-device note · café");
      await p.getByRole("link", { name: "Settings", exact: true }).click();
      await button("Open Atlas test").click();
      await button("Switch workspace").click();
      await expect(p.locator(".atlas-local-brand")).toContainText("Atlas test");
      await ready();
      await expect(label("Quick note text")).toHaveValue("Cross-device note · café");
      await expect(p.locator(".tw")).not.toContainText("6h 19m");
      assert.equal((await get("/api/companies"))[0].id, first.id);
      console.log(
        "New installation, local-only verification, Unicode, separate imports, history consent and switching after restart passed.",
      );
    },
    { empty: true },
  );
}
verify().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
