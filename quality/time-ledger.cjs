const { run, expect, assert } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, visit, button, label, shot, get, ep, ready, restart, post, companyId }) => {
  const task = id();
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(
    Date.now() - 86400000,
  );
  await post(ep("projects"), {
    action: "saveProject",
    expectedRevision: 0,
    requestId: id(),
    previous: null,
    project: {
      name: "Orbit",
      color: "mint",
      cover: null,
      target: null,
      release: "",
      repository: "",
      links: [],
      milestones: [],
      hourlyRate: 90,
    },
  });
  await post(ep("todos"), {
    action: "create",
    id: task,
    expectedRevision: 1,
    requestId: id(),
    title: "Review schema",
    dueDate: null,
    project: "Orbit",
  });
  await visit("/#time/task%3A" + task);
  const modal = p.getByRole("dialog");
  await button("Log time").click();
  await expect(modal.getByLabel("Activity")).toHaveValue("Review schema");
  await expect(modal.getByRole("combobox", { name: "Linked task" })).toHaveValue(task);
  await modal.getByLabel("Category").fill("Development");
  await label("Day").fill(day);
  await label("Start time").fill("10:00");
  await label("Minutes").fill("60");
  await button("Save entry").click();
  await modal.waitFor({ state: "detached" });
  await button("Clear linked filter").click();
  await button("Import CSV").click();
  // A repeated local time cannot identify an instant. Reject the file before
  // saving even the preceding valid row, then allow selection of another file.
  const revision = (await get(ep("planner"))).revision;
  await label("Time CSV").setInputFiles({
    name: "repeated.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Title,Start,Minutes\nSafe,2025-10-26T01:15,10\nRepeated,2025-10-26T02:15,10"),
  });
  await button("Review entries").click();
  await expect(modal).toContainText("CSV row 3. This local start time occurs twice.");
  await expect(modal).toContainText("UTC offset");
  await expect(button("Import selected time")).toHaveCount(0);
  assert.equal((await get(ep("planner"))).revision, revision);
  await shot("time-import-clock");
  const file = {
    name: "work.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Description,Project,Start date,Start time,Duration,Ticket\nReview milestones,Orbit," +
        day +
        ",10:30,01:00,Planning\nDesign outline,Orbit," +
        day +
        ",11:45,00:15,Planning\nDesign outline,Orbit," +
        day +
        ",11:45,00:15,Planning",
    ),
  };
  async function inspect() {
    await label("Time CSV").setInputFiles(file);
    await label("Map Category").selectOption("5");
    await button("Review entries").click();
  }
  await inspect();
  await expect(modal).toContainText("1 duplicate skipped");
  await expect(modal).toContainText("Net change · 45 min");
  await shot("time-import");
  await button("Import selected time").click();
  await modal.waitFor({ state: "detached" });
  await expect(p.getByText(/30 min excluded/)).toBeVisible();
  await label("Time summary period").selectOption("all");
  await label("Group time by").selectOption("category");
  await expect(p.getByText("Development", { exact: true })).toBeVisible();
  await expect(p.getByText("Planning", { exact: true })).toBeVisible();
  await expect(p.getByText(/157.50/)).toBeVisible();
  await shot("time");
  await label("Group time by").selectOption("kind");
  await expect(p.getByText("CSV", { exact: true })).toBeVisible();
  await expect(p.getByText("Manual", { exact: true })).toBeVisible();
  await p.getByText("Connect a time tracker", { exact: true }).click();
  await expect(button("Connect Toggl")).toBeVisible();
  await expect(button("Connect WakaTime")).toBeVisible();
  await button("Import CSV").click();
  await inspect();
  await expect(modal).toContainText("3 duplicates skipped");
  await expect(button("Import selected time")).toBeDisabled();
  await p.keyboard.press("Escape");
  await p.getByRole("button", { name: /Review milestones/ }).click();
  await label("Start time").fill("10:45");
  await button("Save entry").click();
  await modal.waitFor({ state: "detached" });
  await expect(p.getByText(/15 min excluded/)).toBeVisible();
  await restart();
  await p.reload();
  await ready();
  let state = await get(ep("planner"));
  assert.equal(state.time.length, 3);
  assert.equal(state.time.find((r) => !r.data.imported).data.taskId, task);
  await button("Start stopwatch").click();
  await modal.getByLabel("Activity").fill("Code review");
  await modal.getByLabel("Project", { exact: true }).fill("Orbit");
  await modal.getByRole("button", { name: "Start", exact: true }).click();
  await button("Pause tracking").click();
  await button("Resume tracking").click();
  await button("Finish").click();
  await button("Log tracked time").click();
  await button("Start stopwatch").waitFor();
  state = await get(ep("planner"));
  assert.equal(state.time[0].data.kind, "timer");
  assert.equal(state.time[0].data.blocks.length, 2);
  const auto = p.getByRole("checkbox", { name: "Save completed focus sessions" });
  await auto.uncheck();
  await button("Start").click();
  await p.evaluate((id) => {
    const key = "atlas.focus:atlas.home.layout.v1:" + id;
    const session = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify({ ...session, until: Date.now() - 1 }));
    window.dispatchEvent(new Event("atlas:focus"));
    if (localStorage.getItem("atlas.last-focus:" + id) !== session.id)
      throw Error("Focus opt out not retained");
  }, companyId);
  await auto.check();
  assert.equal((await get(ep("planner"))).time.length, 4);
  for (const width of [320, 768, 1280, 2560]) {
    await p.setViewportSize({ width, height: width > 1600 ? 1200 : 850 });
    await p.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    assert(
      await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      "overflow on " + width,
    );
    if (width === 320) await shot("time-mobile");
  }
  console.log(
    "Task timer, CSV preview, overlap accounting, estimates, restart, clock correction, focus opt out passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
