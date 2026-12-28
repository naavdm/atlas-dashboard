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

    const call = {
      id: crypto.randomUUID(),
      coverage: "partial",
      revision: 4,
      startedAt: "2026-03-19T13:40:00Z",
      retainedLines: 15,
    };
    const messages = [
      "Let’s keep the calendar simple.",
      "Should we start with a week view?",
      "A second idea can wait until May.",
      "Let’s test the phone layout first.",
      "The visual should focus on the next decision.",
      "I can help with that.",
      "Check the agenda layout.",
      "Which screen should we review?",
      "Save the price discussion for later.",
      "Let's check that later.",
      "Keep navigation easy to find.",
      "Would you like to keep these together?",
      "Focus on the booking flow.",
      "Review the checkout on mobile.",
      "The checkout needs a larger confirmation button.",
    ];
    const part = (n, fromChar = 0, toChar = Array.from(messages[n]).length) => ({
      line: n,
      role: n % 2 ? "assistant" : "user",
      delta: Array.from(messages[n]).slice(fromChar, toChar).join(""),
      startMs: n * 2000,
      endMs: n * 2000 + 1900,
      totalChars: Array.from(messages[n]).length,
      fromChar,
      toChar,
    });
    const page = (...lines) => ({
      call,
      lines,
      source: "private-atlas-call-history",
      historicalDialogueOnly: true,
      nextCursor: "do-not-save",
      sourceUrl: "https://example.invalid/never-fetch",
    });
    const pages = [
      page(part(12, 10), part(13), part(14)),
      page(part(6), part(7), part(8), part(9), part(10), part(11), part(12, 0, 10)),
      page(...messages.slice(0, 6).map((_, i) => part(i))),
    ];
    const choose = (raw) =>
      label("Previous call JSON").setInputFiles(
        raw.map((data, i) => ({
          name: "history-" + i + ".json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(data)),
        })),
      );
    const writes = [];
    const outside = [];
    p.on("request", (r) => {
      if (r.url().includes("example.invalid")) outside.push(r.url());
      if (r.url().endsWith(api) && r.method() === "POST" && r.postDataJSON().command?.type === "archiveCall")
        writes.push(r.postDataJSON().command);
    });
    const check = async (selector, w, h, name) => {
      await p.setViewportSize({ width: w, height: h });
      const box = p.locator(selector);
      await box.scrollIntoViewIfNeeded();
      await expect
        .poll(() =>
          box.evaluate(
            (el) =>
              el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1,
          ),
        )
        .toBe(true);
      await shot(name);
      const issues = (await require("./audit.cjs").check(p)).filter((q) =>
        ["serious", "critical"].includes(q.impact),
      );
      assert.deepEqual(issues, []);
    };
    await button("History and decisions").click();
    const area = p.locator(".aa-import");
    await area.locator("summary").click();
    await choose([pages[0], { ...pages[1], call: { ...call, id: crypto.randomUUID() } }]);
    await expect(area).toContainText("one call and one revision");
    await choose([pages[0]]);
    await expect(area).toContainText("1 incomplete and 12 missing");
    assert.equal(await area.getByRole("checkbox").count(), 2);
    await choose([...pages, pages[2]]);
    await expect(area).toContainText("15 of 15");
    await area.getByRole("button", { name: "Next", exact: true }).click();
    await expect(area).toContainText(messages[12]);
    await area.getByLabel(/larger confirmation/).check();
    await label("Find words in this call").fill("checkout");
    await expect(area.getByRole("checkbox")).toHaveCount(2);
    await area.getByLabel(/checkout on mobile/).check();
    await button("Review selection").click();
    await expect(button("Save selected speech (2)")).toBeEnabled();
    await check(".aa-import", 1440, 940, "archive-review");
    await check(".aa-import", 320, 640, "archive-small");
    await check(".aa-import", 390, 844, "archive-phone");
    assert.equal(writes.length + outside.length, 0);
    await button("Save selected speech (2)").click();
    await expect(area).toContainText("Reviewed speech saved");
    assert.equal(writes.length, 1);
    assert.deepEqual(
      writes[0].review.lines.map((l) => l.delta),
      messages.slice(-2),
    );
    assert(!JSON.stringify(writes).includes("example.invalid"));
    assert(!(await post(api + "/history/calls", { project: key })).items.length);
    const query = () => post(api + "/history/calls", { project: key, imported: true });
    const pageA = await query();
    assert.equal(pageA.items.length, 1);
    assert.equal(pageA.items[0].count, 2);
    await p.goto("about:blank");
    await restart();
    await visit("/#projects/Studio");
    await button("Atlas assistant").click();
    await button("More details").click();
    await button("History and decisions").click();
    const cards = p.locator(".aa-calls");
    await cards.locator("summary").first().click();
    await button("Imported calls").click();
    await cards.locator(".aa-call-card > summary").click();
    await expect(cards).toContainText("Kept 2 of 15");
    await expect(cards).toContainText(messages[13]);
    await check(".aa-call-card", 844, 390, "archive-landscape");
    await check(".aa-call-card", 390, 844, "archive-continue");
    await button("Show in history").click();
    await expect(p.locator('.aa [role="log"] article[aria-current="true"]')).toContainText(messages[14]);
    await button("Back to results").click();
    await button("Use for next call").click();
    await expect(button("Clear call selection")).toBeVisible();
    assert.equal(await p.evaluate(() => window.mock.opened), 0);
    const starts = [];
    p.on("request", (r) => {
      if (r.url().endsWith(api + "/call") && r.method() === "POST" && r.postDataJSON().type === "start")
        starts.push(r.postDataJSON());
    });
    await button("Talk to Atlas").click();
    await expect(p.locator(".aa-brand")).toContainText("Listening");
    assert.equal(starts.length, 1);
    assert.equal(starts[0].resume.anchor, pageA.items[0].anchor);
    await button("End call").click();
    await expect.poll(async () => (await get(api)).call).toBe("");
    assert.equal((await get(api)).jobs.length + outside.length, 0);
    assert.equal(await p.evaluate(() => window.mock.stopped), 1);
    console.log(
      "Private page review, split text, mobile, selection, restart, source history and simulated call continuation passed.",
    );
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("assistant-live-fixture.mjs") } },
);
