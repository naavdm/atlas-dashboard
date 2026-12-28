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
    await p.addInitScript({ path: require.resolve("axe-core") });
    await p.addInitScript(() => {
      window.mock = { opened: 0, stopped: 0, outputs: [], hidden: false, handlers: {} };
      Object.defineProperty(document, "hidden", { configurable: true, get: () => window.mock.hidden });
      Object.defineProperty(navigator, "mediaSession", {
        value: {
          setActionHandler: (name, fn) => {
            window.mock.handlers[name] = fn;
          },
        },
      });
      const Native = window.Audio;
      window.Audio = class extends Native {
        constructor() {
          super();
          window.mock.audio = this;
        }
      };
      window.mock.hide = (value) => {
        window.mock.hidden = value;
        document.dispatchEvent(new Event("visibilitychange"));
      };
      window.mock.transport = (state) => {
        window.mock.peer.connectionState = state;
        window.mock.peer.onconnectionstatechange();
      };
      Object.defineProperty(navigator, "mediaDevices", {
        value: {
          getUserMedia: async () => {
            window.mock.opened++;
            const track = {
              enabled: true,
              readyState: "live",
              stop() {
                window.mock.stopped++;
                this.readyState = "ended";
              },
            };
            window.mock.track = track;
            return { getTracks: () => [track] };
          },
        },
      });
      window.RTCPeerConnection = class {
        constructor() {
          window.mock.peer = this;
          this.connectionState = "connected";
        }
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

    const reads = [],
      actions = [];
    let fail = true,
      delay = false,
      release;
    const gate = new Promise((r) => {
      release = r;
    });
    await p.route("**" + api + "/call", async (route) => {
      const value = route.request().postDataJSON();
      reads.push(value);
      if (value.type === "beat" && fail) {
        fail = false;
        return route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
      }
      if (value.type === "beat" && delay) {
        delay = false;
        const response = await route.fetch();
        await gate;
        return route.fulfill({ response }).catch(() => {});
      }
      return route.continue();
    });
    p.on("request", (r) => {
      if (r.url().endsWith(api) && r.method() === "POST") actions.push(r.postDataJSON().command);
    });
    const state = () =>
      p.evaluate(() => [
        window.mock.opened,
        window.mock.stopped,
        window.mock.track.enabled,
        window.mock.audio.muted,
      ]);
    const listen = async () => {
      await expect(p.locator(".aa-brand")).toContainText("Listening", { timeout: 12000 });
    };
    const paused = async () => {
      await expect(p.locator(".aa-recovery")).toContainText("Microphone muted");
    };
    const counts = () => ["start", "end"].map((type) => reads.filter((r) => r.type === type).length);
    const screen = async (w, h, name) => {
      await p.setViewportSize({ width: w, height: h });
      const end = button("End call");
      await expect(end).toBeInViewport();
      const bounds = await end.boundingBox();
      assert(
        bounds &&
          bounds.x >= 0 &&
          bounds.x + bounds.width <= w + 1 &&
          bounds.y >= 0 &&
          bounds.y + bounds.height <= h + 1,
      );
      await shot(name);
      const issues = (await require("./audit.cjs").check(p)).filter((q) =>
        ["serious", "critical"].includes(q.impact),
      );
      assert.deepEqual(issues, []);
    };
    await button("Talk to Atlas").click();
    await paused();
    assert.deepEqual(await state(), [1, 0, false, true]);
    await listen();
    assert.deepEqual(await state(), [1, 0, true, false]);
    assert.deepEqual(counts(), [1, 0]);
    assert(reads.filter((r) => r.type === "beat").length >= 2);
    await p.evaluate(() => {
      const m = window.mock;
      m.emit({ type: "session.input_transcript.delta", delta: "Use the left column." });
      m.transport("disconnected");
      m.transport("disconnected");
      m.emit({ type: "session.input_transcript.delta", delta: "Never stored while muted" });
      const emit = (type, item) =>
        m.emit({ type: "response.event", delegation_id: "interrupted", event: { type, item } });
      emit("response.created");
      emit("response.output_item.done", {
        type: "function_call",
        name: "decision",
        call_id: "never",
        arguments: JSON.stringify({ project: "Studio", text: "Never stored while muted" }),
      });
      emit("response.completed");
    });
    await paused();
    assert.deepEqual(await state(), [1, 0, false, true]);
    await screen(390, 844, "recovery-phone");
    await p.evaluate(() => {
      window.dispatchEvent(new Event("offline"));
      window.mock.transport("connected");
    });
    await paused();
    assert.deepEqual(await state(), [1, 0, false, true]);
    await p.evaluate(() => window.dispatchEvent(new Event("online")));
    await listen();
    assert.deepEqual(await state(), [1, 0, true, false]);
    await p.evaluate(() => window.mock.hide(true));
    await paused();
    assert.deepEqual(await state(), [1, 0, false, true]);
    await p.evaluate(() => window.mock.hide(false));
    await listen();
    await p.evaluate(() =>
      window.mock.emit({ type: "session.input_transcript.delta", delta: "Review next week." }),
    );
    await expect
      .poll(async () => (await get(api)).lines.some((l) => l.text.includes("Review next week.")), {
        timeout: 10000,
      })
      .toBe(true);
    assert.deepEqual(counts(), [1, 0]);
    assert.equal(new Set(reads.map((r) => r.id)).size, 1);
    assert(!JSON.stringify(actions).includes("Never stored"));
    const before = (await get(api)).lines;
    assert.equal(
      before
        .map((l) => l.text)
        .join(" ")
        .split("Use the left column.").length,
      2,
    );
    assert(!JSON.stringify(before).includes("Never stored"));
    await p.evaluate(() => window.mock.transport("disconnected"));
    await paused();
    delay = true;
    await p.evaluate(() => window.mock.transport("connected"));
    await expect.poll(() => delay).toBe(false);
    await paused();
    await button("End call").click();
    release();
    await expect(button("Talk to Atlas")).toBeVisible();
    assert.deepEqual(counts(), [1, 1]);
    assert.equal((await state())[1], 1);
    await button("Hands-free mode").click();
    await button("Talk to Atlas").click();
    await listen();
    await p.evaluate(() => window.mock.hide(true));
    assert.deepEqual(await state(), [2, 1, true, false]);
    await p.evaluate(() => {
      window.mock.hide(false);
      window.mock.transport("disconnected");
    });
    await paused();
    assert.deepEqual(await state(), [2, 1, false, true]);
    await screen(844, 390, "recovery-landscape");
    await p.evaluate(() => window.mock.transport("connected"));
    await listen();
    await p.evaluate(() => window.mock.handlers.hangup());
    await expect(button("I’m parked")).toBeEnabled();
    assert(await p.evaluate(() => ["stop", "hangup"].every((k) => window.mock.handlers[k] === null)));
    assert.deepEqual(counts(), [2, 2]);
    assert.equal((await state())[1], 2);
    await button("I’m parked").click();
    await p.setViewportSize({ width: 1440, height: 940 });
    await button("Talk to Atlas").click();
    await listen();
    await p.evaluate(() => window.dispatchEvent(new Event("offline")));
    await paused();
    await screen(1440, 940, "recovery-desktop");
    await p.evaluate(() => window.mock.transport("failed"));
    await expect(button("Talk to Atlas")).toBeVisible();
    assert.deepEqual(counts(), [3, 3]);
    assert.equal((await state())[1], 3);
    await p.evaluate(() => window.dispatchEvent(new Event("online")));
    assert.equal((await get(api)).call, "");
    assert.equal((await get(api)).usage.calls, 3);
    if ((process.env.ATLAS_QA_BROWSER || "chromium") === "chromium") {
      // Use a genuine silent browser track without opening any input device.
      // Keep the remote WebRTC peer and paid provider replaced by the fixture.
      await p.evaluate(() => {
        navigator.mediaDevices.getUserMedia = async () => {
          const m = window.mock;
          m.opened++;
          m.context = new AudioContext();
          const stream = m.context.createMediaStreamDestination().stream;
          m.actual = m.track = stream.getAudioTracks()[0];
          return stream;
        };
      });
      await button("Talk to Atlas").click();
      await listen();
      const actual = () =>
        p.evaluate(() => {
          const m = window.mock;
          return [
            navigator.onLine,
            m.track instanceof MediaStreamTrack,
            m.actual === m.track,
            m.track.readyState,
            m.track.enabled,
            m.audio.muted,
            m.opened,
          ];
        });
      assert.deepEqual(await actual(), [true, true, true, "live", true, false, 4]);
      const current = reads.filter((r) => r.type === "start").at(-1).id;
      await p.context().setOffline(true);
      try {
        await paused();
        assert.deepEqual(await actual(), [false, true, true, "live", false, true, 4]);
        assert.equal(
          await p.evaluate(
            async (url) =>
              fetch(url).then(
                () => true,
                () => false,
              ),
            "/api/workspace" + api,
          ),
          false,
        );
        await shot("offline-silent-track");
      } finally {
        await p.context().setOffline(false);
      }
      await listen();
      assert.deepEqual(await actual(), [true, true, true, "live", true, false, 4]);
      assert.deepEqual(counts(), [4, 3]);
      assert(reads.some((r) => r.type === "beat" && r.id === current && !r.activity));
      await button("End call").click();
      await expect(button("Talk to Atlas")).toBeVisible();
      assert.deepEqual(counts(), [4, 4]);
      assert.equal(reads.at(-1).id, current);
      assert.equal((await actual())[3], "ended");
      await p.evaluate(() => window.mock.context.close());
      console.log(
        "Chromium offline blocked the host. One silent MediaStreamTrack muted, resumed and ended. No physical input.",
      );
    }
    console.log(
      "Missed check, muted transport, overlapping offline and background state, same call recovery, manual end, headset and failed peer passed.",
    );
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("assistant-live-fixture.mjs") } },
);
