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
      // Keep event notifications behind the first upload. The browser has
      // already seen the start response, but no journal event from this call.
      const native = window.fetch.bind(window);
      const gate = new Promise((resolve) => {
        window.mock.release = resolve;
      });
      window.fetch = async (input, init) => {
        const res = await native(input, init);
        if (String(input).includes("/wait/")) await gate;
        return res;
      };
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
    assert.equal(await button("Discuss in call").count(), 0);
    await button("Set up voice").click();
    for (const name of ["Allow paid live calls", "Share selected context", "Save private call"])
      await p.getByLabel(new RegExp(name)).check();
    await button("Save preferences").click();
    await expect(button("Talk to Atlas")).toBeVisible();
    assert.equal(await p.evaluate(() => window.mock.opened), 0);
    await button("Talk to Atlas").click();
    await expect(p.locator(".aa-brand")).toContainText("Listening");
    const api = ep("assistant");
    const outgoing = () => p.evaluate(() => window.mock.outputs);
    const preview = p.getByRole("dialog", { name: "Review before sharing" });
    const review = async () => {
      await button("Discuss in call").click();
      await expect(preview).toBeVisible();
      assert(
        await preview.evaluate(
          (d) =>
            d.scrollWidth <= d.clientWidth + 1 &&
            Math.abs(d.getBoundingClientRect().left + d.getBoundingClientRect().right - window.innerWidth) <
              4,
        ),
      );
    };
    await button("Visual library").click();
    const file = async (name, color) => {
      const data = await p.evaluate((color) => {
        const c = document.createElement("canvas");
        c.width = 390;
        c.height = 844;
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#fcf9f2";
        ctx.fillRect(0, 0, 390, 844);
        ctx.fillStyle = color;
        ctx.font = "bold 27px system-ui";
        ctx.fillText("Today's plan", 30, 90);
        ctx.fillRect(25, 570, 340, 65);
        ctx.fillStyle = "white";
        ctx.fillText("Continue", 130, 612);
        return c.toDataURL();
      }, color);
      await label("Image file").setInputFiles({
        name,
        mimeType: "image/png",
        buffer: Buffer.from(data.split(",")[1], "base64"),
      });
      await expect(p.locator(".aa-photo img")).toHaveAttribute("alt", name);
    };
    await file("Today.png", "#087375");
    await p.evaluate(() => window.mock.release());
    console.log("PASS first upload after call start while journal notifications were delayed.");
    await button("Visual library").click();
    await file("Plan.png", "#134780");
    const clip = p.locator(".aa-photo img").first();
    // The image mounts before onLoad and ResizeObserver establish its final aspect ratio.
    await expect
      .poll(() =>
        clip.evaluate((img) => {
          const rect = img.getBoundingClientRect();
          return (
            img.naturalHeight > 0 &&
            rect.height > 100 &&
            Math.abs(rect.width / rect.height - img.naturalWidth / img.naturalHeight) < 0.002
          );
        }),
      )
      .toBe(true);
    const box = await clip.boundingBox();
    await clip.click({ position: { x: box.width * 0.5, y: box.height * 0.71 } });
    await label("Pin label").fill("Primary action");
    await button("Pin").click();
    await button("Zoom in").click();
    await button("Zoom in").click();
    await label("Compare with").selectOption({ label: "Today.png" });

    await expect
      .poll(() =>
        p.locator(".aa-photo img").evaluateAll((ims) => ims.length === 2 && ims.every((i) => i.naturalWidth)),
      )
      .toBe(true);
    await review();
    await expect(preview.locator("img")).toHaveCount(2);
    await expect(preview).toContainText("Primary action");
    await shot("desktop");
    await p.keyboard.press("Escape");
    await expect(preview).toHaveCount(0);
    await expect(button("Discuss in call")).toBeFocused();
    assert.equal((await outgoing()).length, 0);
    await p.setViewportSize({ width: 390, height: 844 });
    await review();
    const fits = () => preview.evaluate((d) => d.scrollHeight <= d.clientHeight + 1);
    await expect.poll(fits).toBe(true);
    await shot("phone");
    await button("Enlarge previews").first().click();
    await expect(button("Reduce previews").first()).toHaveAttribute("aria-pressed", "true");
    await button("Reduce previews").first().click();
    await button("Cancel").click();
    await p.setViewportSize({ width: 844, height: 390 });
    await review();
    await expect.poll(fits).toBe(true);
    await shot("landscape");
    await button("Cancel").click();
    await p.setViewportSize({ width: 1440, height: 940 });
    await expect.poll(() => clip.evaluate((i) => i.height)).toBeGreaterThan(300);
    await review();
    const images = await preview.locator("img").evaluateAll((ims) => ims.map((e) => e.src));
    assert.equal(images.length, 2);
    assert(images.every((i) => i.startsWith("data:image/jpeg;base64,")));
    assert(images[0] !== images[1]);
    const clipped = await preview
      .locator("img")
      .first()
      .evaluate(async (img) => {
        await img.decode();
        return img.naturalHeight;
      });
    assert(clipped > 10 && clipped < 844);
    await preview.getByRole("textbox").fill("Which action is clearer?");
    await button("Share once").click();
    await expect(preview).toHaveCount(0);
    await expect.poll(async () => (await outgoing()).length).toBe(2);
    const [item, resume] = await outgoing();
    assert.equal(item.type, "response.item.create");
    assert.equal(item.item.role, "user");
    assert.deepEqual(
      item.item.content.filter((c) => c.type === "input_image").map((c) => c.image_url),
      images,
    );
    assert(JSON.stringify(item).includes("Which action is clearer?"));
    assert(!JSON.stringify(item).includes("image/png"));
    assert.equal(resume.type, "response.create");
    const snap = await get(api);
    assert.equal(snap.lines.filter((l) => l.text.includes("Prepared for call")).length, 1);
    assert(!JSON.stringify(snap).includes("data:image"));
    await p.evaluate(
      (event_id) => window.mock.emit({ type: "error", client_event_id: event_id }),
      item.event_id,
    );
    await expect(p.getByText(/OpenAI could not confirm/)).toBeVisible();
    await expect(button("End call")).toBeVisible();
    assert.equal((await outgoing()).length, 2);
    await button("Visual library").click();
    await button("Draw latest roadmap").click();
    await expect(p.locator(".aa-chart")).toContainText("Check navigation");
    await review();
    await expect(preview).toContainText("Check navigation");
    await expect(preview.locator("img")).toHaveCount(0);
    await button("Share once").click();
    await expect.poll(async () => (await outgoing()).length).toBe(4);
    assert(JSON.stringify((await outgoing())[2]).includes("Check navigation"));
    await p.evaluate(() =>
      window.mock.emit({
        type: "response.event",
        delegation_id: "unfinished",
        event: { type: "response.created" },
      }),
    );
    await review();
    await button("Share once").click();
    await expect(preview).toHaveCount(0);
    assert.equal((await outgoing()).length, 4);
    await p.evaluate(() =>
      window.mock.emit({
        type: "response.event",
        delegation_id: "unfinished",
        event: { type: "response.completed" },
      }),
    );
    await button("Visual library").click();
    await file("Plan.png", "#9d3e64");
    const pics = (await get(api)).visuals.filter((v) => v.title === "Plan.png");
    assert.equal(pics.length, 2);
    const callTool = async (name, args) => {
      const key = await p.evaluate(
        ({ name, args }) => {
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
          return key;
        },
        { name, args },
      );
      const answer = async () => (await outgoing()).find((o) => o.item?.call_id === key)?.item?.output;
      await expect.poll(answer).toBeTruthy();
      return JSON.parse(await answer());
    };
    await button("Visual library").click();
    const search = label("Search saved visuals");
    const library = p.getByRole("region", { name: "Saved visuals" });
    const entries = library.locator(".aa-visual-item");
    const checkScreen = async (width, height, name) => {
      await p.setViewportSize({ width, height });
      await library.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await expect
        .poll(() =>
          library.evaluate(
            (el) =>
              el.scrollWidth <= el.clientWidth + 1 &&
              el.closest(".aa-scroll").scrollWidth <= el.closest(".aa-scroll").clientWidth + 1,
          ),
        )
        .toBe(true);
      await shot(name);
    };
    await search.fill("navigation");
    await expect(entries).toHaveCount(1);
    await expect(entries).toContainText("Roadmap");
    await label("Visual type").selectOption("image");
    await expect(entries).toHaveCount(0);
    await search.fill("Primary action");
    await expect(entries).toHaveCount(1);
    await expect(entries).toContainText("Plan.png · v1");
    await search.fill("plan");
    await expect(entries).toHaveCount(2);
    await expect(entries.nth(0)).toContainText("v2");
    await expect(entries.nth(1)).toContainText("v1");
    for (const [w, h, mode] of [
      [1440, 940, "desktop"],
      [320, 640, "small"],
      [390, 844, "phone"],
      [844, 390, "landscape"],
    ])
      await checkScreen(w, h, "search-" + mode);
    await p.setViewportSize({ width: 390, height: 844 });
    const hidden = await callTool("decision", { withView: true, text: "Do not attach a hidden view." });
    assert(hidden.error);
    await button("Compare newest two").click();
    const shown = () => p.locator(".aa-photo img").evaluateAll((els) => els.map((img) => img.dataset.visual));
    await expect.poll(shown).toEqual([pics[1].id, pics[0].id]);
    await shot("version-phone");
    const prior = (await get(api)).revision;
    const matches = await callTool("find_visual", { kind: "image", query: "plan" });
    assert.equal(matches.total, 2);
    assert.deepEqual(
      matches.matches.map((m) => m.pins),
      [[], ["Primary action"]],
    );
    assert(!JSON.stringify(matches).includes(pics[0].id));
    const first = matches.matches[1].reference,
      second = matches.matches[0].reference;
    assert((await callTool("present", { title: "Plan.png" })).error);
    assert((await callTool("present", { reference: "missing" })).error);
    assert.equal((await get(api)).revision, prior);
    await expect.poll(shown).toEqual([pics[1].id, pics[0].id]);
    const result = await callTool("present", {
      reference: first,
      compareReference: second,
      point: "Primary action",
    });
    assert.equal(result.state, "displayed");
    assert.equal(result.imageContentsAvailable, false);
    await expect.poll(shown).toEqual([pics[0].id, pics[1].id]);
    await expect(p.locator(".aa-visual output")).toHaveText("200%");
    const latest = (await get(api)).lines.at(-1);
    assert(latest.originCall && latest.frame.compare === pics[1].id && latest.frame.asset === pics[0].id);
    assert.equal(latest.frame.marks[0].label, "Primary action");
    assert.equal((await outgoing()).filter((o) => o.item?.role === "user").length, 2);
    await expect(button("End call")).toBeVisible();
    assert.equal(await p.evaluate(() => window.mock.opened), 1);
    await p.setViewportSize({ width: 844, height: 390 });
    await shot("version-landscape");
    await p.setViewportSize({ width: 1440, height: 940 });
    await shot("version-desktop");
    console.log(
      "Library text and pin search, type filtering, simulated voice lookup, blocked ambiguous version, same-name comparison and one uninterrupted call passed.",
    );
    const say = await callTool("decision", {
      withView: true,
      text: "Keep the navy action in the first version.",
    });
    assert.equal(say.state, "saved privately with the current view");
    const saved = (await get(api)).lines.at(-1);
    assert.deepEqual(saved.frame, latest.frame);
    assert.equal(saved.originCall, latest.originCall);
    await p.getByText("Save a decision with this view", { exact: true }).click();
    await p.getByPlaceholder("What did you decide?").fill("Revisit contrast next week.");
    await button("Zoom in").click();
    await expect(button("Save decision")).toBeDisabled();
    await button("Use the current view").click();
    await button("Save decision").click();
    await expect(p.getByText("Saved with the view in History and decisions.", { exact: true })).toBeVisible();
    assert.equal((await get(api)).lines.at(-1).frame.zoom, 2.5);
    assert.equal((await outgoing()).filter((o) => o.item?.role === "user").length, 2);
    await shot("visual-decision");
    await button("End call").click();
    await expect(button("Discuss in call")).toHaveCount(0);
    await expect.poll(async () => (await get(api)).call).toBe("");
    assert.equal(await p.evaluate(() => window.mock.stopped), 1);
    await p.goto("about:blank");
    await restart();
    await visit("/#projects/Studio");
    await button("Atlas assistant").click();
    await button("More details").click();
    await button("History and decisions").click();
    await expect(button("Reopen decision view")).toHaveCount(2);
    await p
      .locator("article")
      .filter({ hasText: "Keep the navy action" })
      .getByRole("button", { name: "Reopen decision view", exact: true })
      .click();
    await expect.poll(shown).toEqual([pics[0].id, pics[1].id]);
    await expect(p.locator(".aa-visual output")).toHaveText("200%");
    await p.setViewportSize({ width: 390, height: 844 });
    await shot("decision-reopened");
    await button("Delete visual").click();
    await button("Delete").click();
    await expect.poll(async () => (await get(api)).visuals.some((v) => v.id === pics[0].id)).toBe(false);
    await button("History and decisions").click();
    await expect(p.getByText("Keep the navy action in the first version.", { exact: true })).toBeVisible();
    await expect(button("Reopen decision view")).toHaveCount(0);
    console.log(
      "Explicit typed and spoken decision views, changed-view guard, exact restore across restart and retained decision after deletion passed.",
    );

    console.log(
      "Simulated Live, real browser images, exact crops, paired comparison, approval, focus, recovery and pending turn passed.",
    );
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("assistant-live-fixture.mjs") } },
);
