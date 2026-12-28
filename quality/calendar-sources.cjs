const { run, expect, assert, preload } = require("./harness.cjs");
run(
  async ({ p, visit, button, label, shot, get, post, ep, restart }) => {
    await visit("/#calendar");
    await button("Calendar settings").click();
    await button("Connect or manage a calendar account").click();
    await expect(label("Find integration")).toHaveValue("Calendar");
    for (const name of ["Google Calendar", "Outlook Calendar"]) {
      await button("Connect " + name).click();
      await button("Use an access token").click();
      await label("API token").fill("QA_delegated");
      await button("Connect and check").click();
      await button("Manage " + name).waitFor();
    }
    const sources = await get(ep("connections"));
    assert.deepEqual(
      sources.sources.map((s) => s.error),
      [null, null],
    );
    assert(!/Private agenda item|Secret location|QA_delegated/.test(JSON.stringify(sources)));
    const portable = await get(ep("portable"));
    assert(!/Beta checkpoint|Developer room/.test(JSON.stringify(portable)));
    await visit("/#calendar");
    const agenda = p.locator(".cal-agenda");
    await expect(agenda).toContainText("Beta checkpoint");
    await expect(agenda).toContainText("Private event");
    await agenda.getByText("Beta checkpoint").first().click();
    await expect(agenda).toContainText("Developer room");
    await button("Events").click();
    await expect(agenda).not.toContainText("Beta checkpoint");
    await button("Events").click();
    await visit("/#home");
    await expect(p.locator(".cal-panel")).toContainText("Beta checkpoint");
    await visit("/#calendar");
    const wait = 1100 - (Date.now() - sources.sources[0].checked);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    await button("Refresh calendars").click();
    await expect(p.locator(".cal-status")).toContainText("Reconnect in Integrations");
    await expect(agenda).toContainText("Beta checkpoint");
    await shot("refresh-failed");
    await button("Manage").first().click();
    await p.getByRole("dialog", { name: "Manage Google Calendar" }).waitFor();
    await label("API token").fill("QA_delegated");
    await p.getByRole("dialog").getByRole("button", { name: "Reconnect", exact: true }).click();
    await p.getByRole("dialog").waitFor({ state: "hidden" });
    await visit("/#calendar");
    await expect(p.locator(".cal-status")).toContainText("Updated");
    await restart();
    await p.reload();
    await expect(p.locator(".cal-status")).toContainText("Reconnect in Integrations");
    await expect(agenda).not.toContainText("Beta checkpoint");
    console.log(
      "Delegated calendar fixtures passed. Read-only events, privacy, agenda, refresh failure, reconnect, restart and portable export.",
    );
  },
  { env: { NODE_OPTIONS: preload("calendar-sources.mjs") } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
