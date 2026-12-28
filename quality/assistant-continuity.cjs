// Isolated synthetic media and provider. No audio or live account.
const { run, assert, expect, preload, scratch } = require("./harness.cjs");
const { writeFile } = require("node:fs/promises");
const { join } = require("node:path");
run(
  async ({ p, companyId, post, get, ep, root, restart, label, visit, button, shot }) => {
    const project = {
      name: "Studio",
      repository: "",
      cover: null,
      color: "iris",
      release: "Beta",
      target: null,
      milestones: [{ title: "Check navigation", done: false }],
      links: [],
    };
    const data = await post(ep("projects"), {
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      previous: null,
      action: "saveProject",
      project,
    });
    assert(data.projects[0].id);
    const api = ep("assistant");
    const key = data.projects[0].id;
    await writeFile(
      join(root, "assistant-providers.json"),
      JSON.stringify({
        ATLAS_ASSISTANT_WORKSPACE: companyId,
        WORKSPACE_ATLAS_REALTIME_API_KEY: "fixture-only",
      }),
      { mode: 0o600 },
    );
    await restart();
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
    await visit("/#projects/Studio");
    await button("Atlas assistant").click();
    await button("Set up voice").click();
    for (const name of [
      "Allow paid live calls",
      "Share selected context",
      "Let live voice search older history",
      "Save private call",
    ])
      await p.getByLabel(new RegExp(name)).check();
    await button("Save preferences").click();
    await expect(button("Talk to Atlas")).toBeVisible();
    assert.equal(await p.evaluate(() => window.mock.opened), 0);

    const simulate = async (name, args) => {
      const id = crypto.randomUUID();
      await p.evaluate(
        ({ name, args, id }) => {
          const emit = (type, item) =>
            window.mock.emit({ type: "response.event", delegation_id: id, event: { type, item } });
          emit("response.created");
          emit("response.output_item.done", {
            type: "function_call",
            name,
            call_id: id,
            arguments: JSON.stringify(args),
          });
          emit("response.completed");
        },
        { name, args, id },
      );
      const data = () =>
        p.evaluate((key) => window.mock.outputs.find((o) => o.item?.call_id === key)?.item?.output, id);
      await expect.poll(data, { timeout: 16000 }).toBeTruthy();
      return JSON.parse(await data());
    };
    await p.setViewportSize({ width: 390, height: 844 });
    await label("Message").fill("Unsaved thought");
    await button("Hands-free mode").click();
    await button("Talk to Atlas").click();
    await expect(p.locator(".aa-drive")).toContainText("Listening");
    await expect(button("I’m parked")).toBeDisabled();

    await simulate("decision", { project: "Studio", text: "Keep the review before launch" });
    await simulate("sketch", {
      project: "Studio",
      title: "Launch checks",
      steps: ["Review mobile", "Sign off"],
    });
    const speech = (who, delta) =>
      p.evaluate(
        ({ who, delta }) => window.mock.emit({ type: "session." + who + "_transcript.delta", delta }),
        { who, delta },
      );
    const first = "Which mobile screen should we review?";
    const second = "Start with the checkout confirmation screen.";
    const final = "Let’s pick up there next time.";
    await speech("input", first);
    await speech("output", second);
    await expect.poll(async () => (await get(api)).lines.some((l) => l.text === first)).toBe(true);
    await expect(p.locator(".aa-calls")).toHaveCount(0);
    // Exercise pagehide without giving the last chunk time to reach the normal timer.
    await p.evaluate((text) => {
      window.mock.emit({ type: "session.input_transcript.delta", delta: text });
      window.dispatchEvent(new Event("pagehide"));
    }, final);
    await expect.poll(async () => (await get(api)).call).toBe("");
    const saved = await get(api);
    assert.deepEqual(
      saved.lines.filter((l) => l.call).map((l) => l.text),
      [first, second, final],
    );
    const query = () => post(api + "/history/calls", { project: key });
    const [card] = (await query()).items;
    assert.equal(card.decision, "Keep the review before launch");
    assert.equal(card.visual.text, "Launch checks");
    assert.equal(card.count, 3);
    await p.goto("about:blank");
    await restart();
    await visit("/");
    await button("Atlas assistant").click();
    await button("More details").click();
    await button("History and decisions").click();
    const calls = p.locator(".aa-calls");
    await calls.locator("summary").first().click();
    await expect(calls).toContainText(final);
    await calls.locator(".aa-call-card > summary").click();
    await expect(calls).toContainText(first);
    await expect(calls).toContainText(second);
    await expect(calls).toContainText(card.decision);
    assert.equal(await p.evaluate(() => window.mock.opened), 0);
    const fits = () => calls.evaluate((d) => d.scrollWidth <= d.clientWidth + 1);
    await button("Use for next call").scrollIntoViewIfNeeded();
    assert(await fits());
    await shot("calls-portrait");
    await p.setViewportSize({ width: 844, height: 390 });
    await button("Use for next call").scrollIntoViewIfNeeded();
    assert(await fits());
    await shot("calls-landscape");
    await p.setViewportSize({ width: 1440, height: 940 });
    await calls.scrollIntoViewIfNeeded();
    await shot("saved-calls");
    await button("Show in history").click();
    const context = p.locator('.aa [role="log"] article[aria-current="true"]');
    await expect(context).toContainText(final);
    await expect(context).toBeInViewport();
    await button("Back to results").click();
    await button("Use for next call").click();
    await expect(label("Current project")).toHaveValue(key);
    await expect(button("Clear call selection")).toBeVisible();
    assert.equal(await p.evaluate(() => window.mock.opened), 0);
    await shot("ready-to-resume");
    await button("Clear call selection").click();
    await expect(button("Clear call selection")).toHaveCount(0);
    await button("History and decisions").click();
    await calls.locator("summary").first().click();
    await calls.locator(".aa-call-card > summary").click();
    await button("Use for next call").click();
    await label("Message").fill("Leave this draft unsent");
    const starts = [];
    p.on("request", (r) => {
      if (r.url().endsWith(api + "/call") && r.method() === "POST" && r.postDataJSON().type === "start")
        starts.push(r.postDataJSON());
    });
    await button("Talk to Atlas").click();
    await expect(p.locator(".aa-brand")).toContainText("Listening");
    await expect(label("Message")).toHaveValue("Leave this draft unsent");
    assert(!(await get(api)).lines.some((l) => l.text.includes("Leave this draft unsent")));
    assert.equal(starts[0].resume.anchor, card.anchor);
    assert.equal(starts[0].project, key);
    assert(!JSON.stringify(starts).includes(first));
    await button("End call").click();
    await expect(button("Talk to Atlas")).toBeVisible();
    await button("Talk to Atlas").click();
    await expect(p.locator(".aa-brand")).toContainText("Listening");
    assert.equal(starts[1].resume, undefined);
    // Hold the first transcript acknowledgement until the close request commits.
    let release,
      held = false;
    const gate = new Promise((r) => {
      release = r;
    });
    await p.route("**" + api, async (route) => {
      const req = route.request();
      if (req.method() === "POST" && req.postDataJSON().command?.type === "transcript") {
        const ack = await route.fetch();
        held = true;
        await gate;
        await route.fulfill({ response: ack });
      } else await route.continue();
    });
    await speech("input", "One speaker");
    await speech("output", "Second speaker");
    await expect.poll(() => held).toBe(true);
    await button("End call").click();
    await expect.poll(async () => (await get(api)).call).toBe("");
    release();
    await expect(button("Talk to Atlas")).toBeVisible();
    const after = await get(api);
    assert.deepEqual(
      after.lines.filter((l) => l.call).map((l) => l.text),
      [first, second, final, "One speaker", "Second speaker"],
    );
    assert.equal(after.usage.calls, 3);
    await button("History and decisions").click();
    await calls.locator("summary").first().click();
    await calls.locator(".aa-call-card > summary").last().click();
    await calls.getByRole("button", { name: "Launch checks" }).click();
    await expect(p.locator(".aa-chart")).toContainText("Review mobile");
    for (const viewport of [
      { width: 1440, height: 940 },
      { width: 320, height: 724 },
      { width: 844, height: 390 },
      { width: 390, height: 844 },
    ]) {
      await p.setViewportSize(viewport);
      await expect(button("Talk to Atlas")).toHaveCount(1);
      await expect(button("Talk to Atlas")).toBeInViewport();
      assert(await p.locator(".aa header").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    }
    await shot("voice-with-visual");
    await button("Talk to Atlas").click();
    await expect(button("End call")).toBeVisible();
    await expect(p.locator(".aa-chart")).toContainText("Review mobile");
    await expect(button("Discuss in call")).toBeVisible();
    assert(
      !(await p.evaluate(() => window.mock.outputs)).some((e) => JSON.stringify(e).includes("input_image")),
    );
    await button("End call").click();
    await expect(button("Talk to Atlas")).toBeVisible();
    console.log(
      "Simulated call, pagehide, private excerpts, restart, one-time continuation, delayed speech receipt and original visual passed.",
    );
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("assistant-live-fixture.mjs") } },
);
