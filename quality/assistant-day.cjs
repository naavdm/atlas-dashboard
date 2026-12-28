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

    // Keep an ordinary working morning on the device, regardless of runner time zone.
    const now = new Date();
    let offset = 9 - now.getUTCHours();
    if (offset < -12) offset += 24;
    const zone = offset === 0 ? "UTC" : "Etc/GMT" + (offset > 0 ? "-" : "+") + Math.abs(offset);
    const day = new Date(+now + offset * 3600000).toISOString().slice(0, 10);
    await p.addInitScript(
      ({ key, timeZone }) =>
        localStorage.setItem(
          "atlas.studio.v1:" + key,
          JSON.stringify({ timeZone, startHour: 9, endHour: 17 }),
        ),
      { key: companyId, timeZone: zone },
    );
    const save = async (title, from, until) => {
      await post(ep("planner"), {
        expectedRevision: (await get(ep("planner"))).revision,
        requestId: crypto.randomUUID(),
        change: {
          action: "events",
          data: {
            id: crypto.randomUUID(),
            day,
            from,
            until,
            title,
            project: "",
            color: "mint",
            location: "Private venue",
            repeat: null,
            ends: null,
          },
        },
      });
    };
    await save("Design review", "10:30", "11:15");
    await post(ep("todos"), {
      action: "create",
      expectedRevision: (await get(ep("todos"))).revision,
      requestId: crypto.randomUUID(),
      id: crypto.randomUUID(),
      title: "Review the release notes",
      project: "Studio",
      dueDate: day,
      meta: { minutes: 15, planned: day },
    });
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
    await visit("/");
    await button("Atlas assistant").click();
    const view = p.locator(".aa-catch"),
      plan = view.locator(".aa-today");
    const ask = async (text) => {
      await label("Message").fill(text);
      await button("Send message").click();
      await expect(view.locator("summary").first()).toBeFocused();
    };
    const baseline = await get(api);
    assert(!baseline.settings.shareDay);
    await expect(view.locator(":scope > div")).toBeHidden();
    await ask("What’s still waiting for my approval?");
    await expect(view).toContainText("No pending reviews");
    await ask("Which projects are out of date?");
    await expect(view.locator(".aa-attention > div").first()).toContainText("Source checks");
    await ask("What needs my attention for Studio?");
    await expect(label("Current project")).toHaveValue(key);
    await expect(view.locator(".aa-attention")).toContainText("Tracker priorities");
    assert.deepEqual(requests, []);
    await ask("What needs me today?");
    await expect(plan).toContainText("Review the release notes");
    await expect(plan).toContainText("Design review");
    await expect(plan).toContainText("Nothing was booked");
    await expect(plan).not.toContainText("Private venue");
    assert.deepEqual(requests, ["day"]);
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

    for (const [w, h, file] of [
      [1440, 940, "day"],
      [390, 844, "day-phone"],
      [320, 640, "day-small"],
      [844, 390, "day-landscape"],
    ])
      await check(w, h, file);
    await p.setViewportSize({ width: 1280, height: 850 });
    await ask("What can I fit in 25 minutes?");
    await expect(plan).toContainText("Next 25 min");
    await expect(plan).toContainText("Design review");
    await plan.getByRole("button", { name: "Rest of today" }).click();
    await expect(plan).toContainText("Review the release notes");
    await save("Launch check", "12:00", "12:30");
    await plan.getByRole("button", { name: "Check again" }).click();
    await expect(plan).toContainText("Launch check");
    assert.deepEqual(requests, ["day", "day", "day", "day"]);
    await view.locator("summary").first().click();
    await expect(plan).toHaveCount(0);
    await view.locator("summary").first().click();
    await view.getByRole("button", { name: "Today", exact: true }).click();
    await expect(plan).toContainText("Review the release notes");
    assert.equal((await get(api)).revision, baseline.revision);
    const taskRev = (await get(ep("todos"))).revision;
    const calendarRev = (await get(ep("planner"))).revision;
    await button("Set up voice").click();
    for (const name of [
      "Allow paid live calls",
      "Share selected context",
      "Let live voice and paired devices",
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

    await button("Hands-free mode").click();
    await button("Talk to Atlas").click();
    await expect(p.locator(".aa-drive")).toContainText("Listening");
    await expect(view).toHaveCount(0);
    const answer = await simulate("day_plan", { project: "Studio", minutes: 180 });
    assert.equal(answer.dayPlan.day, day);
    assert.equal(answer.dayPlan.suggestion.title, "Review the release notes");
    assert.equal(answer.dayPlan.calendar.next[0].title, "Design review");
    assert.doesNotMatch(JSON.stringify(answer), /Private venue/);
    await expect(p.locator(".aa-drive")).toContainText("Listening");
    await button("End call").click();
    await button("I’m parked").click();
    assert.equal((await get(ep("todos"))).revision, taskRev);
    assert.equal((await get(ep("planner"))).revision, calendarRev);
    console.log(
      "Four local chat shortcuts, device hours, a calendar change, on-demand reads, four layouts and a simulated hands-free day plan passed without booking.",
    );
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("assistant-live-fixture.mjs") } },
);
