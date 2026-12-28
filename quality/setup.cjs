const { run, expect, assert, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(
  async ({ p, visit, button, label, shot, get, restart, ready }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    await visit();
    await p.getByRole("button",{name:/Choose a layout/}).click();
    await expect(label("Workspace name")).toHaveValue("My workspace");
    await expect(p.getByRole("radio")).toHaveCount(6);
    await label("Workspace name").fill("   ");
    await expect(button("Create dashboard")).toBeDisabled();
    await label("Workspace name").fill("Atlas test");
    const start = p.locator("input[value=developer]");
    await start.focus();
    await p.keyboard.press("Space");
    await expect(start).toBeChecked();
    const results = {};
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [640, 800],
      [768, 460],
      [1030, 820],
      [1366, 768],
      [1600, 1000],
    ]) {
      await p.setViewportSize({ width, height });
      await p.evaluate(() => document.fonts.ready);
      await p.evaluate(() => {
        window.scrollTo(0, 0);
        document.querySelectorAll("main,main *").forEach((e) => {
          e.scrollTop = 0;
        });
      });
      await shot("setup-" + width);
      await expect(button("Restore backup")).toBeVisible();
      if (width >= 1030) await expect(button("Create dashboard")).toBeInViewport({ ratio: 1 });
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const spills = await p.evaluate(() => {
        const issues = [];
        for (const tile of document.querySelectorAll(".as-preview")) {
          if (!tile.clientWidth) continue;
          const box = tile.getBoundingClientRect();
          for (const node of tile.querySelectorAll(".as-mini,svg,i")) {
            const rect = node.getBoundingClientRect();
            if (
              rect.width &&
              rect.height &&
              (rect.left < box.left - 0.5 ||
                rect.right > box.right + 0.5 ||
                rect.top < box.top - 0.5 ||
                rect.bottom > box.bottom + 0.5)
            ) {
              issues.push([tile.previousElementSibling?.value, node.getAttribute("class")]);
            }
          }
        }
        return issues;
      });
      assert.deepEqual(spills, [], "Starter thumbnails must fit at " + width);
      results[width] = await check(p);
      save("audit.json", results);
    }
    for (const issues of Object.values(results))
      assert.deepEqual(
        issues.filter((i) => ["critical", "serious"].includes(i.impact)),
        [],
      );
    await button("Create dashboard").click();
    await p.waitForURL("**/LOCAL/workspace/home");
    await p.locator(".home-grid[data-home-ready=true]").waitFor();
    await ready();
    await expect(p.locator(".tw-stage")).toBeVisible();
    const workspaces = await get("/api/companies");
    assert.equal(workspaces.length, 1);
    assert.equal(workspaces[0].name, "Atlas test");
    await restart();
    await p.reload();
    await ready();
    await expect(p.locator(".tw-stage")).toBeVisible();
    await expect(p.getByRole("button", { name: "Create dashboard" })).toHaveCount(0);
    assert.deepEqual(
      (await get("/api/companies")).map((w) => w.id),
      workspaces.map((w) => w.id),
    );
    console.log(
      "First run, keyboard layout choice, seven widths, name validation, local save and restart passed.",
    );
  },
  { empty: true },
).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
