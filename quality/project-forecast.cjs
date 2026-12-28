// Temporary workspace only. Use the actual project and planner stores.
const { run, save, expect, assert } = require("./harness.cjs");
const { desktopSizes } = require("./review-screens.cjs");
const { check } = require("./audit.cjs");
const forecastProfile = require("./forecast-profile.cjs");
run(async ({ p, visit, button, shot, root, companyId, get, ep, stop, start, restart }) => {
  await p.context().addInitScript({ path: require.resolve("axe-core") });
  const { before, ledger, weekdays } = await forecastProfile({ get, ep, root, companyId, start, stop });
  await p.setViewportSize({ width: 1850, height: 896 });
  await visit("/#projects/Orbit");
  const modal = p.getByRole("dialog", { name: "Delivery forecast · Orbit" });
  const control = (name) => modal.getByLabel(name, { exact: true });
  const head = modal.locator(".pf-summary");
  await button("Forecast").click();
  await expect(head).toContainText("Delivery at risk");
  await expect(head).toContainText("24h");
  await expect(head).toContainText("18h");
  await expect(head).toContainText("6h short");
  await expect(modal).not.toContainText("Private meeting");
  await p.evaluate(() => document.fonts.ready);
  const sizes = {};
  for (const [width, height] of desktopSizes) {
    await p.setViewportSize({ width, height });
    sizes[width] = await modal.evaluate((d) => ({
      width: d.clientWidth,
      height: d.clientHeight,
      content: d.scrollHeight,
      overflow: [
        d,
        ...d.querySelectorAll("button,.pf-summary,.pf-columns,section,.pf-controls,.pf-task,.pf-bars"),
      ]
        .filter((n) => n.scrollWidth > n.clientWidth + 2)
        .map((n) => n.className),
    }));
    save("sizes.json", sizes);
    if (width !== 1920) await shot(width === 2515 ? "monitor" : width === 1850 ? "tv" : "laptop");
  }
  await p.setViewportSize({ width: 1850, height: 896 });
  const initial = await check(p);
  save("audit.json", initial);
  assert.deepEqual(initial, []);
  for (const box of Object.values(sizes)) {
    assert.deepEqual(box.overflow, []);
    assert(box.width > 850);
    assert(box.content <= box.height + 2);
  }
  await button("Next week").click();
  await button("Previous").click();
  await control("Project target").fill(weekdays[6]);
  await modal.getByRole("combobox", { name: "Open time per day" }).selectOption("240");
  await expect(modal.locator(".pf-compare")).toContainText("18h → 28h");
  await expect(head).toContainText("Check milestone dates");
  await shot("scenario");
  await button("Try dates").click();
  await control("Try deadline · Storage and recovery").fill(weekdays[1]);
  await control("Try deadline · Desktop builds").fill(weekdays[3]);
  await control("Try deadline · Release review").fill(weekdays[5]);
  await expect(head).toContainText("Sign-off required");
  await expect(modal).not.toContainText("After deadline");
  await shot("dates");
  await button("Hide dates").click();
  await modal.getByRole("combobox", { name: "Working days" }).selectOption("all");
  await control("Start from").fill(weekdays[1]);
  await modal.getByRole("checkbox", { name: /Use recent pace/ }).check();
  await expect(head).toContainText("30h 15m");
  await modal.locator("summary").first().click();
  await control("Minutes left · Verify offline recovery").fill("60");
  await expect(head).toContainText("26h");
  await shot("estimates");
  const audit = await check(p);
  save("expanded-axe.json", audit);
  await button("Reset").click();
  await expect(head).toContainText("24h");
  await expect(control("Minutes left · Verify offline recovery")).toHaveValue("");
  await control("Project target").fill(weekdays[6]);
  await p.keyboard.press("Escape");
  await expect(button("Forecast")).toBeFocused();
  await restart();
  await p.goto("about:blank");
  await visit("/#projects/Orbit");
  await button("Forecast").click();
  await expect(control("Project target")).toHaveValue(weekdays[2]);
  await expect(modal.locator(".pf-compare")).toHaveCount(0);
  assert.deepEqual(await get(ep("todos")), before);
  assert.deepEqual(await get(ep("planner")), ledger);
  await p.evaluate(
    (id) => localStorage.setItem("atlas.studio.v1:" + id, JSON.stringify({ theme: "ion" })),
    companyId,
  );
  await p.reload();
  await button("Forecast").click();
  await expect(head).toContainText("24h");
  await shot("ion");
  const ion = await check(p);
  save("ion-axe.json", ion);
  await p.keyboard.press("Escape");
  const calendarPath = "**" + ep("calendars") + "*";
  await p.route(calendarPath, (route) => route.fulfill({ status: 503, json: { error: "Offline" } }));
  await p.reload();
  await button("Forecast").click();
  await expect(modal.getByRole("alert")).toBeVisible();
  await expect(head).toHaveCount(0);
  await p.unroute(calendarPath);
  await button("Retry forecast").click();
  await expect(head).toContainText("18h");
  await p.setViewportSize({ width: 344, height: 720 });
  assert(await modal.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
  assert.deepEqual(audit, []);
  assert.deepEqual(ion, []);
  console.log("Forecast, milestones, schedule, scenarios, reset, restart and unchanged stores passed.");
});
