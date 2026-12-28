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
      milestones: Array.from({ length: 8 }, (_, i) => ({ title: "Milestone " + i, done: false })),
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
    let revision = data.revision;
    async function record(n) {
      project.milestones[n].done = true;
      const updated = await post(ep("projects"), {
        requestId: crypto.randomUUID(),
        expectedRevision: revision,
        previous: "Studio",
        action: "saveProject",
        project,
      });
      assert.equal(updated.projects[0].id, key);
      revision = updated.revision;
    }
    await record(0);
    await record(1);
    await record(2);
    await record(3);
    await p.addInitScript({ path: require.resolve("axe-core") });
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

    await button("Hands-free mode").click();
    await button("Talk to Atlas").click();
    await expect(p.locator(".aa-drive")).toContainText("Listening");
    await expect(button("I’m parked")).toBeDisabled();

    const chart = await simulate("progress_chart", { project: "Studio", reading: 2 });
    assert.equal(chart.state, "saved for when parked");
    assert.match(chart.readings, /50%/);
    assert(!chart.readings.includes("Milestone 0"));
    assert.equal(await p.locator(".aa-progress").count(), 0);
    const first = await get(api);
    const drawing = first.visuals[0];
    assert.equal(drawing.series.current, 50);
    assert(first.lines.some((l) => l.frame?.asset === drawing.id && l.originCall));
    assert.equal(first.views[drawing.id].step, 2);
    await button("End call").click();
    await expect(button("I’m parked")).toBeEnabled();
    await button("I’m parked").click();
    const plot = p.locator(".aa-progress").first();
    await expect(plot).toBeVisible();
    await expect(plot.locator("[aria-pressed=true]")).toHaveText(/13%/);
    await plot.locator("[aria-pressed=true]").focus();
    await p.keyboard.press("ArrowDown");
    await expect(plot.locator("[aria-pressed=true]")).toBeFocused();
    await expect(plot.locator(".aa-readout")).toContainText("Reading 3 · 25%");
    await button("Zoom in").click();
    await button("Save view").click();
    await expect(button("Saved")).toBeVisible();
    await button("Reset zoom").click();
    const screen = async (w, h, name) => {
      await p.setViewportSize({ width: w, height: h });
      await expect
        .poll(() =>
          p
            .locator(".aa-visual")
            .evaluate(
              (v) => v.scrollWidth <= v.clientWidth + 1 && v.getBoundingClientRect().right <= innerWidth + 1,
            ),
        )
        .toBe(true);
      await shot(name);
      const issues = (await require("./audit.cjs").check(p)).filter((q) =>
        ["serious", "critical"].includes(q.impact),
      );
      assert.deepEqual(issues, []);
    };
    await screen(390, 844, "progress-phone");
    await screen(320, 640, "progress-small");
    await screen(844, 390, "progress-landscape");
    await screen(1440, 940, "progress-desktop");
    await p.goto("about:blank");
    await restart();
    const recovered = await get(api);
    assert.deepEqual(recovered.visuals[0], drawing);
    assert.equal(recovered.views[drawing.id].step, 3);
    assert.equal(recovered.views[drawing.id].zoom, 1.5);
    project.milestones.push(
      { title: "Additional scope", done: false },
      { title: "Second addition", done: false },
    );
    await record(4);
    await record(5);
    await record(6);
    await visit("/#projects/Studio");
    await button("Atlas assistant").click();
    await button("More details").click();
    await button("Visual library").click();
    await button("Draw progress chart").click();
    await expect(plot.locator(".aa-plot-summary")).toContainText("70%");
    await expect(plot.locator("[data-break=true]")).toHaveCount(1);
    await expect(plot.locator(".aa-delta")).toContainText("+20 pp");
    await expect(plot.locator(".aa-delta")).toContainText("Last 3 readings");
    await screen(1440, 940, "progress-change");
    await label("Compare with").selectOption(drawing.id);
    await expect(p.locator(".aa-progress")).toHaveCount(2);
    await screen(1440, 940, "progress-comparison");
    await screen(390, 844, "progress-comparison-phone");
    const older = p.locator(".aa-progress").last();
    await older.focus();
    await p.keyboard.press("ArrowDown");
    await expect(older).toBeFocused();
    await expect(plot.first().locator("[aria-pressed=true]")).toHaveText(/70%/);
    await button("Back to conversation").click();
    await label("Message").fill("Show progress chart for Studio");
    await label("Message").press("Enter");
    await expect(plot).toBeVisible();
    const end = await get(api);
    assert.equal(end.visuals.length, 2);
    assert.equal(end.usage.turns + end.jobs.length, 0);
    assert.deepEqual(end.visuals[0], drawing);
    console.log(
      "Tracker readings, hands-free deferral, focus, zoom, restart, scope change, comparison and offline chart passed in four viewports.",
    );
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("assistant-live-fixture.mjs") } },
);
