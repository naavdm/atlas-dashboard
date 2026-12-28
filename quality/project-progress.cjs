const { run, expect, assert, save } = require("./harness.cjs");
const { randomUUID: uuid } = require("node:crypto");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
run(
  async ({ p, visit, button, label, shot, get, ep, ready, restart, post, root, companyId, stop, start }) => {
    const project = {
      name: "Portal",
      color: "mint",
      cover: null,
      target: null,
      release: "",
      repository: "",
      links: [],
      milestones: [
        { title: "Build", weight: 2, done: true },
        { title: "Deliver", weight: 1, done: false },
      ],
    };
    let n = 0;
    async function update(tracking) {
      const data = await post(ep("projects"), {
        action: "saveProject",
        requestId: uuid(),
        expectedRevision: n,
        previous: n++ ? "Portal" : null,
        project: { ...project, tracking },
      });
      save("history.json", data.history);
    }
    await update({ method: "manual", manual: 100 });
    await update({ method: "weighted" });
    await update({ method: "hybrid", hybrid: ["weighted", "manual"], manual: 2 });
    await visit("/#projects/Portal");
    await button("Edit project").waitFor();

    const slider = p.getByRole("slider", { name: "Progress by recorded change" });
    const calc = p.getByRole("dialog", { name: "Progress calculation" });
    const dlg = p.getByRole("dialog");
    const fold = p.locator("summary").filter({ hasText: "How progress is calculated" });
    const method = p.getByRole("combobox", { name: "Progress method" });
    const rise = p.locator(".project-reports > summary");
    async function show(f) {
      if (!(await f.evaluate((el) => el.parentElement.open))) await f.click();
    }
    const fits = () =>
      p.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth + 1 &&
          [...document.querySelectorAll("dialog[open],.st-fold[open]")].every(
            (e) => e.scrollWidth <= e.clientWidth + 1,
          ),
      );
    await p.evaluate(() => document.fonts.ready);
    await expect(slider.locator("rect")).toHaveCount(3);
    await expect(slider).toHaveAttribute("aria-valuetext", /34%.*Weighted milestones → Hybrid/);
    await slider.press("Home");
    await expect(slider).toHaveAttribute("aria-valuetext", /100%.*Manual estimate/);
    await slider.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuetext", /67%.*Manual → Weighted milestones/);
    await slider.press("Enter");
    await expect(calc).toContainText("66.67% → 67%");
    await calc.locator("summary").click();
    await expect(calc).toContainText("Previous reading · 100%");
    await shot("previous");
    await p.keyboard.press("Escape");
    await expect(slider).toBeFocused();
    await slider.press("End");
    await show(fold);
    await expect(fold.locator("..")).toContainText("Average · 34.33% → 34%");
    await slider.scrollIntoViewIfNeeded();
    await shot("hybrid");
    await p.setViewportSize({ width: 390, height: 844 });
    await fold.scrollIntoViewIfNeeded();
    assert(await fits());
    await shot("phone");
    await p.getByRole("button", { name: /^Progress · 67%.*View calculation/ }).tap();
    await expect(calc).toContainText("2 of 3 points completed");
    assert(await fits());
    await shot("activity");
    await p.keyboard.press("Escape");
    await button("Edit project").click();
    await method.selectOption("manual");
    await label("Completion percentage").fill("40");
    await expect(dlg).toContainText("Preview · 40%");
    await button("Save project").click();
    await expect(dlg).toHaveCount(0);
    await show(fold);
    await expect(fold.locator("..")).toContainText("Automatic would show 50%");
    await show(rise);
    await expect(p.locator(".project-reports")).toContainText("Approved reports are excluded");
    await button("Edit project").click();
    await method.selectOption("agent");
    await expect(dlg).toContainText("Preview · Unavailable");
    await button("Save project").click();
    await expect(dlg).toHaveCount(0);
    await expect(slider).toHaveCount(0);
    for (const percent of [80, 87]) {
      await show(rise);
      await button("Import report").click();
      await label("Report JSON").fill(
        JSON.stringify({
          project: "Portal",
          agent: "Fixture " + percent,
          observedAt: new Date(Date.now() - (percent === 80 ? 2 : 1) * 86400000).toISOString(),
          summary: "Checks",
          percent,
          evidence: ["Checks " + percent],
        }),
      );
      await button("Add for review").click();
      await label("Approved %").fill("45");
      await button("Approve").click();
      await expect(label("Approved %")).toHaveCount(0);
      if (percent === 80) await expect(slider).toHaveCount(0);
    }
    await expect(slider.locator("polyline")).toHaveCount(1);
    await expect(slider).toHaveAttribute("aria-valuemax", "2");
    await expect(slider).toHaveAttribute("aria-valuetext", /New approved report · 45%/);
    await button("Edit project").click();
    await label("Project name").fill("Portal 2");
    await method.selectOption("hybrid");
    await expect(dlg).toContainText("Preview · 53%");
    await method.selectOption("agent");
    await expect(dlg).toContainText("Preview · 45%");
    await button("Save project").click();
    await expect(dlg).toHaveCount(0);
    await expect(p.getByRole("heading", { name: "Portal 2", exact: true }).first()).toBeVisible();
    await restart();
    await p.reload();
    await ready();
    const rows = (await get(ep("todos"))).history;
    save("readings.json", rows);
    assert.deepEqual(
      rows.map((h) => h.percent),
      [45, 45, null, 40, 34, 67, 100],
    );
    assert(rows.every((h) => h.name === "Portal 2"));
    await p.setViewportSize({ width: 320, height: 780 });
    await expect(slider).toHaveAttribute("aria-valuetext", /New approved report · 45%/);
    await p.getByRole("button", { name: /^Progress · 45%.*New approved report/ }).tap();
    await expect(calc).toContainText("87% proposed · 45% approved");
    await calc.locator("summary").filter({ hasText: "Previous reading" }).tap();
    await expect(calc).toContainText("80% proposed · 45% approved");
    const latest = calc.locator("summary").filter({ hasText: "Report evidence · Fixture 87" });
    await latest.tap();
    await expect(calc.getByText("Checks 87", { exact: true })).toBeVisible();
    await expect(calc.getByText("Checks 80", { exact: true })).not.toBeVisible();
    assert(await fits());
    await shot("reports");
    await latest.tap();
    await calc.locator("summary").filter({ hasText: "Report evidence · Fixture 80" }).tap();
    await expect(calc.getByText("Checks 80", { exact: true })).toBeVisible();
    assert(!JSON.stringify(rows).includes("Checks"));

    // Older history rows, two UTC instants on one date but distinct
    // workspace days. Only touch the harness's stopped disposable profile.
    await p.goto("about:blank");
    await stop();
    const path = join(root, companyId, "todos.json");
    const fixture = JSON.parse(readFileSync(path, "utf8"));
    const name = "Meridian";
    fixture.projects.push({ ...project, name, id: uuid(), tracking: { method: "manual", manual: 52 } });
    fixture.history.push(
      { name, at: "2025-03-19T23:01:00Z", percent: 52, basis: "Manual estimate" },
      { name, at: "2025-03-19T22:59:00Z", percent: 47, basis: "Manual estimate" },
    );
    writeFileSync(path, JSON.stringify(fixture));
    await start();
    await visit("/#projects/Meridian");
    const chart = p.getByRole("figure", { name: "Progress by recorded change" });
    await expect(chart.locator(".st-axis small")).toHaveText(["19 Mar", "20 Mar"]);
    await expect(chart.locator("figcaption small")).toContainText("20 Mar 2025 · 00:01");
    await expect(slider).toHaveAttribute("aria-valuetext", /^20 Mar 2025 · 00:01 52%/);
    await slider.press("Home");
    await expect(slider).toHaveAttribute("aria-valuetext", /^19 Mar 2025 · 23:59 47%/);
    await slider.press("Enter");
    await expect(dlg).toContainText("This earlier reading only retains");
    await shot("legacy");
    console.log(
      "Recorded changes, draft, scope changes, pre-rounding, missing evidence, proposals, review, rename, restart and midnight rollover passed.",
    );
  },
  { starter: "developer", touch: true, timezoneId: "Europe/Amsterdam" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
