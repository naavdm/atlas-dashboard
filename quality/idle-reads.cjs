// Compare the initial read, idle checks, remote edits and a same-origin restart.
// The feed contains generated events entirely inside this disposable profile.
const { run, assert, expect, save } = require("./harness.cjs");
const { randomUUID } = require("node:crypto");
run(async ({ p, visit, button, ready, post, get, ep, restart }) => {
  const today = await p.evaluate(() => new Date().toLocaleDateString("en-CA").replaceAll("-", ""));
  const events = Array.from({ length: 750 }, (_, i) =>
    [
      "BEGIN:VEVENT",
      "UID:generated-" + i,
      "SUMMARY:Sample meeting " + String(i).padStart(3, "0"),
      "DTSTART;VALUE=DATE:" + today,
      "END:VEVENT",
    ].join("\r\n"),
  );
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", ...events, "END:VCALENDAR"].join("\r\n");
  const [agenda] = await post(ep("calendars"), {
    action: "add",
    name: "Local schedule",
    provider: "file",
    color: "mint",
    source: ics,
  });
  assert.equal(agenda.events.length, events.length);
  const names = ["calendars", "deadlines", "home-layouts"];
  const list = [];
  p.on("response", (response) => {
    const name = names.find((n) => new URL(response.url()).pathname === ep(n));
    if (name && response.request().method() === "GET")
      list.push({
        name,
        bytes: +response.headers()["content-length"],
        watched: !!response.request().headers()["x-atlas-watch"],
      });
  });
  const wait = async () => {
    await expect.poll(() => names.every((n) => list.some((i) => i.name === n))).toBeTruthy();
    await p.waitForTimeout(300);
    const entries = list.splice(0);
    return Object.fromEntries(names.map((name) => [name, entries.filter((i) => i.name === name)]));
  };
  await p.clock.install();
  await visit();
  await expect(p.locator("[data-widget=calendar]")).toContainText("Sample meeting");
  const initial = await wait();
  const advance = async () => {
    await p.clock.fastForward(61000);
    return await wait();
  };
  const idle = await advance();
  await post(ep("deadlines"), {
    requestId: randomUUID(),
    expectedRevision: 0,
    action: "create",
    id: randomUUID(),
    title: "Local release",
    dueDate: "2030-10-12",
  });
  await post(ep("calendars"), {
    action: "edit",
    id: agenda.id,
    name: agenda.name,
    color: agenda.color,
    visible: false,
    expectedRevision: agenda.revision,
  });
  const layout = await get(ep("home-layouts"));
  layout.preferences.layout.hidden.push("clock");
  await post(ep("home-layouts"), { expectedRevision: layout.revision, preferences: layout.preferences });
  const changed = await advance();
  await expect(p.locator("[data-widget=calendar]")).not.toContainText("Sample meeting");
  await expect(p.locator("[data-widget=clock]")).toHaveCount(0);
  await button("Manage deadlines").click();
  await expect(p.getByRole("dialog", { name: "Deadlines" })).toContainText("Local release");
  await button("Close deadlines").click();
  await restart();
  const reboot = await advance();
  await ready();
  const resumed = await advance();
  save("summary.json", { initial, idle, changed, reboot, resumed });
  console.log(JSON.stringify({ initial, idle, changed, reboot, resumed }));
  for (const name of names) {
    assert(initial[name][0].watched);
    for (const run of [idle, resumed]) assert(run[name].every((r) => r.bytes > 0 && r.bytes <= 110));
    for (const run of [changed, reboot]) assert(run[name][0].bytes > 110);
  }
  assert(initial.calendars[0].bytes > 65000);
  assert.equal((await get(ep("home-layouts"))).revision, layout.revision + 1);
}).catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
