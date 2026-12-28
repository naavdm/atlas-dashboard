const { run, assert, expect, scratch } = require("./harness.cjs");
const { sample, events } = require("./assistant-codex-sample.cjs");
const { writeFile, appendFile, readFile } = require("node:fs/promises");
const { join } = require("node:path");
run(
  async ({ p, post, get, ep, root, companyId, restart, visit, button, label, shot, ready }) => {
    const result = await post(ep("projects"), {
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      previous: null,
      action: "saveProject",
      project: {
        name: "Studio",
        repository: "",
        cover: null,
        color: "iris",
        release: "Beta",
        target: null,
        milestones: [{ title: "Sign off on design", done: false }],
        links: [],
      },
    });
    const project = result.projects[0].id;
    const { link, log } = await sample(scratch, project);
    const second = await sample(scratch, project, "Design system", "Colors approved.", 1735690190);
    await sample(scratch, project, "Unlisted third chat", "Do not expose");
    await writeFile(
      join(root, "assistant-providers.json"),
      JSON.stringify({ ATLAS_ASSISTANT_WORKSPACE: companyId, ATLAS_ASSISTANT_CODEX: [link, second.link] }),
      { mode: 0o600 },
    );
    await restart();
    const api = ep("assistant");
    await post(api + "/codex", { project }, 409);
    await post(api + "/codex", { project, thread: link.thread }, 400);
    await p.addInitScript({ path: require.resolve("axe-core") });
    await visit("/");
    await button("Atlas assistant").click();
    await button("Set up voice").click();
    await p.getByLabel(/Check linked Codex chats locally/).check();
    await expect(p.getByLabel(/Share saved reply excerpts/)).toBeDisabled();
    await button("Save preferences").click();
    await label("Message").fill("What's new on Studio?");
    await button("Send message").click();
    await expect(label("Current project")).toHaveValue(project);
    const source = p.getByRole("region", { name: "Saved Codex replies" });
    await expect(source).toContainText("Navigation is ready for review.");
    await expect(source).toContainText("Command · completed");
    await expect(source.locator("summary")).toHaveCount(2);
    await expect(source).not.toContainText("Unlisted third chat");
    await expect(source.locator("a").first()).toHaveAttribute("href", "codex://threads/" + link.thread);
    await source.getByText("Design system", { exact: true }).click();
    await expect(source.getByText("Colors approved.")).toBeVisible();
    await shot("codex-linked");
    const problems = await require("./audit.cjs").check(p);
    assert.deepEqual(
      problems.filter((v) => ["serious", "critical"].includes(v.impact)),
      [],
    );
    await p.setViewportSize({ width: 390, height: 844 });
    const dialog = p.getByRole("dialog", { name: "Atlas assistant" });
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await appendFile(log, events(link.thread, "Latest review confirmed.", 1735690400));
    await button("Check linked chats again").click();
    await expect(source).toContainText("Latest review confirmed.");
    await expect(source).not.toContainText("Navigation is ready");
    await expect(source.getByText("Latest review confirmed.", { exact: true })).toBeInViewport();
    await shot("codex-updated");
    await appendFile(log, JSON.stringify({ type: "event_msg", payload: { type: "task_started" } }) + "\n");
    await button("Check linked chats again").click();
    await expect(source).toContainText("No confirmed final reply");
    await expect(source).not.toContainText("Latest review confirmed.");
    await button("Close assistant").click();
    await restart();
    await p.reload();
    await ready();
    await button("Atlas assistant").click();
    await button("Agent work").click();
    await label("Current project").selectOption(project);
    await expect(source).toContainText("Design review");
    await p.getByText("Prepare Codex links for Studio", { exact: true }).click();
    const extra = crypto.randomUUID();
    await label("Previous Atlas read targets").setInputFiles({
      name: "targets.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          version: 1,
          desktopHome: "/secret-profile",
          executable: "/old",
          targets: [
            {
              threadId: extra,
              threadTitle: "Earlier design",
              hostId: "local",
              projectName: "Studio",
              cwd: "/demo/studio",
            },
            {
              threadId: crypto.randomUUID(),
              threadTitle: "Ignore this",
              hostId: "local",
              projectName: "Other",
              cwd: "/demo/elsewhere",
            },
          ],
        }),
      ),
    });
    await p.getByLabel(/Earlier design/).check();
    const preview = p.getByRole("textbox", { name: "Private setup preview", exact: true });
    const planned = JSON.parse(await preview.inputValue());
    assert.deepEqual(planned, {
      ATLAS_ASSISTANT_WORKSPACE: companyId,
      ATLAS_ASSISTANT_CODEX: [{ project, thread: extra, title: "Earlier design", cwd: "/demo/studio" }],
    });
    await expect(dialog).not.toContainText("Ignore this");
    await p.getByText("Enter a chat manually", { exact: true }).click();
    await label("Codex thread link or ID").fill("codex://threads/" + link.thread);
    await label("Exact chat title").fill(link.title);
    await label("Chat working folder").fill(link.cwd);
    await button("Add to selection").click();
    assert.deepEqual(JSON.parse(await preview.inputValue()).ATLAS_ASSISTANT_CODEX[1], link);
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await p.getByText("Prepare Codex links for Studio", { exact: true }).click();
    await expect(preview).toHaveCount(0);
    const snapshot = JSON.stringify(await get(api));
    assert.doesNotMatch(snapshot, /Latest review|Navigation is ready|Colors approved|Do not expose/);
    assert(!snapshot.includes(link.thread));
    assert(!snapshot.includes(link.cwd));
    const journal = await readFile(join(root, companyId, "assistant.json"), "utf8");
    assert.doesNotMatch(journal, /Navigation is ready|Latest review|Colors approved|Do not expose/);
    console.log(
      "Linked chats, project selection, latest reply, refresh, pending turn, restart, privacy and accessibility passed.",
    );
  },
  { env: { ATLAS_USER_HOME: scratch } },
);
