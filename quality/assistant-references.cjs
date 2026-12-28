// Real private journal and local catalogue protocol with synthetic rows and no live account.
const { run, expect, assert, scratch } = require("./harness.cjs");
const { DatabaseSync } = require("node:sqlite");
const { mkdir, writeFile, readFile } = require("node:fs/promises");
const { join } = require("node:path");
run(
  async ({ companyId, p, post, get, ep, root, visit, button, restart, shot }) => {
    const folder = join(scratch, ".local/share/chatgpt-desktop-account/sqlite");
    await mkdir(folder, { recursive: true });
    const db = new DatabaseSync(join(folder, "codex.db"));
    const thread = crypto.randomUUID(),
      title = "Review flow",
      url = "https://chatgpt.com/c/" + thread;
    try {
      db.exec(
        "CREATE TABLE local_thread_catalog(host_id TEXT,project_id TEXT,thread_id TEXT,source_kind TEXT,display_title TEXT,source_updated_at REAL,missing_candidate INTEGER);",
      );
      const add = db.prepare(
        "INSERT INTO local_thread_catalog VALUES('chatgpt:owner-one','g-p-design',?,'chatgpt',?,1735690900,0)",
      );
      add.run(thread, title);
      add.run(crypto.randomUUID(), "Unselected invention");
      const project = (
        await post(ep("projects"), {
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
            milestones: [{ title: "Private launch", done: false }],
            links: [],
          },
        })
      ).projects[0].id;
      const api = ep("assistant");
      assert.equal((await get(api)).config.catalogue, false);
      await writeFile(
        join(root, "assistant-providers.json"),
        JSON.stringify({ ATLAS_ASSISTANT_WORKSPACE: companyId, ATLAS_ASSISTANT_CHATGPT: "catalog" }),
        { mode: 0o600 },
      );
      await restart();
      await p.addInitScript({ path: require.resolve("axe-core") });
      await visit("/");
      await button("Atlas assistant").click();
      await button("Agent work").click();
      const panel = p.locator(".aa-refs");
      await panel.locator("summary").first().click();
      const spare = crypto.randomUUID(),
        ignored = crypto.randomUUID();
      const reference = {
        format: "atlas-chat-references/1",
        observed: 1735691500000,
        groups: [
          {
            id: "g-p-design",
            label: "Concepts",
            chats: [
              { thread, title, updated: 1735690900000 },
              { thread: spare, title: "Earlier research", updated: 1735690400000 },
              { thread: ignored, title: "Omit this link", updated: 1735690700000 },
            ],
          },
        ],
      };
      const requests = [];
      p.on("request", (r) => {
        if (r.url().includes(api) && r.method() === "POST") requests.push(r.postDataJSON());
      });
      const upload = async (data) =>
        panel.locator("input[type=file]").setInputFiles({
          name: "selection.json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(data)),
        });
      await upload({ ...reference, summary: "Private draft" });
      await expect(panel.getByRole("alert")).toBeVisible();
      await upload(reference);
      await panel.getByRole("combobox", { name: "Save to tracker project" }).selectOption(project);
      await expect(button("Save selected references")).toBeDisabled();
      await button("Select eligible chats").click();
      await panel.getByLabel(/Omit this link/).uncheck();
      assert.equal(requests.length, 0);
      const screen = async (w, h, name, focus = panel) => {
        await p.setViewportSize({ width: w, height: h });
        await focus.evaluate((el) => el.scrollIntoView({ block: "start" }));
        await expect
          .poll(() =>
            panel.evaluate(
              (el) =>
                el.scrollWidth <= el.clientWidth + 1 &&
                el.closest(".aa-scroll").scrollWidth <= el.closest(".aa-scroll").clientWidth + 1,
            ),
          )
          .toBe(true);
        await shot(name);
        const issues = (await require("./audit.cjs").check(p)).filter((q) =>
          ["serious", "critical"].includes(q.impact),
        );
        assert.deepEqual(issues, []);
      };
      await screen(1440, 940, "reference-review");
      await screen(390, 844, "reference-portrait");
      await screen(320, 640, "reference-small");
      await screen(844, 390, "reference-landscape");
      await button("Save selected references").click();
      await expect(panel.getByRole("status")).toContainText("2 saved");
      assert.equal(requests.length, 1);
      assert(!JSON.stringify(requests).includes(ignored));
      assert(!JSON.stringify(requests).includes("Private draft"));
      const saved = await get(api);
      assert.equal(saved.references.length, 2);
      assert.equal(saved.chatgpt.length + saved.lines.length + saved.jobs.length, 0);
      assert(!saved.settings.shareReferences);
      assert.equal(await panel.locator("a").first().getAttribute("href"), url);
      await button("Close file").click();
      await p.goto("about:blank");
      await restart();
      await p.setViewportSize({ width: 1280, height: 840 });
      await visit("/#projects/Studio");
      await button("Atlas assistant").click();
      await button("Agent work").click();
      await panel.locator("summary").first().click();
      await expect(panel.locator("article")).toHaveCount(2);
      await button("Track matching chats").click();
      await expect(panel.getByRole("status")).toContainText("1 now tracked");
      await expect(panel.locator("article")).toHaveCount(1);
      await expect(panel).toContainText("Earlier research");
      await screen(1280, 920, "reference-matched");
      const state = await get(api);
      assert.equal(state.chatgpt[0].thread, thread);
      assert.equal(state.references[0].thread, spare);
      assert.equal(state.usage.calls + state.usage.turns + state.jobs.length, 0);
      await panel.locator(".aa-link-controls summary").click();
      await button("Remove reference").click();
      await expect.poll(async () => !!(await get(api)).references).toBe(false);
      const disk = await readFile(join(root, companyId, "assistant.json"), "utf8");
      assert(!disk.includes(spare) && !disk.includes(ignored) && !disk.includes("Private draft"));
      assert.equal((await get(api)).chatgpt.length, 1);
      await upload(reference);
      await button("Select eligible chats").click();
      await panel.getByLabel(/Omit this link/).uncheck();
      await button("Save selected references").click();
      await expect(panel.getByRole("status")).toContainText("1 saved");
      await button("Close file").click();
      const plan = panel.locator(".aa-match:not(.aa-list-refresh)");
      await plan.locator("summary").click();
      await expect(button("Start automatic matching · 0")).toBeDisabled();
      await button("Select all visible active links").click();
      const startMatching = button("Start automatic matching · 1");
      await expect(startMatching).toBeDisabled();
      await plan.getByRole("combobox").selectOption(thread);
      await expect(startMatching).toBeEnabled();
      for (const [w, h, label] of [
        [1440, 940, "desktop"],
        [390, 844, "phone"],
        [844, 390, "landscape"],
      ]) {
        await screen(w, h, "matching-" + label, plan);
      }
      await startMatching.click();
      await expect(panel.locator(".aa-waiting")).toContainText("Waiting for a desktop match");
      await panel.locator(".aa-link-controls summary").click();
      await button("Stop matching").click();
      await expect(panel.locator(".aa-waiting")).toHaveCount(0);
      await plan.locator("summary").click();
      await plan.getByRole("combobox").selectOption(thread);
      await button("Select all visible active links").click();
      await startMatching.click();
      await expect(panel.locator(".aa-waiting")).toContainText("Last attempt");
      await screen(390, 844, "matching-waiting", panel.locator("article").first());
      const list = panel.locator(".aa-list-refresh");
      await list.locator("summary").click();
      await button("Select all waiting links").click();
      const enable = button("Enable list updates · 1");
      await expect(enable).toBeDisabled();
      await list.getByRole("combobox").selectOption(thread);
      await expect(enable).toBeEnabled();
      const path = join(root, companyId, "assistant-chat-list.json");
      const sample = structuredClone(reference);
      sample.observed = Date.now() - 3000;
      sample.groups[0].chats[1].updated += 1000;
      await writeFile(path, JSON.stringify(sample), { mode: 0o600 });
      await screen(1440, 940, "list-setup", list);
      await screen(320, 640, "list-small", list);
      await enable.click();
      await expect(panel.getByRole("status")).toContainText("List updates enabled for 1");
      await expect(panel).toContainText("Newer date in an imported list");
      await expect(panel).toContainText("List matched");
      await screen(390, 844, "list-review", panel.locator("article").first());
      await button("Mark date reviewed").click();
      await expect(button("Mark date reviewed")).toHaveCount(0);
      await writeFile(path, "{}");
      await button("Check list now").click();
      await expect(panel).toContainText("Check file format and privacy");
      await expect(panel.getByRole("status")).toContainText("0 of 1");
      await screen(844, 390, "list-invalid", panel.locator("article").first());
      sample.observed += 1000;
      sample.groups[0].chats[1].updated += 1000;
      await writeFile(path, JSON.stringify(sample));
      await p.goto("about:blank");
      await restart();
      await expect
        .poll(async () => (await get(api)).references[0].updated)
        .toBe(sample.groups[0].chats[1].updated);
      await visit("/#projects/Studio");
      await button("Atlas assistant").click();
      await button("Agent work").click();
      await panel.locator("summary").first().click();
      await expect(panel).toContainText("1 to review");
      await expect(button("Mark date reviewed")).toBeVisible();
      await panel.locator(".aa-link-controls summary").click();
      await button("Stop list updates").click();
      await expect(panel.getByRole("status")).toContainText("Desktop matching continues");
      const checked = (await get(api)).references[0];
      assert(checked.attempted && !checked.list);
      assert(!JSON.stringify(requests).includes(ignored));
      console.log("List opt-in, changed date, review, malformed file, restart and independent stop passed.");
      await p.goto("about:blank");
      add.run(spare, "Earlier research");
      await restart();
      await expect.poll(async () => (await get(api)).chatgpt.length).toBe(2);
      const result = await get(api);
      assert(!result.references);
      assert.equal(result.chatgpt.find((r) => r.thread === spare).state, "changed");
      assert.equal(result.usage.calls + result.usage.turns + result.jobs.length + result.lines.length, 0);
      await visit("/#projects/Studio");
      await button("Atlas assistant").click();
      await button("Agent work").click();
      const updated = p.locator(".aa-activity").filter({ hasText: "Updated since review" });
      await updated.locator("summary").first().click();
      await expect(updated.getByText("Earlier research", { exact: true })).toBeVisible();
      await screen(390, 844, "matching-arrived", updated);
      await button("Mark reviewed").click();
      await expect
        .poll(async () => (await get(api)).chatgpt.filter((w) => w.state === "changed").length)
        .toBe(0);
      console.log("Explicit account binding, stop and re-enable, promotion on restart and review passed.");
      console.log(
        "File preview, selected-only import, four viewports, restart, exact local match, unmatched fallback and isolated removal passed.",
      );
    } finally {
      db.close();
    }
  },
  { env: { ATLAS_USER_HOME: scratch } },
);
