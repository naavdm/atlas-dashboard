const { run, expect, assert, save } = require("./harness.cjs");
const action = (p, name) => p.getByRole("button", { name });
(async () => {
  await run(
    async ({ p, visit, button, label, ready, shot, restart, get }) => {
      const before = Date.now();
      await visit();
      const launch = Date.now();
      await action(p, /Guide me/).click();
      await action(p, /Build projects/).click();
      await button("Continue").click();
      await action(p, /By hand/).click();
      await button("Review Home").click();
      await button("Apply changes").click();
      await action(p, /Plan my day Choose/).click();
      await label("Project name").fill("Test canvas");
      await label("Task 1").fill("Sketch the layout");
      await button("Save plan").click();
      await p.getByRole("checkbox", { name: "Sketch the layout" }).waitFor();
      await expect(p.locator("[data-widget=projects]")).toContainText("Test canvas");
      save("first-plan.json", {
        welcomeMs: launch - before,
        visibleProjectAndTaskMs: Date.now() - before,
        automated: true,
      });
      assert(Date.now() - before < 120000);
      await shot("first-plan");
    },
    { empty: true, motion: "no-preference" },
  );
  console.log("Timed, account-free cold first run with a project and daily task passed");
  await run(async ({ p, visit, button, ready, shot, restart, get, ep, companyId, url }) => {
    const old = await get(ep("home-layouts"));
    await visit("/");
    await p.locator(".wu-panel textarea").fill("Pre-setup local note");
    await p.getByRole("link", { name: "Settings", exact: true }).click();
    await p.getByLabel("Hide workspace name").check();
    await button("Configure with AI").click();
    const c = {
      version: 1,
      aims: ["habits"],
      create: {
        tasks: [{ title: "Trial task", today: true }],
        routine: { title: "Trial routine", days: "daily" },
      },
    };
    await p.locator("#az-proposal").fill(JSON.stringify(c));
    await button("Review plan").click();
    const select = p.getByLabel("Layout change");
    await expect(select).toHaveValue("append");
    const other = await p.context().newPage();
    await other.goto(url);
    await other.evaluate((id) => {
      const k = "atlas.home.layout.v1:" + id,
        stored = JSON.parse(localStorage.getItem(k));
      stored.layout.settings = { ...stored.layout.settings, clock: ["24"] };
      localStorage.setItem(k, JSON.stringify(stored));
    }, companyId);
    await expect(button("Refresh preview")).toBeVisible();
    await expect(button("Apply changes")).toBeDisabled();
    await button("Refresh preview").click();
    await other.close();
    await select.selectOption("keep");
    let dropped = false;
    await p.route("**/apply-setup/*", async (route) => {
      if (dropped) return route.continue();
      dropped = true;
      await route.fetch();
      await route.abort("failed");
    });
    await button("Apply changes").click();
    await expect(p.locator(".az-wizard")).toContainText(/confirm the update/);
    assert.equal((await get(ep("todos"))).items.length, 1);
    await button("Apply changes").click();
    await expect(button("Open Home")).toBeVisible();
    await button("Open Home").click();
    await restart();
    await p.reload();
    await ready();
    assert.equal((await get(ep("todos"))).items.length, 1);
    assert.equal((await get(ep("planner"))).routines.length, 1);
    const updated = await get(ep("home-layouts"));
    assert.deepEqual(updated.preferences.layout.lanes, old.preferences.layout.lanes);
    assert.deepEqual(updated.preferences.templates, old.preferences.templates);
    assert.equal((await get(ep("connections"))).sources.length, 0);
    assert.equal((await get(ep("recovery"))).points.length, 1);
    await shot("retry");
    await p.locator(".wu-panel textarea").fill("After setup");
    await p.getByRole("link", { name: "Settings", exact: true }).click();
    await p.getByLabel("Hide workspace name").uncheck();
    await button("Restore").click();
    await p.getByRole("dialog").getByRole("checkbox").check();
    await Promise.all([p.waitForEvent("load"), button("Restore workspace").click()]);
    await ready();
    const restored = (await get("/api/companies"))[0].id;
    assert.notEqual(restored, companyId);
    assert.equal((await get(ep("todos").replace(companyId, restored))).items.length, 0);
    await expect(p.getByLabel("Hide workspace name")).toBeChecked();
    await p.getByRole("link", { name: "Home", exact: true }).click();
    await expect(p.locator(".wu-panel textarea")).toHaveValue("Pre-setup local note");
  });
  console.log(
    "Second-tab change, user-kept layout, lost save reply, exactly-once records and restart passed",
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
