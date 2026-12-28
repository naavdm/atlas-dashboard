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

    const add = async (title, meta = {}, dueDate = null) => {
      const id = crypto.randomUUID();
      await post(ep("todos"), {
        action: "create",
        expectedRevision: (await get(ep("todos"))).revision,
        requestId: crypto.randomUUID(),
        id,
        title,
        project: "Studio",
        dueDate,
        meta,
      });
      return id;
    };
    const first = await add("Check offline edits", {
      minutes: 25,
      priority: "high",
      description: "Hidden tracker details",
      checklist: [{ title: "Private substep", done: false }],
    });
    const second = await add("Verify saved changes", { depends: [first] });
    const target = await add("Ship private beta", { depends: [second] }, "2025-01-01");
    for (let i = 1; i <= 7; i++) await add("Review screen " + i);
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
    await p.addInitScript({ path: require.resolve("axe-core") });

    const requests = [];
    p.on("request", (r) => {
      if (r.url().includes(api) && r.method() === "POST") requests.push(r.url().split("/").pop());
    });

    await visit("/#projects/Studio");
    await button("Atlas assistant").click();
    const view = p.locator(".aa-project-tasks");
    const ask = async (text) => {
      await label("Message").fill(text);
      await button("Send message").click();
    };
    const baseline = await get(api);
    assert(!baseline.settings.shareTasks);
    assert.equal(baseline.brief.projects[0].tasks.length, 5);
    assert(!baseline.brief.projects[0].tasks.some((t) => t.title === "Ship private beta"));
    await expect(view.locator("summary")).toHaveCount(1);
    assert(!requests.length);
    await ask("What’s blocking Ship beta in Studio?");
    await expect(view).toContainText("Verify saved changes → Check offline edits");
    await expect(view).toContainText("Overdue");
    assert.deepEqual(requests, ["project-tasks"]);
    assert.equal((await get(api)).revision, baseline.revision);
    await expect(view.getByRole("link", { name: /^Open first step/ })).toHaveAttribute(
      "href",
      "#tasks/" + first,
    );
    await expect(view.getByRole("link", { name: /^Open task/ })).toHaveAttribute("href", "#tasks/" + target);
    for (const [width, height, file] of [
      [1440, 940, "desktop"],
      [390, 844, "portrait"],
      [320, 640, "small"],
      [844, 390, "landscape"],
    ]) {
      await p.setViewportSize({ width, height });
      await view.evaluate((el) =>
        (window.innerHeight <= 720 ? el.querySelector("article") : el).scrollIntoView({ block: "start" }),
      );
      await expect
        .poll(() =>
          view.evaluate((el) =>
            [el, el.closest(".aa-scroll")].every((e) => e.scrollWidth <= e.clientWidth + 1),
          ),
        )
        .toBe(true);
      await shot(file);
      assert.deepEqual(
        (await require("./audit.cjs").check(p)).filter((q) => ["serious", "critical"].includes(q.impact)),
        [],
      );
    }
    await p.setViewportSize({ width: 1440, height: 940 });
    await ask("Show blocked tasks");
    await expect(view).toContainText("2 matches");
    await ask("Find task Review");
    await expect(view).toContainText("7 matches");
    await button("Next page").click();
    await expect(view).toContainText("Page 2");
    await add("Review screen 8");
    await view.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(view.getByRole("alert")).toContainText("tracker changed");
    await button("Search again").click();
    await expect(view).toContainText("8 matches");
    await ask("Find task Ship beta");
    await view.getByRole("link", { name: /^Open first step/ }).click();
    await expect.poll(() => p.url().endsWith("#tasks/" + first)).toBe(true);
    await expect(label("Task title")).toHaveValue("Check offline edits");
    await shot("source");
    await p.keyboard.press("Escape");
    await visit("/#projects/Studio");
    await button("Atlas assistant").click();
    const taskRev = (await get(ep("todos"))).revision;
    await button("Set up voice").click();
    for (const name of [
      "Allow paid live calls",
      "Share selected context",
      "Let live voice and approved devices search project tasks",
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

    await button("Talk to Atlas").click();
    await expect(button("End call")).toBeVisible();
    await expect.poll(async () => (await get(api)).call).toBe("connected");
    const previousReads = requests.filter((name) => name === "project-tasks").length;
    const answer = await simulate("project_tasks", { project: "Studio", query: "Ship beta", group: "all" });
    assert.equal(answer.rows[0].first.title, "Check offline edits");
    assert(!JSON.stringify(answer).includes(first));
    assert(!JSON.stringify(answer).includes(second));
    assert.doesNotMatch(JSON.stringify(answer), /Hidden tracker|Private substep|Review screen|external.key/);
    await expect(view).toContainText("Ship private beta");
    await expect(view.getByRole("link")).toHaveCount(0);
    await expect(view).toContainText("1 match");
    assert.equal(requests.filter((name) => name === "project-tasks").length, previousReads);
    await shot("voice");
    await view.locator("summary").click();
    await view.locator("summary").click();
    await expect(view).toContainText("11 matches");
    await button("End call").click();
    await expect(button("Talk to Atlas")).toBeVisible();
    await button("Hands-free mode").click();
    await button("Talk to Atlas").click();
    await expect(p.locator(".aa-drive")).toContainText("Listening");
    const spoken = await simulate("project_tasks", { project: "Studio", group: "blocked" });
    assert.equal(spoken.total, 2);
    await expect(view).toHaveCount(0);
    await expect(p.locator(".aa-drive")).toContainText("Listening");
    await button("End call").click();
    await button("I’m parked").click();
    assert.equal((await get(ep("todos"))).revision, taskRev);
    assert.equal((await get(api)).jobs.length, 0);
    console.log(
      "Task lookup passed. Local project and native task links, stale pages, four layouts, simulated live and hands-free, no task or agent writes.",
    );
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("assistant-live-fixture.mjs") } },
);
