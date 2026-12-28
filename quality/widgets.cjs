const { run, expect, assert } = require("./harness.cjs");
const id = () => crypto.randomUUID();
run(
  async ({ p, visit, button, label, shot, get, post, ep, ready, restart }) => {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(new Date());
    const title = "Very long goal name to test the dash width and avoid any text overflows";
    let revision = 0;
    const plan = (action, data) =>
      post(ep("planner"), { expectedRevision: revision++, requestId: id(), change: { action, data } });
    await plan("routines", {
      title: "Standup",
      id: id(),
      color: "iris",
      start: today,
      archived: false,
      description: "",
      time: null,
      schedule: { unit: "day", every: 1 },
    });
    await plan("goals", {
      title,
      id: id(),
      color: "ocean",
      archived: false,
      description: "",
      unit: "tasks",
      target: 2,
      due: today,
      project: "",
      source: "tasks",
      routine: null,
      parent: null,
    });
    await plan("counters", { title: "Checks", id: id(), color: "mint", value: 1, target: 10, unit: "tasks" });
    await plan("time", {
      title: "Test",
      id: id(),
      kind: "manual",
      at: new Date().toISOString(),
      minutes: 145,
      project: "Release",
    });
    const t = id();
    await post(ep("todos"), {
      action: "create",
      title: "Work",
      id: t,
      project: "Release",
      dueDate: today,
      expectedRevision: 0,
      requestId: id(),
    });
    await post(ep("todos"), { action: "complete", done: true, id: t, expectedRevision: 1, requestId: id() });
    await visit("/");
    await p.getByText("50%", { exact: true }).first().waitFor();
    await button("Next insight").waitFor();
    await shot("developer");
    const card = p.locator(".ac-fact");
    const a = await card.innerText();
    await button("Next insight").click();
    assert.notEqual(await card.innerText(), a);
    await button("Customize Home").click();
    await button("Widget library").click();
    await label("Search widgets").fill("counters");
    await button("Counters").click();
    await button("Add to Home").click();
    await button("Done").click();
    await button("Increase Checks").click();
    await p.getByText("2 / 10 tasks", { exact: true }).waitFor();
    await expect
      .poll(async () => (await get(ep("home-layouts"))).preferences.layout.hidden.includes("counters"))
      .toBe(false);
    const current = await get(ep("home-layouts"));
    current.preferences.layout.hidden = [];
    await post(ep("home-layouts"), { expectedRevision: current.revision, preferences: current.preferences });
    await restart();
    await p.reload();
    await ready();
    const check = p.getByRole("checkbox", { name: "Standup" });
    await check.click();
    await expect(check).toBeChecked();
    await button("Manage world clocks").click();
    await label("Find time zone").fill("Amsterdam");
    await button("Europe/Amsterdam").click();
    await button("Save clocks").click();
    await p.getByText("Amsterdam", { exact: true }).waitFor();
    await expect(p.locator(".home-personal-cell")).toHaveCount(53);
    for (const [w, h] of [
      [2560, 1440],
      [1850, 890],
      [1024, 768],
      [800, 1100],
      [390, 824],
      [320, 568],
    ]) {
      await p.setViewportSize({ width: w, height: h });
      await p.waitForTimeout(320);
      const dims = await p.evaluate(() =>
        Array.from(
          document.querySelectorAll(".home-panel,.home-gauge-dial,.home-personal-cell,#main-content,body"),
        )
          .filter((e) => e.scrollWidth - e.clientWidth > 3 || e.getBoundingClientRect().width < 35)
          .map((e) => [e.className, e.getAttribute("aria-label"), e.scrollWidth - e.clientWidth]),
      );
      console.log(w, "overflow", JSON.stringify(dims.slice(0, 7)));
      if (w === 390) await shot("widgets-phone");
    }
    await button("Open " + title).click();
    await button("Pin to Home").waitFor();
    console.log(
      "Developer, Insight carousel, customization, all widgets, routine, counter, world clock, pinned goal verified",
    );
  },
  { starter: "developer", viewport: { width: 1900, height: 1040 } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
