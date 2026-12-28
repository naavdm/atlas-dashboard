const { run, expect, assert } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
const { readFile } = require("node:fs/promises");
run(async ({ p, visit, button, label, post, ep, get, ready, restart, shot }) => {
  const today = await p.evaluate(() => new Date().toLocaleDateString("en-CA"));
  await post(ep("todos"), {
    action: "create",
    title: "Test due date",
    project: "Inbox",
    dueDate: today,
    id: id(),
    requestId: id(),
    expectedRevision: 0,
  });
  await post(ep("planner"), {
    expectedRevision: 0,
    requestId: id(),
    change: {
      action: "events",
      data: {
        title: "Local appointment",
        day: today,
        from: "14:00",
        until: "14:35",
        repeat: null,
        ends: null,
        color: "mint",
        location: "Hidden",
        project: "",
        id: id(),
      },
    },
  });
  await visit("/#calendar");
  await button("Export calendar").click();
  const modal = p.getByRole("dialog", { name: "Export local schedule" });
  await expect(modal).toContainText("2 items");
  const output = p.waitForEvent("download");
  await button("Download .ics").click();
  const download = await output;
  const content = await readFile(await download.path(), "utf8");
  assert(content.includes("Local appointment") && !content.includes("Hidden"));
  const result = await post(ep("calendars"), {
    action: "add",
    name: "Test round trip",
    provider: "file",
    source: content,
    color: "violet",
  });
  assert.equal(result[0].events.length, 2);
  assert.match(content, /DTSTART:\d{8}T\d{6}Z/);
  const local = await p.evaluate(
    (at) => new Date(at).getHours(),
    result[0].events.find((e) => e.title === "Local appointment").start,
  );
  assert.equal(local, 14);
  await restart();
  await p.reload();
  await ready();
  await expect(p.locator(".cal-agenda")).toContainText("Test round trip");
  console.log("Local event and task exported, real calendar handler re-imported both and restart passed");
  if (require("./harness.cjs").live) {
    const source =
      "https://calendar.google.com/calendar/ical/en.dutch%23holiday%40group.v.calendar.google.com/public/basic.ics";
    const list = await post(ep("calendars"), {
      action: "add",
      name: "Public Dutch holidays",
      provider: "google",
      source,
      color: "cyan",
    });
    const linked = list.find((i) => i.provider === "google");
    assert(!linked.failed && linked.events.length > 0);
    console.log("Live public calendar", linked.events.length, "events returned");
  }
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
