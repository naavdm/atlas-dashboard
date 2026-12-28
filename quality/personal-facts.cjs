const { run, expect, assert } = require("./harness.cjs");
const { readFileSync } = require("node:fs");
run(
  async ({ p, visit, button, label, ready, shot, restart, get, ep }) => {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(Date.now());
    const log = Array.from(
      { length: 14 },
      (_, i) =>
        new Date(Date.parse(today) - (14 - i) * 86400000).toISOString().slice(0, 10) +
        "," +
        (i < 7 ? 403 : 468) +
        "," +
        (i < 7 ? 31 : 26),
    );
    await visit("/#personal");
    await button("Import CSV").click();
    await label("Daily CSV").setInputFiles({
      name: "history.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("date,sleepMinutes,stress\n" + log.join("\n")),
    });
    await button("Merge into manual log").click();
    await p.getByText(/across 14 days/).waitFor();
    await visit("/#insights");
    const sleep = p.getByText(/Sleep averaged/);
    const stress = p.getByText(/Daily stress averaged/);
    await expect(sleep).toHaveCount(0);
    await button("Topics").click();
    const consent = label("Include personal trends on this device");
    await expect(consent).not.toBeChecked();
    await button("Select all work topics").click();
    await expect(consent).not.toBeChecked();
    await consent.check();
    await button("Done").click();
    await expect(sleep).toContainText("7h 48m");
    await expect(stress).toContainText("26 / 100");
    await shot("comparisons");
    await button("Review and export").click();
    const file = p.waitForEvent("download");
    await button("Export Markdown").click();
    const md = readFileSync(await (await file).path(), "utf8");
    assert(!md.includes("7h 48m") && !md.includes("stress"));
    await p.keyboard.press("Escape");
    await restart();
    await visit("/");
    await expect(sleep).toBeVisible();
    await button("Display mode").click();
    await expect(sleep).toHaveCount(0);
    await button("Exit display mode").click();
    await expect(sleep).toBeVisible();
    await p.keyboard.press("Shift+P");
    await expect(sleep).toHaveCount(0);
    await button("Reveal workspace").click();
    await expect(sleep).toBeVisible();
    await sleep.click();
    await expect(p.getByRole("dialog")).toContainText("7 of 7 matched days");
    await button("Open Personal").click();
    await expect(p.getByRole("heading", { level: 1 })).toHaveText("Personal");
    await visit("/#insights");
    await button("Topics").click();
    await consent.uncheck();
    await button("Done").click();
    await expect(sleep).toHaveCount(0);
    await p.reload();
    await ready();
    await expect(sleep).toHaveCount(0);
    assert(!JSON.stringify(await get(ep("portable"))).includes("sleepMinutes"));
    console.log(
      "Explicit device opt-in, two matched weeks, restart, Home, privacy, display, work export and opt-out passed.",
    );
  },
  { starter: "developer" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
