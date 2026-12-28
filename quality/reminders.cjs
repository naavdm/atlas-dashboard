// Simulated notification transport. This never displays alerts on the test host.
const { run, expect, assert } = require("./harness.cjs");
run(async ({ p, visit, button, label, post, ep, ready, restart, shot }) => {
  await p.addInitScript(() => {
    window.atlasReminders = {
      test: async () => (sessionStorage.fail ? "failed" : "sent"),
      notify: async (...args) => {
        if (args.length) throw Error("Text crossed the desktop boundary");
        sessionStorage.setItem("desktopCalls", String(Number(sessionStorage.desktopCalls || 0) + 1));
        return "sent";
      },
    };
  });
  const calls = () => p.evaluate(() => Number(sessionStorage.desktopCalls || 0));
  await visit("/#settings");
  await label("In-app reminders").check();
  await label("Open Atlas with the privacy cover on").check();
  await label("Start in display mode when opening Home").check();
  const desktop = label("Also remind me on this desktop");
  await expect(desktop).toHaveCount(0);
  await p.evaluate(() => sessionStorage.setItem("fail", "1"));
  await button("Show a test reminder").click();
  await expect(p.getByText(/Delivery failed/)).toBeVisible();
  await expect(desktop).toHaveCount(0);
  await p.evaluate(() => sessionStorage.removeItem("fail"));
  await button("Show a test reminder").click();
  await desktop.check();
  const hour = await p.evaluate(() => new Date().getHours());
  await p.getByLabel("Quiet from").selectOption(String(hour));
  await p.getByLabel("Quiet until").selectOption(String((hour + 3) % 24));
  await post(ep("todos"), {
    action: "create",
    title: "Unshared test task",
    project: "Inbox",
    dueDate: "2020-03-05",
    id: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
  });
  await visit();
  const count = async () => p.locator(".st-bell b").textContent({ timeout: 3000 });
  await button("Reveal workspace").waitFor();
  assert.equal(await calls(), 0);
  await button("Reveal workspace").click();
  await button("Exit display mode").click();
  assert.equal(await count(), "1");
  await button("Notifications").click();
  await button("Snooze 1 hour").click();
  await p.keyboard.press("Escape");
  await p.getByRole("link", { name: "Settings", exact: true }).click();
  await p.getByLabel("Quiet from").selectOption("0");
  await p.getByLabel("Quiet until").selectOption("0");
  await label("Start in display mode when opening Home").uncheck();
  await post(ep("todos"), {
    action: "create",
    title: "Unshared second task",
    project: "Inbox",
    dueDate: "2020-03-05",
    id: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    expectedRevision: 1,
  });
  await visit();
  await button("Reveal workspace").click();
  assert.equal(await count(), "2");
  assert.equal(await calls(), 0);
  await button("Notifications").click();
  await button("Resume").click();
  await p.keyboard.press("Escape");
  await p.getByRole("link", { name: "Settings", exact: true }).click();
  await label("Start in display mode when opening Home").check();
  await post(ep("todos"), {
    action: "create",
    title: "Unshared third task",
    project: "Inbox",
    dueDate: "2020-03-05",
    id: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    expectedRevision: 2,
  });
  await visit();
  await button("Reveal workspace").waitFor();
  assert.equal(await calls(), 0);
  await button("Reveal workspace").click();
  await button("Exit display mode").waitFor();
  assert.equal(await calls(), 0);
  await button("Exit display mode").click();
  await expect.poll(calls).toBe(1);
  await restart();
  await p.reload();
  await ready();
  await button("Reveal workspace").click();
  await button("Exit display mode").click();
  assert.equal(await count(), "3");
  assert.equal(await calls(), 1);
  await p.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(desktop).toBeChecked();
  await desktop.scrollIntoViewIfNeeded();
  await shot("desktop-options");
  await label("In-app reminders").uncheck();
  await label("In-app reminders").check();
  await expect(desktop).toHaveCount(0);
  console.log(
    "Simulated desktop transport, permission check, quiet hours, snooze, cover, presentation, no text and restart deduplication passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
