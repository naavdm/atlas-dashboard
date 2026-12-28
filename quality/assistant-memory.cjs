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
    const add = async (command) => {
      const s = await get(api);
      return post(api, { id: crypto.randomUUID(), revision: s.revision, command });
    };
    await add({ type: "remember", kind: "note", project: key, text: "Compare both payment designs" });
    await add({
      type: "remember",
      kind: "decision",
      project: key,
      text: "Keep mobile checkout on one screen",
    });
    await add({ type: "remember", kind: "decision", project: "", text: "Other mobile checkout plan" });
    for (let i = 0; i < 3; i++)
      await add({
        type: "import",
        project: key,
        notes: Array.from({ length: 50 }, (_, j) => "Test note " + (i * 50 + j)),
      });
    const baseline = await get(api);
    assert(baseline.older);
    assert(!baseline.lines.some((l) => l.kind === "decision"));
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
    const history = p.getByRole("log", { name: "Conversation history" });
    await label("Current project").selectOption("");
    await label("Message").fill("What did we decide about mobile checkout in Studio?");
    await button("Send message").click();
    await expect(label("Current project")).toHaveValue(key);
    await expect(label("Search saved history")).toHaveValue("mobile checkout");
    await expect(label("History type")).toHaveValue("decisions");
    await expect(history).toContainText("Keep mobile checkout");
    await expect(history).not.toContainText("Other mobile");
    assert.equal((await get(api)).revision, baseline.revision);
    await shot("found");
    await button("Show context").click();
    await expect(history).toContainText("Compare both payment designs");
    await expect(history).not.toContainText("Other mobile");
    await expect(history.locator("[aria-current=true]")).toContainText("Keep mobile checkout");
    await p.setViewportSize({ width: 390, height: 844 });
    await shot("context");
    assert(await p.locator(".aa-memory").evaluate((d) => d.scrollWidth <= d.clientWidth + 1));
    await button("Back to results").click();
    await expect(history).toContainText("Keep mobile checkout");
    await label("History type").selectOption("notes");
    await label("Search saved history").fill("test note");
    await expect(history).toContainText("Test note 149");
    await button("Earlier entries").click();
    await expect(history).toContainText("Test note 124");
    await expect(history).not.toContainText("Test note 149");
    await button("Latest").click();
    await expect(history).toContainText("Test note 149");
    await p.setViewportSize({ width: 844, height: 390 });
    await label("Search saved history").fill("nothing matches");
    await expect(p.locator(".aa-memory")).toContainText("No matches");
    await label("Search saved history").fill("compare designs");
    await expect(history).toContainText("Compare both payment designs");
    await shot("landscape");
    await button("Forget entry").click();
    await expect(p.locator(".aa-memory")).toContainText("No matches");
    await p.setViewportSize({ width: 1440, height: 940 });
    await button("Conversation").click();
    await button("Set up voice").click();
    const memory = p.getByLabel("Let live voice search older history");
    await expect(memory).toBeDisabled();
    for (const name of [
      "Allow paid live calls",
      "Share selected context",
      "Let live voice search older history",
    ])
      await p.getByLabel(new RegExp(name)).check();
    await button("Save preferences").click();
    await expect(button("Talk to Atlas")).toBeVisible();
    assert.equal(await p.evaluate(() => window.mock.opened), 0);
    await button("Talk to Atlas").click();
    await expect(p.locator(".aa-brand")).toContainText("Listening");
    const recall = async (project) => {
      await p.evaluate((project) => {
        window.mock.outputs = [];
        const key = crypto.randomUUID();
        const reply = (type, item) =>
          window.mock.emit({ type: "response.event", delegation_id: key, event: { type, item } });
        reply("response.created");
        reply("response.output_item.done", {
          type: "function_call",
          name: "find_memory",
          call_id: key,
          arguments: JSON.stringify({ project, category: "decisions", query: "mobile checkout" }),
        });
        reply("response.completed");
      }, project);
      await expect.poll(() => p.evaluate(() => window.mock.outputs.length)).toBe(2);
      return p.evaluate(() => JSON.parse(window.mock.outputs[0].item.output));
    };
    const r = await recall("Studio");
    assert.deepEqual(
      r.matches.map((m) => m.text),
      ["Keep mobile checkout on one screen"],
    );
    assert((await recall("Unknown")).error);
    assert.equal((await get(api)).call, "connected");
    await button("End call").click();
    await expect.poll(async () => (await get(api)).call).toBe("");
    await button("Voice and privacy").click();
    await p.getByLabel(/Share selected context/).uncheck();
    await expect(memory).not.toBeChecked();
    // Hold the real settings request while the owner chooses a different screen.
    let release;
    const waitForNavigation = new Promise((resolve) => {
      release = resolve;
    });
    await p.route("**" + api, async (route) => {
      const req = route.request();
      if (req.method() === "POST" && req.postDataJSON()?.command?.type === "settings")
        await waitForNavigation;
      await route.continue();
    });
    await button("Save preferences").click();
    await expect(button("Save preferences")).toBeDisabled();
    await button("Agent work").click();
    await expect(button("Agent work")).toHaveAttribute("aria-pressed", "true");
    release();
    await expect.poll(async () => !!(await get(api)).settings.shareMemory).toBe(false);
    await expect(button("Agent work")).toHaveAttribute("aria-pressed", "true");
    console.log(
      "Whole history, scoped context, chat lookup, paging, forget, simulated voice search and revocation passed.",
    );
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("assistant-live-fixture.mjs") } },
);
