const { run, expect, assert, preload } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(
  async ({ p, visit, button, label, shot, get, ep, restart }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    await visit("/#integrations");
    const dialog = p.getByRole("dialog");
    const save = async (name = "Connect and check") => {
      await dialog.getByRole("button", { name, exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
    };
    const cancel = async () => {
      await p.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
    };
    const scan = async () => {
      assert(await dialog.evaluate((el) => el.clientWidth >= el.scrollWidth - 1));
      assert.deepEqual(
        (await check(p)).filter((v) => ["serious", "critical"].includes(v.impact)),
        [],
      );
    };
    const choose = (name) => dialog.getByRole("radio", { name, exact: true });
    await button("Connect Google Calendar").click();
    await button("Use an access token").click();
    await expect(button("Primary")).toHaveAttribute("aria-pressed", "true");
    await label("API token").fill("fixture-primary");
    await save();
    await button("Add calendar").click();
    await button("Use an access token").click();
    await expect(button("Calendar ID")).toHaveAttribute("aria-pressed", "true");
    await label("Google Calendar ID").fill("unsafe@example.test");
    await button("Connect and check").click();
    await expect(dialog).toContainText("Enter a Google calendar ID");
    await button("Choose from list").click();
    await expect(dialog).toContainText("calendar.calendarlist.readonly");
    await expect(button("Load calendars")).toBeDisabled();
    await label("API token").fill("fixture-denied");
    await button("Load calendars").click();
    await expect(dialog).toContainText("Check that list access was granted");
    await expect(dialog).not.toContainText("unfiltered-remote-error");
    await button("Google sign-in").click();
    await label("Google Desktop client JSON").setInputFiles({
      name: "test-only.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({ installed: { client_id: "123456789-testonly.apps.googleusercontent.com" } }),
      ),
    });
    await button("Start Google sign-in").click();
    const link = dialog.getByRole("link", { name: "Open Google sign-in" });
    const url = new URL(await link.getAttribute("href"));
    assert.equal(url.origin, "https://accounts.google.com");
    assert.equal(
      url.searchParams.get("scope"),
      "https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    );
    const endpoint = new URL(url.searchParams.get("redirect_uri"));
    assert.equal(endpoint.hostname, "127.0.0.1");
    endpoint.search = new URLSearchParams({
      state: url.searchParams.get("state"),
      code: "test-only-approve",
    }).toString();
    const callback = await p.context().newPage();
    await callback.goto(endpoint.href);
    await expect(callback.locator("body")).toContainText("Return to Atlas");
    await callback.close();
    await expect(button("Load calendars")).toBeEnabled({ timeout: 10000 });
    await button("Load calendars").click();
    await choose("Team sprints").waitFor();
    await expect(choose("Default account")).toHaveCount(0);
    await label("Filter calendars").fill("SPRINT");
    await choose("Team sprints").focus();
    await p.keyboard.press("Space");
    await expect(label("Connection name")).toHaveValue("Team sprints");
    await expect(dialog).not.toContainText("group.v.calendar.google.com");
    await dialog.locator(".st-calendar-offers").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot("picker");
    await p.setViewportSize({ width: 320, height: 680 });
    await label("Filter calendars").fill("");
    await scan();
    await label("Filter calendars").fill("missing");
    await expect(dialog).toContainText("No matching calendars");
    await label("Filter calendars").fill("sprint");
    await dialog.locator(".st-calendar-offers").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot("phone-picker");
    await label("Connection name").fill("Launch team");
    await dialog.getByText("Calendar display", { exact: false }).click();
    await button("Use amber").click();
    await expect(button("Use amber")).toHaveAttribute("aria-pressed", "true");
    await scan();
    await shot("display");
    await save();
    await button("Manage Launch team").waitFor();
    await button("Connect Google Calendar").click();
    await button("Use an access token").click();
    await button("Choose from list").click();
    await label("API token").fill("fixture-directory");
    await button("Load calendars").click();
    await expect(dialog.getByRole("radio", { name: /Team sprints/ })).toBeDisabled();
    await label("API token").fill("fixture-other");
    await expect(dialog.getByRole("radio")).toHaveCount(0);
    await cancel();
    await button("Connect Outlook Calendar").click();
    await button("Use an access token").click();
    await button("Choose from list").click();
    await label("API token").fill("fixture-outlook");
    await button("Load calendars").click();
    await expect(choose("Default Outlook")).toHaveCount(0);
    await choose("Workshop").click();
    await label("Connection name").fill("Studio");
    await save();
    const result = await get(ep("connections"));
    const secrets =
      /team\+events|AAeK_|fixture-primary|fixture-directory|fixture-renew|fixture-outlook|Missing RSVP filter/;
    assert.equal(result.sources.length, 3);
    assert(result.sources.every((s) => !s.error && s.data.calendar.length === 1));
    assert.doesNotMatch(JSON.stringify(result), secrets);
    assert.doesNotMatch(
      JSON.stringify(await get(ep("portable"))),
      /team\+events|AAeK_|Launch team|Team release|Private workshop/,
    );
    await p.setViewportSize({ width: 1280, height: 840 });
    await visit("/#calendar");
    const agenda = p.locator(".cal-agenda");
    await expect(agenda).toContainText("Team release");
    await expect(agenda).toContainText("Private workshop");
    await expect(agenda).toContainText("Deployment window");
    await expect(agenda).not.toContainText("Missing RSVP filter");
    await button("Calendar settings").click();
    await button("Hide Launch team").click();
    await button("Show Launch team").waitFor();
    await scan();
    await shot("visibility");
    await p.setViewportSize({ width: 360, height: 720 });
    await scan();
    await shot("phone-visibility");
    await button("Close calendar settings").click();
    await expect(agenda).not.toContainText("Team release");
    await expect(agenda).toContainText("Private workshop");
    await visit("/#home");
    await expect(p.locator(".cal-panel")).toContainText("Deployment window");
    await expect(p.locator(".cal-panel")).not.toContainText("Team release");
    await visit("/#calendar");
    await button("Calendar settings").click();
    await button("Show Launch team").click();
    await button("Hide Launch team").waitFor();
    await button("Close calendar settings").click();
    await expect(agenda).toContainText("Team release");
    await restart();
    await p.reload();
    await expect(agenda).not.toContainText("Team release");
    await button("Calendar settings").click();
    await button("Manage Launch team").click();
    await expect(dialog).toContainText("Selected calendar");
    await expect(button("Load calendars")).toHaveCount(0);
    await button("API token").click();
    await label("API token").fill("fixture-directory");
    await save("Reconnect");
    await visit("/#calendar");
    await expect(agenda).toContainText("Team release");
    await expect(agenda).not.toContainText("Deployment window");
    const storage = await p.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
    assert.doesNotMatch(storage, secrets);
    console.log(
      "Secondary Google PKCE + Outlook fixtures passed. Verified restricted choices, display, keyboard, accessibility, visibility, replay and pinned reconnect.",
    );
  },
  { env: { NODE_OPTIONS: preload("calendar-choices.mjs") } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
