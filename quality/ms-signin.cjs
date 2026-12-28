const { run, expect, assert, preload } = require("./harness.cjs");
const { randomUUID } = require("node:crypto");
run(
  async ({ p, visit, button, label, get, ep, restart, shot }) => {
    await visit("/#integrations");
    for (const [name, permission] of [
      ["Microsoft To Do", "Tasks.Read"],
      ["Outlook Calendar", "Calendars.ReadBasic"],
      ["OneDrive", "Files.Read"],
    ]) {
      await button("Connect " + name).click();
      await button("Microsoft sign-in").click();
      if (name === "OneDrive") await label("Existing Microsoft Graph drive ID").fill("b!datatest");
      await button("Start Microsoft sign-in").click();
      await p.getByText("Enter the Application (client) ID from your registration.").waitFor();
      await label("Microsoft application ID").fill(randomUUID());
      const start = async () => {
        await button("Start Microsoft sign-in").click();
        await p.getByText("TEST-ONLY").waitFor();
        await expect(p.getByRole("link", { name: "Open Microsoft sign-in" })).toHaveAttribute(
          "href",
          "https://microsoft.com/devicelogin",
        );
      };
      await start();
      await button("Cancel sign-in").click();
      if (permission === "Tasks.Read") {
        await expect(p.getByText(/Microsoft may include basic profile access/)).toBeVisible();
        await label("Microsoft application ID").fill("00000000-0000-4000-8000-000000000046");
        await start();
        await expect(p.getByText(/Microsoft returned extra permissions/)).toBeInViewport({ ratio: 0.99, timeout: 9500 });
        await expect(p.getByText(/Tasks.ReadWrite|private-fixture/)).toHaveCount(0);
        assert.deepEqual((await get(ep("connections"))).sources, []);
        await shot("review-access");
        await label("Microsoft application ID").fill(randomUUID());
      }
      await start();
      await p.getByText("Approved for " + permission + ". Save this connection to finish.").waitFor();
      await button("Connect and check").click();
      await button("Manage " + name).waitFor();
    }
    const state = await get(ep("connections"));
    assert(!JSON.stringify(state).match(/private-fixture|refresh-fixture|secret-placeholder|TEST-ONLY/));
    assert(
      state.sources.length === 3 &&
        state.sources.every((s) => s.auth === "session" && s.renewing && !s.error),
    );
    await restart();
    await p.reload();
    await expect(button("Reconnect")).toHaveCount(3);
    await button("Manage Outlook Calendar").click();
    await button("Start Microsoft sign-in").waitFor();
    await button("API token").click();
    await label("API token").waitFor();
    await p.keyboard.press("Escape");
    console.log(
      "Three delegated permission workflows, invalid ID, explicit cancel, retry, secret-free API state, and reauthorization after session restart passed in fixtures.",
    );
  },
  { env: { NODE_OPTIONS: preload("ms-signin.mjs") }, viewport: { width: 390, height: 844 } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
