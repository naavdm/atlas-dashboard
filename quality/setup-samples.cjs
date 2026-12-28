const { run, expect, assert, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const find = (p, name) => p.getByRole("button", { name });

async function compare({ p, visit, button, label, shot, get, restart, ready }) {
  await p.addInitScript({ path: require.resolve("axe-core") });
  await visit();
  await find(p, /Guide me through setup/).click();
  for (const goal of [/Build projects/, /Plan my day Tasks/, /Track AI usage/, /Follow my health/])
    await find(p, goal).click();
  await button("Continue").click();
  await button("Continue").click();
  await button("Codex").click();
  await button("Continue").click();
  await button("Garmin Connect").click();
  await button("Review Home").click();
  await find(p, /Add a project and tasks/).click();
  const editor = p.getByRole("dialog", { name: "Plan your first day" });
  await editor.getByLabel("New project", { exact: true }).fill("Private project");
  await label("Task 1").fill("Private task");
  await button("Review records").click();
  const company = (await get("/api/companies"))[0].id;
  const todos = () => get("/api/workspace/atlas/owner/todos/" + company);
  await button("Live preview").click();
  const dialog = p.getByRole("dialog", { name: "Home preview" });
  const grid = dialog.locator(".az-grid");
  const widgets = () =>
    grid.locator("[data-widget]").evaluateAll((els) => els.map((e) => [e.dataset.widget, e.dataset.size]));
  const original = await widgets();
  await expect(button("Your data")).toHaveAttribute("aria-pressed", "true");
  await expect(grid).toContainText("Private task");
  await shot("draft");
  const writes = [];
  p.on("request", (r) => {
    if (r.method() !== "GET") writes.push(r.postData() || r.url());
  });
  await button("Sample data").press("Enter");
  await expect(button("Sample data")).toHaveAttribute("aria-pressed", "true");
  await expect(grid.locator(".home-grid")).toHaveAttribute("inert", "");
  await expect(grid).toContainText("Orbit release");
  await expect(grid).toContainText("Polish release notes");
  await expect(grid).not.toContainText("Private");
  assert.deepEqual(await widgets(), original);
  await p.evaluate(() => document.fonts.ready);
  const audit = {};
  for (const width of [1440, 320, 390, 768, 1920]) {
    await p.setViewportSize({ width, height: width > 990 ? 940 : 844 });
    const overflow = await dialog.evaluate((el) =>
      [el, el.querySelector(".az-grid"), el.querySelector(".az-preview-bar")].map(
        (e) => e.scrollWidth - e.clientWidth,
      ),
    );
    assert(
      overflow.every((x) => x <= 1),
      JSON.stringify({ width, overflow }),
    );
    if ([1440, 390].includes(width)) {
      audit[width] = await check(p);
      save("audit.json", audit);
      await shot("sample-" + width);
    }
  }
  assert.deepEqual(
    Object.values(audit)
      .flat()
      .filter((x) => ["serious", "critical"].includes(x.impact)),
    [],
  );
  assert.deepEqual(writes, []);
  await button("Your data").press("Space");
  await expect(grid).toContainText("Private task");
  await expect(grid).not.toContainText("Orbit release");
  await button("Sample data").click();
  await p.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  assert.equal((await todos()).items.length, 0);
  await button("Live preview").click();
  await expect(button("Your data")).toHaveAttribute("aria-pressed", "true");
  await expect(grid).toContainText("Private project");
  await button("Sample data").click();
  await button("Back to review").click();
  await button("Apply changes").click();
  await expect(p.locator(".az-wizard")).toContainText("ready to go");
  assert(!JSON.stringify(writes).includes("Orbit release"));
  await restart();
  await p.reload();
  await ready();
  const saved = await todos();
  assert.deepEqual(
    saved.items.map((t) => t.title),
    ["Private task"],
  );
  assert.deepEqual(
    saved.projects.map((t) => t.name),
    ["Private project"],
  );
  assert(!(await p.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes("Orbit release"))));
  await expect(p.locator(".home-grid")).not.toContainText("Orbit release");
}
async function developer({ p, visit, button, shot }) {
  await visit("/#settings");
  await button("Guided setup").click();
  await find(p, /Build projects/).click();
  await button("Continue").click();
  await find(p, /By hand/).click();
  await button("Review Home").click();
  await button("Live preview").click();
  const grid = p.locator(".az-grid");
  await button("Sample data").click();
  await expect(grid.locator("[data-widget=twin]")).toContainText("84");
  await expect(grid.locator("[data-widget=quota]")).toContainText("72%");
  await expect(grid.locator("video")).toHaveCount(0);
  await p.evaluate(() => document.fonts.ready);
  await p.setViewportSize({ width: 1920, height: 1440 });
  await grid
    .locator(".home-twin-figure img")
    .evaluateAll((els) => Promise.all(els.map((img) => img.decode())));
  await shot("developer");
  await button("Your data").click();
  await expect(grid).not.toContainText("Orbit release");
}
(async () => {
  await run(compare, { empty: true, env: { ATLAS_PREVIEW: "1" } });
  await run(developer, { starter: "developer", env: { ATLAS_PREVIEW: "1" } });
  console.log(
    "Setup preview switching, draft isolation, mobile fit, apply, restart and Developer layout passed",
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
