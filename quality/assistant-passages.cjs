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
    const doc = async (title, contents) => {
      await label("Message action").selectOption("document");
      await label("Title").fill(title);
      await label("Message").fill(contents);
      await button("Send message").click();
      await expect(p.locator(".aa-paper")).toHaveAttribute("aria-label", title);
    };
    const chapters = Array.from(
      { length: 110 },
      (_, i) =>
        i +
        1 +
        "  /  Design review\nTest the welcome screen with a returning reader. Make the primary action easy to reach.\n\n",
    ).join("");
    const prefix = "Unrelated private introduction\nLaunch window under discussion\n" + chapters;
    const suffix =
      "\n\nNext step\nCheck the first release with two teams before opening access.\n\n" +
      chapters.slice(0, 700);
    await doc(
      "Studio brief · March",
      prefix + "Pilot release\nLaunch window moved to 18 May for mobile testing." + suffix,
    );
    await button("Back to conversation").click();
    await doc(
      "Studio brief · April",
      prefix + "Pilot release\nLaunch window confirmed for 25 May after testing." + suffix,
    );
    const show = (phrase, occurrence) =>
      callTool("present", {
        title: "Studio brief · April",
        compare: "Studio brief · March",
        passage: phrase,
        occurrence,
      });
    const missing = await show("Missing phrase", 1);
    assert.equal(missing.state, "displayed");
    await expect(p.locator(".aa-find small")).toHaveText(["A · No match", "B · No match"]);
    await button("Discuss in call").click();
    await expect(preview).toHaveCount(0);
    await expect(p.locator(".aa-discuss")).toContainText("No matching passage");
    const result = await show("launch window", 2);
    assert.deepEqual(result, missing);
    const marks = p.locator(".aa-paper mark");
    const status = p.locator(".aa-find small");
    await expect(marks).toHaveText(["Launch window", "Launch window"]);
    await expect(status).toHaveText(["A · 2 of 2", "B · 2 of 2"]);
    const field = label("Find in document");
    await expect(field).toHaveValue("Launch window");
    await button("Previous match B").click();
    await expect(status).toHaveText(["A · 2 of 2", "B · 1 of 2"]);
    await button("Next match B").click();
    await field.fill("confirmed");
    await expect(status).toHaveText(["A · 1 of 1", "B · No match"]);
    await button("Discuss in call").click();
    await expect(preview).toHaveCount(0);
    await field.press("Escape");
    await expect(marks).toHaveCount(0);
    await field.fill("launch window");
    await field.press("Enter");
    await button("Next match B").click();
    await expect(status).toHaveText(["A · 2 of 2", "B · 2 of 2"]);
    assert(!JSON.stringify(await outgoing()).includes("May"));
    const centered = () =>
      marks.evaluateAll(
        (rows) =>
          rows.length === 2 &&
          rows.every((row) => {
            const r = row.getBoundingClientRect(),
              box = row.closest(".aa-paper").getBoundingClientRect();
            return (
              r.top >= box.top &&
              r.bottom <= box.bottom &&
              Math.abs((r.top + r.bottom - box.top - box.bottom) / 2) < 12
            );
          }),
      );
    const layout = async (width, height, name) => {
      await p.setViewportSize({ width, height });
      await expect.poll(centered).toBe(true);
      await expect
        .poll(() => p.locator(".aa-visual").evaluate((box) => box.scrollWidth <= box.clientWidth + 1))
        .toBe(true);
      await p.locator(".aa-gallery").evaluate((el) => el.scrollIntoView({ block: "center" }));
      await shot(name);
    };
    await layout(1440, 940, "desktop");
    await layout(390, 844, "portrait");
    await layout(844, 390, "landscape");
    await p.setViewportSize({ width: 1440, height: 940 });
    await button("Zoom in").click();
    await expect.poll(centered).toBe(true);
    await review();
    await expect(preview).toContainText("25 May");
    await expect(preview).toContainText("18 May");
    await expect(preview).not.toContainText("Unrelated");
    await expect(preview).not.toContainText("Next step");
    await p.keyboard.press("Escape");
    await expect(button("Discuss in call")).toBeFocused();
    assert(!JSON.stringify(await outgoing()).includes("25 May"));
    await review();
    await preview.getByRole("textbox").fill("What changed for the pilot?");
    await shot("review");
    await button("Share once").click();
    const shared = async () => (await outgoing()).filter((o) => o.item?.role === "user");
    await expect.poll(async () => (await shared()).length).toBe(1);
    const payload = JSON.stringify(await shared());
    for (const word of ["25 May", "18 May", "What changed for the pilot?"]) assert(payload.includes(word));
    for (const word of ["Unrelated", "Next step", "under discussion", "Design review"])
      assert(!payload.includes(word));
    await p.getByText("Save a decision with this view", { exact: true }).click();
    await p.getByPlaceholder("What did you decide?").fill("Use the later pilot date.");
    await button("Save decision").click();
    await expect(p.getByText("Saved with the view in History and decisions.", { exact: true })).toBeVisible();
    const line = (await get(api)).lines.at(-1);
    assert(line.frame.passage.start > 9000 && line.frame.comparePassage.start > 9000);
    await button("End call").click();
    await expect.poll(async () => (await get(api)).call).toBe("");
    assert.equal((await shared()).length, 1);
    await p.goto("about:blank");
    await restart();
    await visit("/#projects/Studio");
    await button("Atlas assistant").click();
    await button("More details").click();
    await button("History and decisions").click();
    await button("Reopen decision view").click();
    await expect(p.locator(".aa-visual output")).toHaveText("150%");
    await expect(status).toHaveText(["A · 2 of 2", "B · 2 of 2"]);
    await expect.poll(centered).toBe(true);
    await shot("reopened");
    await label("Compare with").selectOption("");
    await expect(marks).toHaveCount(1);
    await button("Save view").click();
    await expect(button("Saved")).toBeVisible();
    assert(!(await get(api)).lines.at(-1).frame.comparePassage);
    console.log("Document passages passed.");
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("assistant-live-fixture.mjs") } },
);
