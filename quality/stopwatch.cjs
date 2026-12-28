const { run, expect, assert } = require("./harness.cjs");
run(async ({ p, b, visit, button, label, shot, get, post, ep, ready, restart, url }) => {
  await visit("/#time");
  await button("Start stopwatch").click();
  const dialog = p.getByRole("dialog");
  await dialog.getByLabel("Activity").fill("Review parser");
  await dialog.getByLabel("Project", { exact: true }).fill("Orbit");
  await dialog.getByRole("button", { name: "Start", exact: true }).click();
  await button("Pause tracking").waitFor();
  const q = await p.context().newPage();
  await q.goto(url + "/#time");
  await q.getByRole("button", { name: "Pause tracking" }).click();
  await button("Resume tracking").waitFor();
  await q.close();
  await restart();
  await p.reload();
  await ready();
  await button("Resume tracking").click();
  await button("Finish").click();
  await label("Minutes to log").fill("16");
  await button("Log tracked time").click();
  await button("Start stopwatch").waitFor();
  const plan = await get(ep("planner"));
  assert.equal(plan.time.length, 1);
  assert.equal(plan.time[0].data.kind, "timer");
  assert.equal(plan.time[0].data.project, "Orbit");
  assert.equal(plan.time[0].data.minutes, 16);
  await visit("/#routines");
  await button("New routine").click();
  await dialog
    .getByRole("combobox", { name: "Start with a template" })
    .selectOption({ label: "Plan the day" });
  await button("Save routine").click();
  await dialog.waitFor({ state: "hidden" });
  const now = await get(ep("planner"));
  assert.equal(now.routines[0].data.schedule.weekdays.length, 5);
  console.log(
    "Active timer, pause across tabs, restart, resume, time correction, linked project and weekday template passed",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
