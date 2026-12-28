const { run, expect, assert } = require("./harness.cjs");
run(async ({ p, visit, button, label, shot, get, post, ep, ready, restart }) => {
  const days = await p.evaluate(() =>
    Array.from({ length: 7 }, (_, i) =>
      new Date(Date.now() - (6 - i) * 86400000).toLocaleDateString("en-CA"),
    ),
  );
  const today = days.at(-1),
    yesterday = days.at(-2);
  await visit("/#personal");
  await button("Import CSV").click();
  const csv =
    "date,sleepMinutes,steps\n" +
    days.map((day, i) => day + "," + (395 + i * 7) + "," + (5300 + 750 * i)).join("\n");
  await label("Daily CSV").setInputFiles({
    name: "metrics.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await button("Merge into manual log").click();
  await p.getByText(/across 7 days/).waitFor();
  await button("Log reading").click();
  await p.getByRole("dialog").getByRole("combobox", { name: "Metric" }).selectOption("stress");
  await label("Value · / 100").fill("21");
  await button("Save reading").click();
  await button("Show manual readings on Twin").click();
  await p.getByText("Manual readings", { exact: true }).waitFor();
  await visit("/");
  await expect(p.locator(".tw")).toContainText("7h 17m");
  await visit("/#personal");
  const wear = async (day, sleep) => {
    await button("Manage wearables").click();
    await button("Garmin Connect").click();
    const json = JSON.stringify({
      readings: [
        { metric: "sleepMinutes", value: sleep, calendarDate: day },
        { metric: "stress", value: 25, calendarDate: day },
      ],
    });
    await p
      .locator(".ws input[type=file]")
      .setInputFiles({ name: "wear.json", mimeType: "application/json", buffer: Buffer.from(json) });
    await button("Save to Home").click();
    await p.getByRole("dialog").waitFor({ state: "hidden" });
  };
  await wear(yesterday, 460);
  await button("Keep tracker history on this device").click();
  await p.getByText(/History on · 1 date/).waitFor();
  await wear(today, 412);
  await p.getByText(/History on · 2 dates/).waitFor();
  await p.getByText(/across 2 days/).waitFor();
  await shot("health");
  const dl = p.waitForEvent("download");
  await button("Export CSV").click();
  const file = await dl;
  assert(
    require("node:fs")
      .readFileSync(await file.path(), "utf8")
      .includes("412"),
  );
  await restart();
  await p.reload();
  await ready();
  await p.getByText(/History on · 2 dates/).waitFor();
  const data = await get(ep("portable"));
  assert(!JSON.stringify(data).includes("sleepMinutes"));
  await button("Manage wearables").click();
  await button("Disconnect").click();
  await button("Remove readings").click();
  await button("Disconnect").waitFor({ state: "hidden" });
  await button("Close settings").click();
  await p.getByText(/across 7 days/).waitFor();
  await button("Clear manual log").click();
  await button("Confirm removal").click();
  await button("Clear manual log").waitFor({ state: "hidden" });

  // Same shape as the companion's single-selection Android document.
  const snapshot = { readings: [{ metric: "steps", calendarDate: today, value: 4352 }] };
  await button("Manage wearables").click();
  await button("Health Connect").click();
  await p.locator(".ws input[type=file]").setInputFiles({
    name: "atlas-health.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(snapshot)),
  });
  await expect(p.locator(".ws-summary")).toContainText("1 reading found");
  await expect(p.locator(".ws-readings button")).toHaveCount(1);
  await button("Save to Home").click();
  await p.getByRole("dialog").waitFor({ state: "hidden" });
  await visit("/");
  await expect(p.locator(".tw")).toContainText(/4[ .,]?352/);
  await expect(p.locator(".tw")).toContainText("Steps");
  await p.reload();
  await ready();
  await expect(p.locator(".tw")).toContainText(/4[ .,]?352/);
  assert(!JSON.stringify(await get(ep("portable"))).includes('"value":4352'));
  console.log(
    "Android single-reading document, selection, Home, persisted total and portable exclusion verified.",
  );

  console.log(
    "Private CSV, manual reading, Twin, opt-in Garmin fixture history, browser restart, server exclusion, source separation and deletion passed",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
