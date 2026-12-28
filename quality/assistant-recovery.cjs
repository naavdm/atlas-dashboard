const { run, expect, assert, preload } = require("./harness.cjs");
const { join } = require("node:path");
const { readFile, writeFile } = require("node:fs/promises");
const id = () => crypto.randomUUID();

run(
  async ({ p, root, get, post, ep, visit, button, companyId, shot, restart }) => {
    const api = ep("assistant");
    await writeFile(
      join(root, "assistant-providers.json"),
      JSON.stringify({
        ATLAS_ASSISTANT_WORKSPACE: companyId,
        WORKSPACE_ATLAS_REALTIME_API_KEY: "fixture-only",
      }),
      { mode: 0o600 },
    );
    await restart();
    const state = () => get(api);
    const old = await state();
    await post(api, {
      id: id(),
      revision: old.revision,
      command: { type: "settings", value: { ...old.settings, voice: true, minutes: 3 } },
    });
    await p.addInitScript(() => {
      window.mic = 0;
      Object.defineProperty(navigator, "mediaDevices", {
        value: {
          getUserMedia: () => {
            window.mic++;
            throw Error("No microphone expected");
          },
        },
      });
    });
    await visit("/");
    await button("Atlas assistant").click();
    await expect(button("Talk to Atlas")).toBeVisible();
    const start = async () => {
      const active = id();
      await post(api + "/call", {
        type: "start",
        project: "",
        revision: (await state()).revision,
        id: active,
        driving: false,
        offer: "v=0 local",
      });
      return active;
    };
    const events = async () => (await readFile(join(root, "simulated-events"), "utf8")).trim().split("\n");
    const section = p.getByRole("region", { name: "Call recovery" });
    const one = await start();
    await expect(button("Call status")).toBeVisible();
    await button("Call status").click();
    await expect(button("End previous call")).toBeVisible();
    const first = await state();
    assert(first.recovery?.ticket && first.recovery.ticket !== one);
    assert(!JSON.stringify(first.recovery).includes("test_private_"));
    const layout = async (width, height, name) => {
      await p.setViewportSize({ width, height });
      await section.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await expect
        .poll(() =>
          section.evaluate(
            (el) =>
              el.scrollWidth <= el.clientWidth + 1 &&
              el.closest(".aa-scroll").scrollWidth <= el.closest(".aa-scroll").clientWidth + 1,
          ),
        )
        .toBe(true);
      await shot(name);
    };
    await layout(1440, 940, "desktop");
    await layout(390, 844, "portrait");
    await layout(844, 390, "landscape");
    await button("Check status").click();
    await expect(button("End previous call")).toBeEnabled();
    assert.deepEqual(await events(), ["start"]);
    await button("End previous call").click();
    await expect(section).toContainText("Provider hangup is unconfirmed");
    await expect(section).toContainText("Automatic retry scheduled");
    await expect(button("Retry hangup")).toBeVisible();
    await post(api + "/call", { type: "force", ticket: first.recovery.ticket }, 409);
    await post(
      api + "/call",
      {
        type: "start",
        project: "",
        revision: (await state()).revision,
        id: id(),
        driving: false,
        offer: "v=0 local",
      },
      409,
    );
    await layout(390, 844, "unconfirmed");
    await expect
      .poll(async () => (await events()).filter((s) => s === "hangup").length, { timeout: 15000 })
      .toBeGreaterThanOrEqual(2);
    assert.equal((await events()).filter((s) => s === "start").length, 1);
    await expect(section).toContainText("2 attempts so far");
    await writeFile(join(root, "can-close"), "test only");
    await button("Retry hangup").click();
    await expect(section).toHaveCount(0);
    await expect(p.getByText("No open call.", { exact: false })).toBeVisible();
    assert.equal((await state()).usage.calls, 1);
    assert.equal(await p.evaluate(() => window.mic), 0);
    await button("Back to conversation").click();
    await expect(button("Talk to Atlas")).toBeVisible();
    const two = await start();
    await expect(button("Call status")).toBeVisible();
    const previous = await state();
    await post(api + "/call", { type: "force", ticket: first.recovery.ticket }, 409);
    await post(api + "/call", { type: "force" }, 409);
    await post(api + "/call", { type: "end", id: one });
    assert.equal((await state()).recovery.ticket, previous.recovery.ticket);
    await post(api + "/call", { type: "beat", id: two, activity: true });
    await p.setViewportSize({ width: 1440, height: 940 });
    await p.reload();
    await button("Atlas assistant").click();
    await button("Call status").click();
    await button("End previous call").click();
    await expect(section).toHaveCount(0);
    await expect(p.getByText("No open call.", { exact: false })).toBeVisible();
    await button("Back to conversation").click();
    await expect(button("Talk to Atlas")).toBeVisible();
    assert.equal((await state()).usage.calls, 2);
    assert.equal(await p.evaluate(() => window.mic), 0);
    if (process.env.ATLAS_QA_LOST_BROWSER === "1") {
      await start();
      await expect(button("Call status")).toBeVisible();
      const since = Date.now();
      // The vanished client never checks in. Only the observer remains.
      await expect(button("Talk to Atlas")).toBeVisible({ timeout: 38000 });
      assert(Date.now() - since >= 21000);
      assert.equal((await state()).usage.calls, 3);
      await shot("automatic");
      console.log("Timed lost browser passed.");
    }
    const last = await start();
    const active = await state();
    await p.goto("about:blank");
    await restart();
    // The host may be finishing startup recovery in parallel with the first read.
    // Once its call is closed, the matching usage count must already be durable.
    await expect.poll(async () => (await state()).call).toBe("");
    const restored = await state();
    assert(!restored.call && !restored.recovery);
    assert.equal(restored.usage.calls, active.usage.calls + 1);
    assert(!(JSON.stringify(restored).includes("test_private_") || JSON.stringify(restored).includes(last)));
    console.log("Call recovery passed.");
  },
  { env: { NODE_OPTIONS: preload("assistant-recovery-fixture.mjs") } },
);
