// Disposable workspace. No paid providers or physical microphone.
const { run, assert, expect, preload } = require("./harness.cjs");
const { writeFile } = require("node:fs/promises");
const { join } = require("node:path");
run(
  async ({ p, companyId, post, get, ep, root, restart, visit, button, label, shot }) => {
    await writeFile(
      join(root, "assistant-providers.json"),
      JSON.stringify({
        ATLAS_ASSISTANT_WORKSPACE: companyId,
        ATLAS_ASSISTANT_CHAT_URL: "http://127.0.0.1:4891/v1/chat/completions",
        ATLAS_ASSISTANT_MODEL: "fixture",
        WORKSPACE_ATLAS_REALTIME_API_KEY: "fixture-only",
      }),
      { mode: 0o600 },
    );
    await restart();
    await p.addInitScript({ path: require.resolve("axe-core") });
    await p.addInitScript(() => {
      window.mics = 0;
      Object.defineProperty(navigator, "mediaDevices", {
        value: {
          getUserMedia: async () => {
            window.mics++;
            return { getTracks: () => [{ stop() {} }] };
          },
        },
      });
      window.RTCPeerConnection = class {
        createDataChannel() {
          return (window.pipe = { readyState: "open", send() {} });
        }
        addTrack() {}
        createOffer() {
          return { sdp: "v=0 test" };
        }
        setLocalDescription(v) {
          this.localDescription = v;
        }
        close() {}
        setRemoteDescription() {
          window.pipe.onmessage({
            data: JSON.stringify({ type: "session.started", session: { model: "gpt-live-1.1" } }),
          });
        }
      };
    });
    const base = ep("assistant");
    // The keepalive and the heartbeat bypass the usual workspace request helper.
    // They must carry the same release as a start, including on an existing profile.
    const writes = [];
    let reads = 0,
      starts = 0;
    p.on("request", (r) => {
      if (r.url().endsWith(base + "/usage")) reads++;
      if (r.url().endsWith(base + "/call") && r.method() === "POST")
        writes.push([r.postDataJSON().type, r.headers()["x-atlas-client"]]);
    });
    p.on("response", async (r) => {
      if (r.url().endsWith(base + "/call") && r.request().postDataJSON().type === "start" && r.ok()) starts++;
    });
    await visit();
    await button("Atlas assistant").click();
    await button("Set up voice").click();
    await p.getByText("Daily limits", { exact: true }).click();
    await label("Voice minutes per day").fill("0");
    await expect(button("Save preferences")).toBeDisabled();
    await label("Voice minutes per day").fill("1");
    await label("Model requests per day").fill("1");
    await p.getByLabel(/Allow paid live calls/).check();
    await p.getByLabel(/Use fixture/).check();
    await label("Private profile").fill("Private identity for the test");
    await button("Save preferences").click();
    await expect(button("Talk to Atlas")).toBeVisible();
    assert.equal(await p.evaluate(() => window.mics), 0);
    await label("Message").fill("Generate my private text");
    await button("Send message").click();
    await expect(p.getByText("Draft outline available", { exact: true })).toBeVisible();
    await label("Message").fill("Second paid request");
    await button("Send message").click();
    await expect(p.getByText(/Daily Atlas model request limit reached/)).toBeVisible();
    const asked = await get(base);
    assert.equal(asked.available.textLeft, 0);
    assert(!asked.lines.some((l) => l.text === "Second paid request"));
    await label("Message").fill("What’s next?");
    await button("Send message").click();
    await expect.poll(async () => (await get(base)).lines.length).toBe(4);
    let expiration;
    p.on("response", async (r) => {
      if (r.url().endsWith(base + "/call") && r.request().postDataJSON().type === "start" && r.ok())
        expiration = (await r.json()).until;
    });
    await button("Talk to Atlas").click();
    await expect(p.locator(".aa-brand")).toContainText("Listening");
    await expect.poll(() => expiration).toBeTruthy();
    assert(expiration > Date.now() && expiration <= Date.now() + 60000);
    const during = await get(base + "/usage");
    assert.equal(during.days[0].held, 60);
    assert(
      !/Private identity|private text|outline|provider-|fake_call|fixture-only/.test(JSON.stringify(during)),
    );
    assert.equal(during.days[0].tokens, 417);
    const fullMinute = process.env.ATLAS_QA_FULL_MINUTE === "1";
    if (fullMinute) {
      await expect
        .poll(async () => (await get(base + "/usage")).days[0].closed, { timeout: 75000, intervals: [5000] })
        .toBe(1);
      const expired = await get(base);
      assert.equal(expired.available.voiceSecondsLeft, 0);
      await expect(button("Talk to Atlas")).toBeVisible();
      await button("Talk to Atlas").click();
      await expect(
        p.getByText("Daily Atlas voice limit reached. Local tools are still available.", { exact: true }),
      ).toBeVisible();
      assert.equal(await p.evaluate(() => window.mics), 1);
      console.log("Full minute elapsed. Call closed, time spent and second microphone request blocked.");
    } else await button("End call").click();
    await expect.poll(async () => (await get(base + "/usage")).days[0].closed).toBe(1);
    assert.equal((await get(base + "/usage")).days[0].held, 0);
    assert.equal(starts, 1);
    assert(writes.some(([type]) => type === "beat"));
    if (!fullMinute) assert(writes.some(([type]) => type === "end"));
    assert(writes.every(([, build]) => build === require("../package.json").version));
    await p.goto("about:blank");
    await restart();
    await visit("/#usage");
    const panel = p.locator(".atlas-usage");
    await expect(panel).toBeVisible();
    assert.equal(reads, 0);
    await panel.locator("summary").click();
    await expect(panel).toContainText("417 tokens");
    assert.equal(reads, 1);
    await expect(panel).toContainText("0 model requests");
    await expect(panel).toContainText("1 closed");
    await expect(panel).toContainText("1 reply / 1 requested");
    const box = panel.locator("section");
    for (const [suffix, width, height] of [
      ["desktop", 1440, 920],
      ["phone", 390, 844],
      ["narrow", 320, 680],
      ["landscape", 844, 390],
    ]) {
      await p.setViewportSize({ width, height });
      await panel.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await expect(box).toBeVisible();
      assert(
        await panel.evaluate(
          (el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1,
        ),
      );
      const violations = await p.evaluate(async () =>
        (await axe.run(".atlas-usage")).violations
          .filter((v) => ["serious", "critical"].includes(v.impact))
          .map((v) => v.id),
      );
      assert.deepEqual(violations, []);
      await shot("allowance-" + suffix);
    }
    await button("Refresh activity").click();
    await expect.poll(() => reads).toBe(2);
    await panel.locator("summary").click();
    await expect(box).toHaveCount(0);
    const state = await get(base);
    assert.equal(state.usage.turns, 1);
    assert.equal(state.usage.calls, 1);
    assert.equal(state.available.textLeft, 0);
    assert(!("meter" in state));
    console.log(
      "Opt-in limits, simulated voice reservation, text cap, local answer, restart, private on-demand usage, refresh, screen widths and accessibility passed.",
    );
  },
  { env: { NODE_OPTIONS: preload("assistant-allowance-fixture.mjs") } },
);
