// Simulated microphone, realtime provider and transcript. No personal account.
const { assert, expect } = require("./harness.cjs");
exports.simulate = async (p) => {
  await p.addInitScript(() => {
    window.mock = { opened: 0, stopped: 0, outputs: [] };
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getUserMedia: async () => {
          window.mock.opened++;
          return { getTracks: () => [{ stop: () => window.mock.stopped++ }] };
        },
      },
    });
    window.RTCPeerConnection = class {
      createDataChannel() {
        return (window.mock.channel = {
          readyState: "open",
          send: (value) => window.mock.outputs.push(JSON.parse(value)),
        });
      }
      addTrack() {}
      createOffer() {
        return { sdp: "v=0 test" };
      }
      setLocalDescription(v) {
        this.localDescription = v;
      }
      close() {}
      setRemoteDescription({ sdp }) {
        if (sdp !== "v=0 answer") throw Error();
        window.mock.emit = (data) => window.mock.channel.onmessage({ data: JSON.stringify(data) });
        window.mock.emit({ type: "session.started", session: { model: "gpt-live-1.1" } });
      }
    };
  });
};
exports.inCall = async ({ p, button, shot, channel, prompt }) => {
  await button("Voice and privacy").click();
  for (const name of [
    "Allow paid live calls",
    "Share selected context",
    "Save private call",
    ...(channel === "codex"
      ? ["Check linked Codex chats locally", "Share saved reply excerpts"]
      : ["Share linked browser chat titles"]),
  ])
    await p.getByLabel(new RegExp(name)).check();
  await button("Save preferences").click();
  await expect(button("Talk to Atlas")).toBeVisible();
  await button("Close assistant").click();
  await button("Atlas assistant").click();
  await expect(button("More details")).toBeVisible();
  await expect(button("Agent work")).toBeHidden();
  await expect(p.getByLabel("Message", { exact: true })).toBeHidden();
  await expect(p.locator(".aa-mark")).toBeVisible();
  const views = [
    { width: 1440, height: 940 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
  ];
  for (const viewport of views) {
    await p.setViewportSize(viewport);
    await expect(button("Talk to Atlas")).toBeInViewport();
    await expect(p.locator(".aa-mark")).toBeInViewport();
    assert.equal(await p.evaluate(() => window.mock.opened), 0);
    await shot("stage-" + viewport.width);
  }
  await p.setViewportSize(views[1]);
  await button("Talk to Atlas").click();
  await expect(p.locator(".aa-stage-controls")).toContainText("Listening");
  await button("More details").click();
  await expect(button("Back to Atlas Live")).toBeFocused();
  await button("History and decisions").click();
  await p.keyboard.press("Escape");
  await expect(button("More details")).toBeFocused();
  assert.equal(await p.evaluate(() => window.mock.stopped), 0);
  const instruct = async (name, args) => {
    await p.evaluate(
      ({ name, args }) => {
        window.mock.outputs = [];
        const key = crypto.randomUUID();
        const reply = (type, item) =>
          window.mock.emit({ type: "response.event", delegation_id: key, event: { type, item } });
        reply("response.created");
        reply("response.output_item.done", {
          type: "function_call",
          name,
          call_id: key,
          arguments: JSON.stringify({ project: "Studio", ...args }),
        });
        reply("response.completed");
      },
      { name, args },
    );
    await expect
      .poll(() =>
        p.evaluate(() => window.mock.outputs.filter((o) => o.item?.type === "function_call_output").length),
      )
      .toBe(1);

    return JSON.parse(
      await p.evaluate(
        () => window.mock.outputs.find((o) => o.item?.type === "function_call_output").item.output,
      ),
    );
  };
  const brief = await instruct("brief", {});
  assert(brief.delivery.some((d) => d.channel === channel && d.title === "Design review"));
  if (channel === "codex") {
    await instruct("present", {});
    for (const viewport of views) {
      await p.setViewportSize(viewport);
      await expect(p.locator(".aa-chart")).toBeVisible();
      const bounds = await p.locator(".aa-gallery").boundingBox();
      assert(
        bounds.width > viewport.width * 0.83 && bounds.height > viewport.height * 0.63,
        JSON.stringify(bounds),
      );
      await expect(button("End call")).toBeInViewport();
      await shot("visual-" + viewport.width);
    }
    await button("Back to conversation").click();
    await p.setViewportSize(views[1]);
  }
  const value = await instruct("draft", { channel, destination: "Design review", prompt });
  assert.match(value.state, /draft only/);
  const review = p.getByRole("button", { name: /^Review prompt/ });
  await review.click();
  const dialog = p.getByRole("dialog", { name: "Review prompt", exact: true });
  await expect(dialog).toContainText(prompt);
  await p.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(button("End call")).toBeVisible();
  await review.click();
  await shot("exact-approval");
};
exports.continueCall = async ({ p, button }) => {
  await expect(button("End call")).toBeVisible();
  await p.evaluate(() =>
    window.mock.emit({
      type: "session.input_transcript.delta",
      delta: "Let's continue with the other project.",
    }),
  );
  assert.deepEqual(await p.evaluate(() => [window.mock.opened, window.mock.stopped]), [1, 0]);
  await button("End call").click();
  await expect(button("Talk to Atlas")).toBeVisible();
  assert.equal(await p.evaluate(() => window.mock.stopped), 1);
  await button("More details").click();
  await button("Agent work").click();
};
