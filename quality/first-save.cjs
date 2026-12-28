const { run, expect, assert, save, preload } = require("./harness.cjs");
const { check } = require("./audit.cjs");

run(
  async ({ p, visit, button, label, shot, get, ready, restart }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const title = "My first project";
    await visit();
    const name = label("Workspace name");
    await name.fill(title);
    let writes = 0;
    p.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/api/workspace/setup")) writes++;
    });
    await button("Skip setup").click();
    await expect(p.getByRole("alert")).toContainText("Check free space");
    await expect(name).toHaveValue(title);
    await expect(p.locator("body")).not.toContainText("synthetic filesystem");
    assert.deepEqual(await get("/api/companies"), []);
    const audit = {};
    audit.failure = await check(p);
    await shot("retry-save");
    await p.getByRole("button", { name: /Guide me through setup/ }).click();
    await expect(p.getByRole("heading", { name: "Finish opening Home" })).toBeVisible({ timeout: 26000 });
    const retry = button("Open Home");
    await expect(p.getByRole("combobox")).toHaveCount(0);
    await expect(retry).toBeVisible();
    await expect(p.locator("body")).not.toContainText("synthetic filesystem");
    audit.activation = await check(p);
    await shot("retry-activation");
    await retry.click();
    await expect(p.locator(".atlas-home").first()).toBeVisible({ timeout: 30000 });
    await ready();
    await expect(p.locator(".az-wizard")).toBeVisible({ timeout: 26000 });
    assert.equal(writes, 2);
    const companies = await get("/api/companies");
    assert.equal(companies.length, 1);
    assert.equal(companies[0].name, title);
    await restart();
    await visit();
    await expect(p.locator(".atlas-home").first()).toBeVisible({ timeout: 30000 });
    assert.equal((await get("/api/companies"))[0].id, companies[0].id);
    save("audit.json", audit);
    assert.deepEqual(
      Object.values(audit)
        .flat()
        .filter((x) => ["serious", "critical"].includes(x.impact)),
      [],
    );
    console.log(
      "Disk full before commit and after first index. One verified workspace through retry and restart.",
    );
  },
  { empty: true, viewport: { width: 360, height: 720 }, env: { NODE_OPTIONS: preload("first-save.mjs") } },
).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
