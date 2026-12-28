// Isolated synthetic account. All usage entries, focus sessions and titles are test values.
const { run, assert, expect } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { randomUUID: id } = require("node:crypto");
run(
  async ({ p, visit, button, label, post, ep, get, ready, restart, shot, url }) => {
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(Date.now());
    const day = (n) => new Date(Date.parse(date) - n * 86400000).toISOString().slice(0, 10);
    const at = (n) => day(n) + "T11:00:00.000Z";
    const events = [];
    p.on("request", (r) => {
      if (/^https?:/.test(r.url()) && !r.url().startsWith(url + "/")) events.push("internet");
    });
    await p.addInitScript({ path: require.resolve("axe-core") });
    const entries = Array.from({ length: 28 }, (_, i) => ({
      id: id(),
      at: at(i + 1),
      provider: i % 3 === 0 ? "Northstar" : "Meridian",
      model: i % 2 ? "Helix" : "Atlas X",
      session: "testing-" + i,
      agent: i % 3 ? "QA" : "Build",
      project: i % 4 ? "Orbit" : "Studio",
      input: i >= 7 ? 4000 : 10000,
      output: 2000,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 240,
      kind: "billed",
      cost: i % 3 ? 3 : 1.75,
    }));
    await post(ep("planner"), {
      requestId: id(),
      expectedRevision: 0,
      change: { action: "usageImport", id: id(), entries },
    });
    for (let i = 1; i <= 12; i++)
      await post(ep("planner"), {
        requestId: id(),
        expectedRevision: i,
        change: {
          action: "time",
          data: {
            id: id(),
            title: "Build preview",
            project: i % 4 ? "Orbit" : "Studio",
            at: at(i),
            kind: "focus",
            minutes: i === 2 ? 70 : i <= 7 ? 40 : 20,
          },
        },
      });
    const markup = await get(ep("planner"));
    const audit = async () => {
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.deepEqual(
        (await check(p)).filter((e) => ["critical", "serious"].includes(e.impact)),
        [],
      );
    };
    await visit("/#insights");
    const project = button("How Atlas calculated Project share");
    const hero = p.getByText(/Orbit accounted for 71% of the tokens/);
    await expect(hero).toBeVisible();
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [768, 1080],
      [1366, 768],
      [1920, 1080],
      [2515, 1283],
      [1440, 940],
    ]) {
      await p.setViewportSize({ width, height });
      await p.waitForTimeout(100);
      const bad = await p
        .locator(".ix-card,.ix-timebar,.ix-switch,.st-metrics")
        .evaluateAll((els) => els.some((el) => el.clientWidth + 1 < el.scrollWidth));
      assert(!bad, "Unexpected overflow at " + width);
      if ([320, 390, 1440, 2515].includes(width)) {
        await audit();
        await shot("insights-" + width);
      }
    }
    await project.focus();
    await p.keyboard.press("Enter");
    const evidence = p.getByRole("dialog", { name: "Project share" });
    await expect(evidence).toContainText("60,000");
    await expect(button("See project time")).toBeVisible();
    await expect(evidence).toContainText("4h 30m");
    await expect(evidence).toContainText("Unassigned usage");
    await audit();
    await shot("calculation");
    await button("Open project usage").click();
    await expect(label("From")).toHaveValue(day(7));
    await expect(label("Through")).toHaveValue(day(1));
    await expect(button("Project · Orbit ×")).toBeVisible();
    await visit("/#insights");
    await project.click();
    await button("Dismiss insight").click();
    await expect(project).toHaveCount(0);
    await expect(button("Dismissed · 1")).toBeVisible();
    await button("Previous insight period").click();
    await expect(project).toBeVisible();
    await expect(button("Dismissed · 1")).toHaveCount(0);
    await button("Insight history").click();
    await label("Period ending").fill(day(3));
    await button("View period").click();
    await expect(button("Back to latest")).toBeVisible();
    await button("Back to latest").click();
    await expect(button("Dismissed · 1")).toBeVisible();
    await restart();
    await visit("/#insights");
    await button("Dismissed · 1").click();
    await expect(p.getByRole("dialog")).toContainText("Orbit");
    await button("Restore Project share").click();
    await expect(project).toBeVisible();
    await button("Topics").click();
    await p.getByRole("dialog").getByLabel("AI usage", { exact: true }).uncheck();
    await button("Done").click();
    await expect(project).toHaveCount(0);
    await visit("/");
    const home = p.locator(".ac-insight .ac-fact");
    await expect(home).toBeVisible();
    await home.click();
    await expect(p.getByText("How Atlas calculated this")).toBeVisible();
    await button("Dismiss insight").click();
    await button("Undo dismissal").click();
    await expect(button("Undo dismissal")).toHaveCount(0);
    await p.setViewportSize({ width: 390, height: 844 });
    await home.click();
    await audit();
    await shot("calculation-phone");
    await p.keyboard.press("Escape");
    await visit("/#insights");
    await button("Topics").click();
    await button("Select all work topics").click();
    await button("Done").click();
    await button("28 days").click();
    await project.click();
    await expect(evidence).toContainText("74%");
    await p.keyboard.press("Escape");
    await button("90 days").click();
    await button("Insight history").click();
    await audit();
    await shot("earlier-period");
    assert.deepEqual(await get(ep("planner")), markup);
    assert.deepEqual(events, []);
    console.log(
      "Evidence, project-specific date drill-down, dismissed items and restoration, topics, calendar selection, Home, restart, seven viewports and no service requests verified.",
    );
  },
  { starter: "developer" },
);
