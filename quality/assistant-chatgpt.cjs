// Real private journal and local catalogue protocol with synthetic rows and no live account.
const { run, expect, assert, scratch } = require("./harness.cjs");
const { DatabaseSync } = require("node:sqlite");
const { mkdir, writeFile, readFile } = require("node:fs/promises");
const { join } = require("node:path");
run(
  async ({ companyId, p, post, get, ep, root, visit, button, label, restart, shot }) => {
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
      await visit("/#projects/Studio");
      await button("Atlas assistant").click();
      await button("Agent work").click();
      const expand = () =>
        p
          .getByText(/^ChatGPT activity/)
          .first()
          .click();
      await expand();
      await label("ChatGPT conversation address").fill("https://chatgpt.com/share/" + thread);
      await label("Exact ChatGPT title").fill(title);
      await button("Track this chat").click();
      await expect(p.getByText(/Shared links cannot be tracked/)).toBeVisible();
      await label("ChatGPT conversation address").fill(url);
      await button("Track this chat").click();
      await expect(p.getByText(/No newer timestamp/)).toBeVisible();
      await expect(p.getByRole("link", { name: "Open original chat" })).toHaveAttribute("href", url);
      await p.goto("about:blank");
      db.prepare(
        "UPDATE local_thread_catalog SET source_updated_at=source_updated_at+1 WHERE thread_id=?",
      ).run(thread);
      await restart();
      await expect.poll(async () => (await get(api)).chatgpt?.[0]?.state).toBe("changed");
      const s = await get(api);
      assert(!JSON.stringify(s).includes("Unselected invention"));
      assert(!JSON.stringify(s).includes("chatgpt:owner-one"));
      assert.equal(s.chatgpt[0].project, project);
      assert.equal(s.chatgpt.length, 1);
      await p.setViewportSize({ width: 390, height: 844 });
      await visit("/#projects/Studio");
      await button("Atlas assistant").click();
      await button("Review 1 ChatGPT update").click();
      await expand();
      await expect(p.getByText(/Updated since review/)).toBeVisible();
      await button("Mark reviewed").scrollIntoViewIfNeeded();
      await shot("review");
      await button("Mark reviewed").click();
      await expect(p.getByText(/No newer timestamp/)).toBeVisible();
      db.prepare("UPDATE local_thread_catalog SET display_title='Renamed' WHERE thread_id=?").run(thread);
      await button("Check for changes").click();
      await expect(p.getByText(/Unverified · Check the original account/)).toBeVisible();
      await expect(p.getByRole("link", { name: "Open original chat" })).toHaveCount(0);
      await button("Stop tracking").click();
      await expect.poll(async () => (await get(api)).chatgpt.length).toBe(0);
      const disk = await readFile(join(root, companyId, "assistant.json"), "utf8");
      assert(!disk.includes(title) && !disk.includes(thread));
      assert.equal((await get(api)).usage.turns, 0);
      console.log(
        "Opt-in ChatGPT timestamp tracking, mobile review, restart discovery, mismatch and unlink passed.",
      );
    } finally {
      db.close();
    }
  },
  { env: { ATLAS_USER_HOME: scratch } },
);
