const { run, assert, expect, scratch } = require("./harness.cjs");
const { sample } = require("./assistant-codex-sample.cjs");
const { readFile, stat } = require("node:fs/promises");
const { join } = require("node:path");
const env = { ATLAS_USER_HOME: scratch, ATLAS_CODEX_LINKS: "1" };
run(
  async ({ p, post, get, ep, root, companyId, restart, visit, button, label, shot }) => {
    const add = async (name, expectedRevision) => {
      const result = await post(ep("projects"), {
        requestId: crypto.randomUUID(),
        expectedRevision,
        previous: null,
        action: "saveProject",
        project: {
          name,
          repository: "",
          cover: null,
          color: "iris",
          release: "Beta",
          target: null,
          milestones: [{ title: "Sign off on design", done: false }],
          links: [],
        },
      });
      return result.projects.find((project) => project.name === name).id;
    };
    const studio = await add("Studio", 0),
      library = await add("Library", 1);
    const first = await sample(scratch, studio);
    const second = await sample(scratch, studio, "Design notes", "Colors approved.");
    const third = await sample(scratch, library, "Catalogue", "Index prepared.");
    const privateChat = await sample(scratch, library, "Excluded chat", "Should never appear");
    const row = ({ link }, name) => ({
      hostId: "local",
      threadId: link.thread,
      threadTitle: link.title,
      cwd: link.cwd,
      projectName: name,
      otherData: "DO_NOT_FORWARD",
    });
    const input = {
      name: "read-targets.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          version: 1,
          executable: "/discard-this",
          targets: [
            row(first, "Studio"),
            { ...row(second, "Studio"), threadTitle: "Earlier notes" },
            row(third, "Library"),
            row(privateChat, "Library"),
            { ...row(first, "Unknown"), threadId: crypto.randomUUID() },
          ],
        }),
      ),
    };
    const file = join(root, "assistant-codex-links.json");
    await restart();
    const api = ep("assistant");
    const config = async () => (await get(api)).config;
    assert.equal((await config()).setup.codexLinks.mode, "open");
    const sent = [];
    p.on("request", (req) => {
      if (req.url().endsWith("/codex/links")) sent.push(req.postData());
    });
    await p.addInitScript({ path: require.resolve("axe-core") });
    const open = async () => {
      await visit("/");
      await button("Atlas assistant").click();
      await button("Agent work").click();
      await p.getByText("Connect saved Codex chats", { exact: true }).click();
    };
    await open();
    const choose = label("Previous Atlas chat list");
    await choose.setInputFiles(input);
    await expect(button("Verify selected (0)")).toBeDisabled();
    await p.getByLabel("Select all 2 chats for Studio").check();
    await p.getByLabel("Catalogue", { exact: true }).check();
    await button("Verify selected (3)").click();
    await expect(
      p.getByText("2 verified · 0 already linked · 1 did not match the desktop index", { exact: true }),
    ).toBeVisible();
    assert.equal(sent.length, 1);
    assert(!sent[0].includes(privateChat.link.thread));
    assert.doesNotMatch(sent[0], /DO_NOT_FORWARD|discard-this|Excluded chat|Unknown/);
    await assert.rejects(stat(file), { code: "ENOENT" });
    const panel = p.locator(".aa-batch");
    const save = button("Save 2 read-only links");
    const dialog = p.getByRole("dialog", { name: "Atlas assistant" });
    for (const [name, width, height] of [
      ["desktop", 1440, 940],
      ["portrait", 390, 844],
      ["landscape", 844, 390],
    ]) {
      await p.setViewportSize({ width, height });
      await save.scrollIntoViewIfNeeded();
      await panel.evaluate((el) => el.scrollIntoView({ block: "start" }));
      assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      assert(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      await shot(name);
    }
    await p.setViewportSize({ width: 1440, height: 940 });
    assert.deepEqual(
      (await require("./audit.cjs").check(p)).filter((v) => ["serious", "critical"].includes(v.impact)),
      [],
    );
    await save.click();
    await expect(panel).toContainText("Read-only links saved");
    assert.equal(sent.length, 2);
    assert.deepEqual(Object.keys(JSON.parse(sent[1])).sort(), ["ticket", "type"]);
    const disk = JSON.parse(await readFile(file, "utf8"));
    assert.deepEqual(disk, { version: 1, workspace: companyId, links: [first.link, third.link] });
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.deepEqual((await config()).destinations, []);
    await post(api + "/codex", { project: studio }, 409);
    await post(api + "/codex/links", JSON.parse(sent[1]), 409);
    await p.goto("about:blank");
    env.ATLAS_CODEX_LINKS = "0";
    await restart();
    assert.equal((await config()).setup.codexLinks.mode, "closed");
    await post(api + "/codex/links", JSON.parse(sent[0]), 403);
    await open();
    await expect(choose).toHaveCount(0);
    await expect(panel).toContainText("2 imported");
    await button("Back to conversation").click();
    await button("Set up voice").click();
    await p.getByLabel(/Check linked Codex chats locally/).check();
    await expect(p.getByLabel(/Share saved reply excerpts/)).not.toBeChecked();
    await button("Save preferences").click();
    await label("Message").fill("What's new on Studio?");
    await button("Send message").click();
    const source = p.getByRole("region", { name: "Saved Codex replies" });
    await expect(source).toContainText("Navigation is ready for review.");
    await expect(source.locator("summary")).toHaveCount(1);
    await expect(source.locator("a").first()).toHaveAttribute("href", "codex://threads/" + first.link.thread);
    await button("Agent work").click();
    await label("Current project").selectOption(library);
    await expect(source).toContainText("Index prepared.");
    await expect(source.locator("summary")).toHaveCount(1);
    await expect(source).not.toContainText("Should never appear");
    console.log(
      "Verified host-only selection, two projects, rejection, restart, scoped replies, privacy and layout.",
    );
  },
  { env },
);
