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
    for (const name of ["Allow paid live calls", "Share selected context"])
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
    const box = p.locator(".aa-focus-changes");
    const todos = () => get(ep("todos"));
    const tracker = async () => (await todos()).projects.find((p) => p.id === key);
    const intent = { project: "Studio", choice: "main" };
    const ask = () => simulate("project_focus", intent);
    const first = await ask();
    assert.match(first.state, /draft only/);
    assert.match((await ask()).state, /draft only/);
    assert.equal((await get(api)).focusChanges.length, 1);
    assert.equal((await tracker()).priority, undefined);
    assert.equal((await simulate("brief", {})).projectChangesAwaitingReview, 1);
    assert.equal((await simulate("project_focus", { ...intent, approve: true })).error !== undefined, true);
    await expect(box).toHaveCount(0);
    await expect(button("Apply priority")).toHaveCount(0);
    await button("End call").click();
    await expect(button("I’m parked")).toBeEnabled();
    await button("I’m parked").click();
    await expect(box).toContainText("1 to review");
    assert.equal(await p.evaluate(() => window.mock.stopped), 1);
    await restart();
    await p.reload();
    await visit("/#projects/Studio");
    await button("Atlas assistant").click();
    await button("More details").click();
    const open = async () => {
      if (!(await box.evaluate((el) => el.open))) await box.locator("summary").first().click();
    };
    await expect(box).toContainText("1 to review");
    await open();
    await expect(box).toContainText("Main · high");
    const audit = async (w, h, file) => {
      await p.setViewportSize({ width: w, height: h });
      await button("Apply priority").scrollIntoViewIfNeeded();
      await expect(button("Apply priority")).toBeInViewport();
      assert(await box.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      if (h >= 800) await box.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await shot(file);
      const issues = (await require("./audit.cjs").check(p)).filter((q) =>
        ["serious", "critical"].includes(q.impact),
      );
      assert.deepEqual(issues, []);
    };
    for (const [w, h, file] of [
      [320, 680, "focus-small"],
      [390, 844, "focus-phone"],
      [844, 390, "focus-landscape"],
      [1400, 920, "focus-desktop"],
    ])
      await audit(w, h, file);
    await button("Apply priority").click();
    await expect(box).toContainText("Saved changes · 1");
    assert.equal((await tracker()).priority, "high");
    await button("Talk to Atlas").click();
    await expect(p.locator(".aa-brand")).toContainText("Listening");
    const brief = await simulate("brief", {});
    assert.deepEqual(brief.mainProjects, ["Studio"]);
    assert.equal(brief.projectChangesAwaitingReview, 0);
    assert.match(
      (await simulate("project_focus", { project: "Studio", choice: "pause" })).state,
      /draft only/,
    );
    await open();
    await button("Pause project").click();
    await expect(box).toContainText("Saved changes · 2");
    assert.equal((await tracker()).tracking.status, "paused");
    assert.deepEqual((await simulate("brief", {})).pausedProjects, ["Studio"]);
    assert.equal((await simulate("catch_up", {})).activeProjects, 0);
    assert.equal(await p.evaluate(() => window.mock.stopped), 0);
    await button("End call").click();
    await expect(button("Talk to Atlas")).toBeVisible();
    const type = async (text) => {
      await label("Message").fill(text);
      await button("Send message").click();
    };
    await type("Make Studio a side project");
    await expect(button("Apply priority")).toBeVisible();
    await button("Apply priority").click();
    await expect(box).toContainText("Saved changes · 3");
    assert.equal((await tracker()).tracking.status, "paused");
    assert.equal((await tracker()).priority, "low");
    await type("Resume tracking for Studio");
    await expect(button("Resume project")).toBeVisible();
    await button("Resume project").click();
    await expect(box).toContainText("Saved changes · 4");
    assert.equal((await tracker()).tracking.status, "active");
    assert.equal((await todos()).revision, 5);
    await restart();
    await p.reload();
    await visit("/#tasks");
    await button("Atlas assistant").click();
    await button("More details").click();
    await type("Which are my main projects?");
    await expect(box.getByText("Side", { exact: true })).toBeVisible();
    await expect(
      box.getByRole("article", { name: "Current tracker" }).getByText("Studio", { exact: true }),
    ).toBeVisible();
    await shot("focus-saved");
    await type("Make Studio a main project");
    await button("Discard change").click();
    await button("Confirm discard").click();
    await expect(box).toContainText("In Projects");
    assert.equal((await todos()).revision, 5);
    assert.equal((await tracker()).priority, "low");
    const end = await get(api);
    assert.equal(end.jobs.length, 0);
    assert.equal(end.usage.turns, 0);
    assert.equal(end.usage.calls, 2);
    console.log(
      "Simulated call, hands-free draft, four real tracker edits, live briefing, restart, typed groups and discard passed.",
    );
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("assistant-live-fixture.mjs") } },
);
