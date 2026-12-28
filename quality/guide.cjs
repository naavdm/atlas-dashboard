const { run, expect, assert, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(async ({ p, visit, button, label, shot, url, get }) => {
  const foreign = [],
    loads = [];
  await p.addInitScript({ path: require.resolve("axe-core") });
  p.on("request", (r) => {
    if (r.url().endsWith("/guides.json")) loads.push(r.url());
    if (!r.url().startsWith(url + "/") && !r.url().startsWith("data:") && !r.url().startsWith("blob:"))
      foreign.push(r.url());
  });
  const chapters = await get("/guides.json");
  assert(chapters.length >= 15);
  await visit("/#integrations");
  assert.equal(loads.length, 0);
  await p.route("**/guides.json", (r) => r.abort(), { times: 1 });
  await button("Connection guide").click();
  const dialog = p.getByRole("dialog", { name: "Atlas guide" });
  const section = dialog.locator("article");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByRole("button", { name: "Retry" }).click();
  const guide = dialog.getByRole("combobox", { name: "Guide", exact: true });
  await expect(guide).toHaveValue("integrations");
  await button("Next").click();
  await expect(section).toContainText("Finding a connection");
  await button("Next").click();
  await expect(section).toContainText("Check your first reading");
  await button("Next").click();
  await expect(section.getByRole("heading")).toHaveText("Review saved connections");
  await expect(section).toContainText("Review connections");
  await button("Next").click();
  await expect(section).toContainText("Disconnect");
  await button("Back").click();
  await expect(section.getByRole("heading")).toHaveText("Review saved connections");
  await button("Back").click();
  await expect(section).toContainText("Check your first reading");
  await button("Back").click();
  await expect(section).toContainText("Finding a connection");
  await button("Back").click();
  await expect(section).toContainText("Connect your tools");
  await p.keyboard.press("Escape");
  await expect(button("Connection guide")).toBeFocused();
  await p.evaluate(() => {
    window.dispatchEvent(new CustomEvent("atlas-guide", { detail: "quota" }));
  });
  await expect(guide).toHaveValue("quota");
  await button("Close dialog").click();
  await p.setViewportSize({ width: 320, height: 568 });
  await p.keyboard.press("F1");
  await expect(guide).toHaveValue("start");
  await button("Next").click();
  await label("Guide section").selectOption({ label: "Plan your first day" });
  await button("Projects, tasks and usage").click();
  await expect(guide).toHaveValue("tracking");
  const search = label("Search guides");
  await search.fill("garmin connect helper");
  await search.press("Enter");
  await expect(guide).toHaveValue("wearables");
  await expect(section).toContainText("Garmin Connect helper");
  await shot("guide-phone");
  const a11y = await check(p);
  save("accessibility.json", a11y);
  assert.deepEqual(
    a11y.filter((v) => ["serious", "critical"].includes(v.impact)),
    [],
  );
  let count = 0;
  for (const { key, sections } of chapters) {
    await guide.selectOption(key);
    for (const s of sections) {
      await label("Guide section").selectOption(s.id);
      await expect(section.getByRole("heading")).toHaveText(s.title);
      assert(
        await section.evaluate(
          (e) =>
            e.scrollWidth <= e.clientWidth + 1 &&
            e.textContent.length > e.querySelector("h3").textContent.length,
        ),
        key + " / " + s.id,
      );
      count++;
    }
  }
  await button("Close dialog").click();
  await visit("/#settings");
  await p.setViewportSize({ width: 1440, height: 900 });
  await button("Release notes").click();
  await expect(guide).toHaveValue("changes");
  await button("Close dialog").click();
  await button("Offline guide").click();
  await expect(guide).toHaveValue("start");
  await shot("guide");
  assert.deepEqual(foreign, []);
  console.log(
    count +
      " handbook sections, 320px, cold load on demand, failed read, retry, search, F1, local links and no remote requests verified",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
