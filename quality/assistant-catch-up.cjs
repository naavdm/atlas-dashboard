// Isolated synthetic media and provider. No audio or live account.
const { run, assert, expect, preload, scratch } = require("./harness.cjs");
const { sample, events } = require("./assistant-codex-sample.cjs");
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
      milestones: [{ title: "Check navigation", done: false, date: "2025-01-01" }],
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
    const desktop = await sample(scratch, key, "Responsive header", "Earlier response");
    await writeFile(
      join(root, "assistant-providers.json"),
      JSON.stringify({
        ATLAS_ASSISTANT_WORKSPACE: companyId,
        ATLAS_ASSISTANT_CODEX: [desktop.link],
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
    await p.addInitScript({ path: require.resolve("axe-core") });
    await visit("/#projects/Studio");
    await button("Atlas assistant").click();
    await button("Set up voice").click();
    for (const name of [
      "Allow paid live calls",
      "Share selected context",
      "Let live voice search older history",
      "Save private call",
      "Check linked Codex chats locally",
      "Share saved reply excerpts",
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
    const prepare = async (command, id = crypto.randomUUID()) => {
      const revision = (await get(api)).revision;
      await post(api, { id, revision, command });
      return id;
    };
    const studio = { project: key, name: "Studio" };
    const workId = await prepare({
      type: "draft",
      project: key,
      minutes: 20,
      prompt: "Private launch draft",
    });
    await prepare({ type: "proposeTask", ...studio, title: "Check launch graphics", dueDate: null });
    await prepare({ type: "proposeFocus", ...studio, choice: "main" });
    const thread = crypto.randomUUID();
    for (const days of [3, 2]) {
      const observed = Date.now() - days * 86400000;
      await prepare({
        type: "saveReferences",
        ...studio,
        source: "studio",
        observed,
        chats: [{ thread, title: "Original discussion", updated: observed - 100 }],
      });
    }
    await expect.poll(async () => (await get(api)).jobs.length).toBe(1);
    // Refresh from the same authoritative book before the initial offer.
    await button("Close assistant").click();
    await button("Atlas assistant").click();
    await button("More details").click();
    await expect(p.locator(".aa-catch summary").first()).toContainText("4 to review");
    await button("Talk to Atlas").click();
    await expect(p.locator(".aa-brand")).toContainText("Listening");
    await p.evaluate(() =>
      window.mock.emit({ type: "session.input_transcript.delta", delta: "Pick this up tomorrow." }),
    );
    await button("End call").click();
    await expect(button("Talk to Atlas")).toBeVisible();
    const previous = (await get(api)).lastSpeech;
    assert(previous);
    await button("Update tracker & tasks").click();
    await label("What changed?").fill("Mobile navigation passed review");
    await label("Next step").fill("Confirm the launch date");
    await label("Create a project task for this step").check();
    await button("Save check-in").click();
    await expect
      .poll(async () => (await get(api)).brief.projects[0].last?.update)
      .toBe("Mobile navigation passed review");
    await expect.poll(() => Math.floor(Date.now() / 1000) * 1000 > previous).toBe(true);
    await writeFile(
      desktop.log,
      events(desktop.link.thread, "Private full response", Math.floor(Date.now() / 1000)),
    );
    await p.goto("about:blank");
    await restart();
    await expect.poll(async () => (await get(api)).desktopActivity?.[0].state).toBe("saved");
    const startState = await get(api);
    const outgoing = [];
    p.on("request", (r) => {
      if (!r.url().includes(api) || r.method() !== "POST") return;
      outgoing.push(r.postDataJSON()?.type ?? r.postDataJSON()?.command?.type ?? r.url());
    });
    await visit("/");
    await button("Atlas assistant").click();
    await button("More details").click();
    await expect(label("Current project")).toHaveValue("");
    const view = p.locator(".aa-catch");
    await expect(view.locator(":scope > div")).toBeHidden();
    await label("Message").fill("What changed since we last spoke?");
    await button("Send message").click();
    await expect(view.locator("summary").first()).toBeFocused();
    for (const text of [
      "Mobile navigation passed review",
      "1 task added",
      "Responsive header",
      "Since your last saved call",
      "Review first",
    ])
      await expect(view).toContainText(text);
    await expect(view).not.toContainText("Private full response");
    assert.equal((await get(api)).revision, startState.revision);
    assert.deepEqual(outgoing, []);
    const check = async (width, height, name) => {
      await p.setViewportSize({ width, height });
      await view.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await expect
        .poll(() =>
          view.evaluate(
            (el) =>
              el.scrollWidth <= el.clientWidth + 1 &&
              el.closest(".aa-scroll").scrollWidth <= el.closest(".aa-scroll").clientWidth + 1,
          ),
        )
        .toBe(true);
      await shot(name);
      if (width !== 320) {
        const issues = (await require("./audit.cjs").check(p)).filter((v) =>
          ["serious", "critical"].includes(v.impact),
        );
        assert.deepEqual(issues, []);
      }
    };
    await check(1440, 940, "catch-up");
    await check(390, 844, "catch-up-phone");
    await check(320, 640, "catch-up-small");
    await check(844, 390, "catch-up-landscape");
    const ask = async (query = "What needs me?") => {
      await label("Message").fill(query);
      await button("Send message").click();
      await expect(view.locator(".aa-attention")).toBeVisible();
    };
    await ask();
    await expect(view).toContainText("Tracker priorities");
    await expect(view).toContainText("Review the milestone");
    await expect(view).toContainText("Check navigation");
    await expect(view).toContainText("Unsent work draft");
    await expect(view).toContainText("Check launch graphics");
    await expect(view).toContainText("Proposed change");
    await expect(view).toContainText("1 imported date");
    await expect(view).not.toContainText("Private launch draft");
    const reviews = view.locator(".aa-attention");
    await reviews.locator("summary").filter({ hasText: "Studio" }).click();
    await expect(reviews.getByText("Snapshot over a day old", { exact: false })).toBeVisible();
    for (const [w, h, label] of [
      [1440, 940, "desktop"],
      [390, 844, "phone"],
      [320, 640, "small"],
      [844, 390, "landscape"],
    ])
      await check(w, h, "attention-" + label);
    await p.setViewportSize({ width: 1280, height: 850 });
    assert.equal((await get(api)).revision, startState.revision);
    assert.deepEqual(outgoing, []);
    const jump = async (name, id) => {
      await reviews.getByRole("button", { name, exact: true }).click();
      const item = p.locator('[data-atlas-review="' + id + '"]');
      await expect(item).toBeVisible();
      await expect(item).toBeFocused();
      return item;
    };
    await jump("View task draft", "task-" + startState.followUps[0].id);
    await jump("View project change", "focus-" + startState.focusChanges[0].id);
    await reviews.getByRole("button", { name: "Show 1 more" }).click();
    await jump("View saved reference", "reference-" + thread);
    await button("Conversation").click();
    await ask("What is waiting for me?");
    const card = await jump("View work", "job-" + workId);
    await expect(card).toContainText("Private launch draft");
    await expect(card).toContainText("Approve & send");
    assert.equal((await get(api)).revision, startState.revision);
    assert.deepEqual(outgoing, []);
    await button("Conversation").click();
    await label("Message").fill("Catch up");
    await button("Send message").click();
    await button("Focus on Studio").click();
    await expect(label("Current project")).toHaveValue(key);
    await label("Message").fill("Another thought");
    await button("Hands-free mode").click();
    await button("Talk to Atlas").click();
    await expect(p.locator(".aa-drive")).toContainText("Listening");
    await expect(view).toHaveCount(0);
    const answer = await simulate("catch_up", {});
    assert.equal(answer.since, new Date(previous).toISOString());
    assert.equal(answer.highlights[0].name, "Studio");
    assert.match(JSON.stringify(answer), /Responsive header/);
    assert.match(JSON.stringify(answer), /Mobile navigation passed review/);
    assert(!JSON.stringify(answer).includes("Private full response"));
    assert((await simulate("catch_up", { project: "Other" })).error);
    const review = await simulate("needs_attention", { project: "Studio" });
    assert.equal(review.openReviews, 3);
    assert.equal(review.trackerPriorities[0].reason, "Past due");
    assert.equal(review.trackerPriorities[0].due, "2025-01-01");
    assert.equal(answer.reviewsAcrossCalls, 3);
    assert.equal(review.sources.checked, 1);
    assert.equal(review.sources.snapshots, 0);
    assert.equal(review.reviews.length, 3);
    assert(
      !JSON.stringify(review).match(
        /Private launch draft|Check launch graphics|Original discussion|Private full response/,
      ),
    );
    assert.equal((await get(api)).jobs[0].status, "draft");
    assert((await simulate("needs_attention", { project: "Studio", approve: true })).error);
    await expect(view).toHaveCount(0);
    assert.deepEqual(
      outgoing.filter((t) => !["start", "beat"].includes(t)),
      [],
    );
    await button("End call").click();
    await button("I’m parked").click();
    await expect(label("Message")).toHaveValue("Another thought");
    await label("Message").fill("Catch up");
    await button("Send message").click();
    await view.getByRole("button", { name: "Review agent work" }).click();
    await expect(p.getByRole("region", { name: "Saved Codex replies" })).toContainText(
      "Private full response",
    );
    console.log(
      "Earlier reviews restored after restart, four exact review links, dated gaps, no writes, and scoped simulated hands-free response passed.",
    );
    console.log(
      "Catch-up after restart, live tracker check-in, cached evidence, no chat reads before review, simulated hands-free voice and four viewport sizes passed.",
    );
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("assistant-live-fixture.mjs") } },
);
