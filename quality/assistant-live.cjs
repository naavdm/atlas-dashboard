const { sample } = require("./assistant-codex-sample.cjs");
const { run, assert, expect, preload, scratch } = require("./harness.cjs");
const { writeFile } = require("node:fs/promises");
const { join } = require("node:path");
run(
  async ({ p, companyId, post, get, ep, root, restart, visit, button, shot }) => {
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
    const linked = await sample(scratch, data.projects[0].id);
    await writeFile(
      join(root, "assistant-providers.json"),
      JSON.stringify({
        ATLAS_ASSISTANT_WORKSPACE: companyId,
        ATLAS_ASSISTANT_CODEX: [linked.link],
        ATLAS_ASSISTANT_AGENTS: JSON.stringify([
          {
            project: data.projects[0].id,
            name: "Example builder",
            profileId: "example",
            session: "example",
            port: 4891,
            root: "/example",
            keyEnv: "ATLAS_AGENT_KEY_EXAMPLE",
          },
        ]),
        ATLAS_AGENT_KEY_EXAMPLE: "test-only",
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
    await p.getByText("Connection check", { exact: true }).click();
    await expect(p.locator(".aa-checkup")).toContainText("Configured · off");
    await expect(p.locator(".aa-checkup")).toContainText("matches this workspace");
    await p.getByText("Connection check", { exact: true }).click();
    for (const name of ["Allow paid live calls", "Share selected context", "Save private call"])
      await p.getByLabel(new RegExp(name)).check();
    await p.getByLabel(/Check linked Codex chats locally/).check();
    await p.getByLabel(/Share saved reply excerpts/).check();
    await button("Save preferences").click();
    await expect(button("Talk to Atlas")).toBeVisible();
    assert.equal(await p.evaluate(() => window.mock.opened), 0);
    await button("Talk to Atlas").click();
    await expect(p.locator(".aa-brand")).toContainText("Listening");
    await p.evaluate(() => {
      const reply = (type, item) =>
        window.mock.emit({ type: "response.event", delegation_id: "brief", event: { type, item } });
      reply("response.created");
      reply("response.output_item.done", {
        type: "function_call",
        name: "brief",
        call_id: "read-codex",
        arguments: JSON.stringify({ project: "Studio" }),
      });
      reply("response.completed");
    });
    await expect.poll(() => p.evaluate(() => window.mock.outputs.length)).toBe(2);
    const brief = JSON.parse(await p.evaluate(() => window.mock.outputs[0].item.output));
    assert.equal(brief.codex.recent[0].excerpt, "Navigation is ready for review.");
    assert(!JSON.stringify(brief).includes(linked.link.thread));
    await p.evaluate(() => {
      window.mock.outputs = [];
    });
    await p.keyboard.press("Escape");
    await expect(button("More details")).toBeFocused();
    await p.keyboard.press("Escape");
    assert.equal(await p.evaluate(() => window.mock.stopped), 0);
    await button("Atlas assistant").click();
    await expect(button("End call")).toBeVisible();
    await p.evaluate(() => {
      window.mock.emit({ type: "session.input_transcript.delta", delta: "Open the roadmap." });
      window.mock.emit({ type: "session.output_transcript.delta", delta: "Here is the roadmap." });
      const reply = (type, item) =>
        window.mock.emit({ type: "response.event", delegation_id: "one", event: { type, item } });
      reply("response.created");
      reply("response.output_item.done", {
        type: "function_call",
        name: "present",
        call_id: "view",
        arguments: JSON.stringify({ project: "Studio" }),
      });
      reply("response.completed");
    });
    await expect(p.locator(".aa-chart")).toContainText("Check navigation");
    await expect.poll(() => p.evaluate(() => window.mock.outputs.length)).toBe(2);
    assert.match(await p.evaluate(() => window.mock.outputs[0].item.output), /displayed/);
    await shot("simulated-voice");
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
      await expect.poll(() => p.evaluate(() => window.mock.outputs.length)).toBe(2);
      assert.match(await p.evaluate(() => window.mock.outputs[0].item.output), /displayed/);
    };
    await instruct("sketch", {
      title: "Review loop",
      steps: ["Draft the change", "Check navigation", "Request sign-off", "Release"],
      step: 2,
    });
    const selected = p.locator('.aa-chart li[aria-current="step"]');
    await expect(selected).toHaveText("2Check navigation");
    await expect(p.locator(".aa-chart")).toContainText("Proposed flow");
    await shot("proposed-flow");
    await button("Step 2 · Check navigation").focus();
    await p.keyboard.press("ArrowDown");
    await expect(button("Step 3 · Request sign-off")).toBeFocused();
    await button("More details").click();
    await button("Save view").click();
    await expect(button("Saved")).toBeVisible();
    await expect(selected).toHaveText("3Request sign-off");
    await instruct("present", { title: "Review loop", compare: "Roadmap · Studio", step: 4 });
    await expect(p.locator(".aa-gallery figure")).toHaveCount(2);
    await expect(selected).toHaveText("4Release");
    await shot("compare-flow");
    await p.setViewportSize({ width: 390, height: 844 });
    const dialog = p.getByRole("dialog", { name: "Atlas assistant" });
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await expect(selected).toBeInViewport();
    await shot("compare-phone");
    await instruct("present", { title: "Review loop", step: 1 });
    await expect(selected).toHaveText("1Draft the change");
    await shot("flow-phone");
    await p.setViewportSize({ width: 844, height: 390 });
    await instruct("present", { title: "Review loop", step: 4 });
    await expect(selected).toBeInViewport();
    await shot("flow-landscape");
    await p.setViewportSize({ width: 1440, height: 940 });
    assert.equal(await p.evaluate(() => window.mock.stopped), 0);

    await p.evaluate(() => {
      const reply = (type, item) =>
        window.mock.emit({ type: "response.event", delegation_id: "draft", event: { type, item } });
      reply("response.created");
      reply("response.output_item.done", {
        type: "function_call",
        name: "draft",
        call_id: "request",
        arguments: JSON.stringify({ project: "Studio", prompt: "Check navigation" }),
      });
      reply("response.completed");
    });
    await expect.poll(() => p.evaluate(() => window.mock.outputs.length)).toBe(4);
    await button("Agent work").click();
    await expect(button("Approve & send")).toBeVisible();
    assert.equal((await get(ep("assistant"))).jobs[0].status, "draft");
    await button("Approve & send").click();
    await expect
      .poll(async () => (await get(ep("assistant"))).jobs[0].events.join(" "))
      .toContain("check_navigation started");
    await p.evaluate(() =>
      window.mock.emit({ type: "session.input_transcript.delta", delta: "What should we do next?" }),
    );
    await expect(p.locator(".aa-brand")).toContainText("Listening");
    assert.equal((await get(ep("assistant"))).jobs[0].status, "running");
    await expect(p.locator(".aa-options")).toContainText("Navigation test passed", { timeout: 12000 });
    await expect
      .poll(() =>
        p.evaluate(() =>
          window.mock.outputs.some(
            (e) =>
              e.type === "session.commentary.append" &&
              e.content.includes("completed") &&
              !e.content.includes("Navigation test passed"),
          ),
        ),
      )
      .toBe(true);
    await p.getByLabel("Review note").fill("Confirmed from the test fixture");
    await button("Mark verified").click();
    await expect(p.locator(".aa-options")).toContainText("Verified · Confirmed from the test fixture");
    await button("End call").click();
    await button("Back to conversation").click();
    await expect(button("Talk to Atlas")).toBeVisible();
    assert.equal(await p.evaluate(() => window.mock.stopped), 1);
    const snapshot = await get(ep("assistant"));
    assert.equal(snapshot.usage.calls, 1);
    assert.equal(snapshot.lines.filter((l) => l.call).length, 3);
    assert.equal(snapshot.call, "");
    assert(!JSON.stringify(snapshot).includes("fixture-only"));
    console.log("Simulated WebRTC voice, tools, transcript, focus, hangup passed.");
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("assistant-live-fixture.mjs") } },
);
