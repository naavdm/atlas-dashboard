const { run, expect, assert } = require("./harness.cjs");
run(async ({ p, visit, button, label, shot, get, ep, ready, restart, companyId }) => {
  const nav = (name) => p.getByRole("link", { name, exact: true }).click();
  const combo = (name) => p.getByRole("combobox", { name, exact: true });
  const field = (name) => p.getByRole("textbox", { name, exact: true });
  await visit("/#routines");
  await button("New routine").click();
  await label("Routine name").fill("Morning run");
  const today = await p.evaluate(() => new Date().toLocaleDateString("en-CA"));
  await label("Start date").fill("2026-11-17");
  await button("Save routine").click();
  await button("Check Morning run").click();
  await expect(button("Check Morning run")).toHaveAttribute("aria-pressed", "true");
  await shot("routines");
  await nav("Goals");
  await button("New goal").click();
  await label("Goal title").fill("Run consistently");
  await combo("How to measure").selectOption("habit");
  await combo("Routine").selectOption({ label: "Morning run" });
  await label("Target").fill("10");
  await button("Save goal").click();
  await p.getByText("10%", { exact: true }).first().waitFor();
  await button("All goals").click();
  await button("New goal").click();
  await label("Goal title").fill("Read 30 books");
  await label("Target").fill("30");
  await label("Unit").fill("books");
  await button("Save goal").click();
  for (const [date, value] of [
    ["2026-11-01", 6],
    ["2026-11-15", 12],
    [today, 17],
  ]) {
    await label("Measurement date").fill(date);
    await label("Recorded total (books)").fill("" + value);
    await button("Record progress").click();
    await expect(label("Recorded total (books)")).toHaveValue("");
  }
  await shot("goals");
  await nav("Notes");
  await button("New note").click();
  await label("Title").fill("Weekly review");
  await field("Note text").fill("Remember to retest the release");
  await button("Save note").click();
  await p.getByText("Weekly review", { exact: true }).click();
  await expect(field("Note text")).toHaveValue("Remember to retest the release");
  await button("Close dialog").click();
  await button("Bookmarks").click();
  await button("New bookmark").click();
  await label("Title").fill("Docs");
  await label("Website").fill("https://example.org");
  await button("Save bookmark").click();
  await p.getByRole("link", { name: /example.org/ }).waitFor();
  await button("Counters").click();
  await button("New counter").click();
  await label("Title").fill("Workouts");
  await button("Save counter").click();
  await button("Increase Workouts").click();
  await expect(p.locator(".st-page strong").first()).toHaveText("1");
  await nav("Time");
  await button("Log time").click();
  await field("Activity").fill("Project review");
  await label("Minutes").fill("65");
  await button("Save entry").click();
  await p.getByText("65 min", { exact: true }).last().waitFor();
  await button("Start").click();
  await p.evaluate((id) => {
    const k = "atlas.focus:atlas.home.layout.v1:" + id;
    const session = JSON.parse(localStorage.getItem(k));
    if (!session?.until || !session.id) throw Error("Missing focus session");
    localStorage.setItem(k, JSON.stringify({ ...session, until: Date.now() - 1 }));
    window.dispatchEvent(new Event("atlas:focus"));
  }, companyId);
  await p.getByText("Focus session", { exact: true }).waitFor();
  await restart();
  await p.reload();
  await ready();
  const data = await get(ep("planner"));
  assert.equal(data.time.length, 2);
  assert.equal(data.notes.length, 1);
  assert.equal(data.goals.length, 2);
  assert.equal(data.progress.length, 3);
  assert.equal(data.checks.length, 1);
  await shot("time");
  console.log(
    "Routines, computed and manual goals, measurements, notes, bookmarks, counters, manual time and simulated timer expiry passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
