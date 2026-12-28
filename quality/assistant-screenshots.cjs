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

    await button("Visual library").click();
    const folder = p.locator(".aa-folder");
    await folder.locator("summary").click();
    await button("Create folder for Studio").click();
    await expect(folder.locator("code")).toContainText("~/.atlas-visuals/");
    const key = (await folder.locator("code").innerText()).split("/").at(-1);
    assert.match(key, /^[a-f0-9-]{36}$/);
    const dir = join(scratch, ".atlas-visuals", key);
    await p.setViewportSize({ width: 390, height: 844 });
    const fit = async () =>
      await expect
        .poll(() =>
          p
            .locator(".aa-scroll")
            .first()
            .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        )
        .toBe(true);
    await fit();
    await folder.evaluate((e) => e.scrollIntoView({ block: "start" }));
    await shot("folder");
    await button("Check folder").click();
    await expect(folder).toContainText("Last checked");
    await button("Back to conversation").click();
    const save = async (second) => {
      const bytes = await p.evaluate((version) => {
        const c = document.createElement("canvas");
        c.width = 780;
        c.height = 460;
        const x = c.getContext("2d");
        x.fillStyle = version ? "#edf4ee" : "#f1f1f5";
        x.fillRect(0, 0, c.width, c.height);
        x.fillStyle = "#22393b";
        x.font = "bold 22px sans-serif";
        x.fillText("STUDIO   /   SHOP", 60, 64);
        x.font = "bold 55px sans-serif";
        x.fillText(version ? "Review order" : "Checkout", 60, 164);
        x.font = "29px sans-serif";
        x.fillText("Field journal    × 1", 60, 238);
        x.fillText("$24", 641, 238);
        x.fillStyle = version ? "#14594c" : "#283447";
        x.fillRect(60, 300, version ? 655 : 250, 88);
        x.fillStyle = "#fff";
        x.font = "bold 29px sans-serif";
        x.fillText(version ? "Confirm order   →" : "Continue", 96, 355);
        return c.toDataURL("image/png").split(",")[1];
      }, second);
      await writeFile(join(dir, "Checkout.png"), Buffer.from(bytes, "base64"), { mode: 0o600 });
    };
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
    const shown = () => p.locator(".aa-photo img").evaluateAll((els) => els.map((img) => img.dataset.visual));

    const count = async () => (await get(api)).visuals.length;
    await save(false);
    await expect.poll(count).toBe(1);
    const one = await get(api);
    assert.equal(one.visuals[0].project, data.projects[0].id);
    assert(!one.lines.some((l) => l.frame));
    const find = () => callTool("find_visual", { kind: "image", query: "checkout" });
    const found = await find();
    assert.equal(found.total, 1);
    const result = await callTool("present", { reference: found.matches[0].reference });
    assert.equal(result.state, "displayed");
    assert.equal(result.imageContentsAvailable, false);
    await expect.poll(shown).toEqual([one.visuals[0].id]);
    await save(true);
    await expect.poll(count).toBe(2);
    const two = await get(api);
    assert.equal(two.call, one.call);
    assert.equal(two.lines.at(-1).frame.asset, one.visuals[0].id);
    await expect.poll(shown).toEqual([one.visuals[0].id]);
    const next = await find();
    assert.equal(next.total, 2);
    const compare = await callTool("present", {
      reference: next.matches[0].reference,
      compareReference: next.matches[1].reference,
    });
    assert.equal(compare.state, "displayed");
    assert.equal(compare.imageContentsAvailable, false);
    const images = two.visuals.map((v) => v.id).reverse();
    await expect.poll(shown).toEqual(images);
    const sent = JSON.stringify(await outgoing());
    for (const privateText of [key, scratch, "input_image", "data:image", ...images])
      assert(!sent.includes(privateText));
    for (const [width, height, name] of [
      [390, 844, "portrait"],
      [844, 390, "landscape"],
      [1440, 940, "desktop"],
    ]) {
      await p.setViewportSize({ width, height });
      await expect.poll(shown).toEqual(images);
      await fit();
      await expect
        .poll(() =>
          p.locator(".aa-photo img").evaluateAll((els) => els.every((img) => img.naturalWidth === 780)),
        )
        .toBe(true);
      // ResizeObserver measures the new frames after the viewport changes.
      // Wait for both images to fit before checking the orientation and saving.
      await expect
        .poll(() =>
          p.locator(".aa-photo img").evaluateAll((els, portrait) => {
            if (els.length !== 2) return false;
            const [a, b] = els.map((img) => img.getBoundingClientRect());
            const fits = els.every((img) => {
              const x = img.getBoundingClientRect();
              const f = img.closest(".aa-photo").getBoundingClientRect();
              return (
                x.width > 0 &&
                x.height > 0 &&
                x.left >= f.left - 1 &&
                x.right <= f.right + 1 &&
                x.top >= f.top - 1 &&
                x.bottom <= f.bottom + 1
              );
            });
            return fits && (portrait ? a.bottom <= b.top && a.width > 240 : a.right <= b.left);
          }, name === "portrait"),
        )
        .toBe(true);
      assert.equal(await p.locator(".aa-photo i").count(), 0);
      await shot(name);
    }
    await p.locator(".aa-photo img").first().click();
    await expect(p.locator(".aa-photo i")).toHaveCount(1);
    await button("Reset zoom").click();
    await expect(p.locator(".aa-photo i")).toHaveCount(0);
    await button("End call").click();
    await expect.poll(async () => (await get(api)).call).toBe("");
    assert.equal(await p.evaluate(() => window.mock.stopped), 1);
    await p.goto("about:blank");
    await restart();
    await visit("/#projects/Studio");
    await button("Atlas assistant").click();
    await button("More details").click();
    await button("Visual library").click();
    await folder.locator("summary").click();
    await expect(folder).toContainText("2 of 32 saved");
    await button("Disconnect folder").click();
    await button("Confirm disconnect").click();
    await expect(folder).toContainText("Disconnected");
    await save(false);
    await p.goto("about:blank");
    await restart();
    await visit("/#projects/Studio");
    await button("Atlas assistant").click();
    const reopened = await get(api);
    assert.deepEqual(reopened.config.setup.screenshotFolders, []);
    assert.deepEqual(reopened.visuals, two.visuals);
    assert(reopened.lines.some((l) => l.frame?.asset === images[0] && l.frame.compare === images[1]));
    console.log(
      "PASS private screenshot folder, two versions during one simulated call, phone rotation, restart and disconnect.",
    );
  },
  { env: { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("assistant-live-fixture.mjs") } },
);
