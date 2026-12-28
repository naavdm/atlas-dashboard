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

    const proposed = { project: "Studio", title: "Review the mobile checkout", dueDate: "2030-07-23" };
    assert((await simulate("follow_up", { ...proposed, project: "Unknown" })).error);
    assert((await simulate("follow_up", proposed)).state.includes("draft"));
    assert((await simulate("follow_up", proposed)).state.includes("draft"));
    assert.equal((await simulate("brief", {})).followUpsAwaitingReview, 1);
    const pending = await get(api);
    assert.equal(pending.lines.length, 0);
    assert.equal(pending.followUps.length, 1);
    assert.equal(pending.followUps[0].project, key);
    assert.equal(pending.call, "connected");
    assert.equal((await get(ep("todos"))).items.length, 0);
    await expect(p.locator(".aa-follow-ups")).toHaveCount(0);
    await button("End call").click();
    await expect(button("I’m parked")).toBeEnabled();
    await button("I’m parked").click();
    await expect(p.locator(".aa-follow-ups")).toContainText("1 to review");
    assert.equal(await p.evaluate(() => window.mock.stopped), 1);
    await p.goto("about:blank");
    await restart();
    await visit("/#tasks");
    await button("Atlas assistant").click();
    await button("More details").click();
    const box = p.locator(".aa-follow-ups");
    await box.locator("summary").first().click();
    const title = box.getByLabel("Task title");
    await expect(title).toHaveValue(proposed.title);
    await expect(box.getByLabel("Task list")).toHaveValue(key);
    await expect(box.getByLabel("Due date")).toHaveValue(proposed.dueDate);
    await button("Add to Tasks").scrollIntoViewIfNeeded();
    await shot("capture-phone");
    const width = () => box.evaluate((d) => d.scrollWidth <= d.clientWidth + 1);
    assert(await width());
    await p.setViewportSize({ width: 844, height: 390 });
    await button("Add to Tasks").scrollIntoViewIfNeeded();
    assert(await width());
    await shot("capture-landscape");
    await p.setViewportSize({ width: 1440, height: 940 });
    const corrected = "Check guest checkout on a phone";
    await title.fill(corrected);
    await box.getByLabel("Due date").fill("2030-07-24");
    await button("Add to Tasks").scrollIntoViewIfNeeded();
    await shot("review-follow-up");
    await button("Add to Tasks").click();
    await expect(box).toContainText("Recently added");
    await box.locator("details summary").click();
    await expect(box).toContainText(corrected);
    const todos = await get(ep("todos"));
    assert.equal(todos.items.length, 1);
    const [saved] = todos.items;
    assert.equal(saved.id, pending.followUps[0].id);
    assert.equal(saved.project, "Studio");
    assert.equal(saved.dueDate, "2030-07-24");
    assert.equal(saved.title, corrected);
    assert.equal((await get(api)).jobs.length, 0);
    await shot("follow-up-receipt");
    await box.getByRole("link", { name: "Open task" }).click();
    await expect.poll(() => p.url().endsWith("#tasks/" + saved.id)).toBe(true);
    await expect(p.getByLabel("Task title", { exact: true }).filter({ visible: true })).toHaveValue(
      corrected,
    );
    await shot("task");
    await visit("/#projects/Studio");
    await button("Atlas assistant").click();
    await button("More details").click();
    await expect(label("Current project")).toHaveValue(key);
    await label("Current project").selectOption("");
    await button("Close assistant").click();
    // A cached panel can open before the new project context returns.
    // Hold that response until the owner explicitly chooses the inbox.
    let opened = false;
    const delayed = Promise.withResolvers();
    const intercept = async (route) => {
      const response = await route.fetch();
      opened = true;
      await delayed.promise;
      await route.fulfill({ response });
    };
    await p.route("**" + api, intercept, { times: 1 });
    await button("Atlas assistant").click();
    await button("More details").click();
    await expect.poll(() => opened).toBe(true);
    await label("Current project").selectOption(key);
    await label("Current project").selectOption("");
    await label("Message action").selectOption("task");
    const returned = p.waitForResponse((r) => r.url().endsWith(api) && r.request().method() === "GET");
    delayed.resolve();
    await (await returned).finished();
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    await expect(label("Current project")).toHaveValue("");
    await label("Message").fill("Test a personal follow-up");
    await button("Send message").click();
    await expect(box).toContainText("1 to review");
    if (!(await box.evaluate((el) => el.open))) await box.locator("summary").first().click();
    await expect(box.getByLabel("Task list")).toHaveValue("");
    await button("Discard").click();
    await button("Confirm discard").click();
    await expect(box).toContainText("Recently added");
    assert.equal((await get(ep("todos"))).items.length, 1);
    assert.equal(await p.evaluate(() => window.mock.opened), 0);
    console.log(
      "Simulated call, hands-free draft, restart, native tracker approval, deep link and typed discard passed.",
    );
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("assistant-live-fixture.mjs") } },
);
