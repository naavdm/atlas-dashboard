// Disposable .ics inputs. No account, external link or OAuth call is used here.
const { run, expect, assert } = require("./harness.cjs");
const { check } = require("./audit.cjs");

async function methods(ctx) {
  const { p, visit, button, label, shot, get, ep, restart } = ctx;
  await p.addInitScript({ path: require.resolve("axe-core") });
  const external = [];
  p.on("request", (r) => {
    if (r.method() === "POST" && /connections|calendar-choices|sign-in/.test(r.url()))
      external.push(new URL(r.url()).pathname);
  });
  const calendar = ep("calendars");
  const file = async (name) => {
    const day = await p.evaluate(() => new Date().toLocaleDateString("en-CA").replaceAll("-", ""));
    await label("Calendar file").setInputFiles({
      name: "Design.ics",
      mimeType: "text/calendar",
      buffer: Buffer.from(
        [
          "BEGIN:VCALENDAR",
          "VERSION:2.0",
          "BEGIN:VEVENT",
          "UID:local-" + name,
          "SUMMARY:Draft " + name,
          "DTSTART;VALUE=DATE:" + day,
          "END:VEVENT",
          "END:VCALENDAR",
        ].join("\r\n"),
      ),
    });
    await label("Calendar name").fill(name);
    await p.locator(".cal-dialog").getByRole("button", { name: "Import", exact: true }).click();
    await expect(p.getByRole("dialog", { name: "Calendar added" })).toContainText("No account was linked");
    await p.getByRole("dialog", { name: "Calendar added" }).getByRole("button", { name: "Done" }).click();
  };
  const intake = button("Import an .ics file");
  const subscribe = button("Subscribe with a link");
  const dialog = p.getByRole("dialog");
  await visit("/#integrations");
  await button("Connect Google Calendar").click();
  await expect(intake).toBeVisible();
  await expect(label("API token")).toHaveCount(0);
  await expect(button("Google sign-in")).toHaveAccessibleDescription(/Desktop app/);
  await expect(subscribe).toHaveAccessibleDescription(/without encryption/);
  for (const [w, h] of [
    [1440, 940],
    [384, 718],
    [320, 568],
    [740, 340],
  ]) {
    await p.setViewportSize({ width: w, height: h });
    await p.evaluate(() => document.fonts.ready);
    assert(await dialog.evaluate((el) => el.clientWidth >= el.scrollWidth - 1));
    if (w >= 384 && h >= 718) {
      await shot("google-" + w);
      assert.deepEqual(await check(p), []);
    }
  }
  await p.setViewportSize({ width: 384, height: 718 });
  await subscribe.click();
  await expect(button("Google Calendar")).toHaveAttribute("aria-pressed", "true");
  await expect(label("Subscription link")).toHaveValue("");
  await button("Cancel").click();
  await button("Use an access token").click();
  await label("API token").fill("unused-synthetic-key");
  await button("Other ways to connect").click();
  await button("Google sign-in").click();
  await expect(label("Google Desktop client JSON")).toBeVisible();
  await button("API token").click();
  await expect(label("API token")).toHaveValue("");
  await button("Other ways to connect").click();
  await intake.click();
  await expect(button("ICS file")).toHaveAttribute("aria-pressed", "true");
  await file("Studio");
  assert.equal((await get(calendar))[0].events[0].title, "Draft Studio");
  await button("Connect Outlook Calendar").click();
  await expect(button("Microsoft sign-in")).toHaveAccessibleDescription(/public client ID/);
  await subscribe.click();
  await expect(button("Outlook")).toHaveAttribute("aria-pressed", "true");
  await expect(p.locator(".cal-dialog")).toContainText("anyone");
  await button("Cancel").click();
  await p.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await label("Find integration").fill("CalDAV");
  await expect(button("Manage calendars")).toBeVisible();
  await expect(p.locator("main")).toContainText(/\.ics/i);
  await visit("/#settings");
  await button("Guided setup").click();
  await p.getByRole("button", { name: /Plan my day Tasks/ }).click();
  await button("Continue").click();
  await button("Continue").click();
  const address = p.url();
  await button("Outlook Calendar").click();
  const row = p.locator(".az-source").filter({ hasText: "Outlook Calendar" });
  await row.getByRole("button", { name: "Connect", exact: true }).click();
  await intake.click();
  await file("Sprint");
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toHaveAccessibleName("Guided setup");
  assert.equal(p.url(), address);
  await expect(button("Outlook Calendar")).toHaveAttribute("aria-pressed", "false");
  assert.equal((await get(calendar)).length, 2);
  assert.deepEqual((await get(ep("connections"))).sources, []);
  assert.deepEqual(external, []);
  await button("Exit setup").click();
  await restart();
  await visit("/#calendar");
  await expect(p.locator("main")).toContainText("Draft Studio");
  await expect(p.locator("main")).toContainText("Draft Sprint");
  console.log(
    "Account access choices, token clearing, link warnings, two local .ics imports, setup return and restart passed.",
  );
}
async function preview({ visit, p, button, label }) {
  await visit("/#integrations");
  await button("About Google Calendar").click();
  await expect(button("Google sign-in")).toHaveCount(0);
  await expect(button("Use an access token")).toHaveCount(0);
  await expect(button("Subscribe with a link")).toHaveCount(0);
  await button("Import an .ics file").click();
  await expect(label("Calendar file")).toBeVisible();
  await expect(label("Subscription link")).toHaveCount(0);
  await expect(p.locator(".cal-dialog")).toContainText("test file only");
  await p.keyboard.press("Escape");
  await expect(button("Import an .ics file")).toBeVisible();
  console.log("Preview offers only test-file import.");
}
(async () => {
  await run(methods);
  await run(preview, { env: { ATLAS_PREVIEW: "1" } });
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
