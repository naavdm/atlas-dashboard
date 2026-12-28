// Optional Linux acceptance test with the installed desktop protocol. No real profile,
// desktop handler, network or model. The only history and queue belong to this temp home.
const { run, assert, expect, scratch } = require("./harness.cjs");
const { spawnSync } = require("node:child_process");
const { join, resolve } = require("node:path");
const { writeFile, mkdir } = require("node:fs/promises");
const { DatabaseSync } = require("node:sqlite");
const { history } = require("./assistant-history.cjs");

async function destination(project) {
  const dir = join(scratch, ".local", "share", "chatgpt-desktop-account");
  const folder = join(dir, "sessions", "2025", "01", "01");
  await mkdir(folder, { recursive: true });
  const thread = crypto.randomUUID(),
    base = crypto.randomUUID(),
    title = "Design review";
  const log = join(folder, "rollout-2025-01-01T00-00-00-" + thread + ".jsonl");
  const timestamp = "2025-01-01T00:00:00.000Z";
  const item = (type, payload) => JSON.stringify({ type, timestamp, payload }) + "\n";
  await writeFile(
    log,
    item("session_meta", {
      id: thread,
      timestamp,
      cwd: scratch,
      originator: "codex_desktop",
      cli_version: "0.1.0",
      source: "vscode",
      model_provider: "openai",
    }) +
      item("event_msg", { type: "task_started", turn_id: base, started_at: 1735689600 }) +
      item("event_msg", {
        type: "user_message",
        message: "Fixture",
        images: [],
        local_images: [],
        text_elements: [],
      }) +
      item("response_item", {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "Fixture" }],
      }) +
      item("response_item", {
        type: "message",
        role: "assistant",
        phase: "final_answer",
        content: [{ type: "output_text", text: "Saved fixture" }],
      }) +
      item("event_msg", {
        type: "task_complete",
        turn_id: base,
        last_agent_message: "Saved fixture",
        completed_at: 1735689602,
      }),
  );
  await writeFile(
    join(dir, "session_index.jsonl"),
    JSON.stringify({ id: thread, thread_name: title, updated_at: timestamp }) + "\n",
  );
  const init = spawnSync("/usr/bin/python3", ["-I", resolve(__dirname, "../atlas-codex-queue.py")], {
    cwd: dir,
    env: { HOME: scratch, CODEX_HOME: dir, PATH: "/usr/bin:/bin" },
    timeout: 9000,
    killSignal: "SIGKILL",
    input: [
      {
        id: 1,
        method: "initialize",
        params: {
          clientInfo: { name: "atlas_fixture", version: "0.1.0" },
          capabilities: { experimentalApi: true },
        },
      },
      { method: "initialized", params: {} },
      { id: 2, method: "thread/read", params: { threadId: thread, includeTurns: false } },
    ]
      .map((m) => JSON.stringify(m) + "\n")
      .join(""),
  });
  assert.equal(init.status, 0);
  const index = new DatabaseSync(join(dir, "state_5.sqlite"));
  try {
    assert.equal(index.prepare("UPDATE threads SET name=? WHERE id=?").run(title, thread).changes, 1);
  } finally {
    index.close();
  }
  history(dir, thread)(1, { turn: base });
  return { thread, title, project, cwd: scratch };
}

const inCall = process.argv.includes("--in-call");
const voiceQA = require("./assistant-in-call.cjs");
const voiceEnv = inCall ? {NODE_OPTIONS:require("./harness.cjs").preload("assistant-live-fixture.mjs")} : {};
const voiceProvider = inCall ? {WORKSPACE_ATLAS_REALTIME_API_KEY:"fixture-only"} : {};
run(
  async ({ p, post, get, ep, root, companyId, restart, visit, button, label, shot }) => {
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
        milestones: inCall ? [{title:"Navigation review",done:true},{title:"Update the layout",done:false},{title:"Publish the release",done:false}] : [],
        links: [],
      },
    });
    const project = result.projects[0].id;
    const link = await destination(project);
    await writeFile(
      join(root, "assistant-providers.json"),
      JSON.stringify({
        ...voiceProvider, ATLAS_ASSISTANT_WORKSPACE: companyId,
        ATLAS_ASSISTANT_CODEX: [link],
        ATLAS_ASSISTANT_CODEX_QUEUE: [link.thread],
      }),
      { mode: 0o600 },
    );
    if(inCall) await voiceQA.simulate(p);
    await restart();
    await visit("/#projects/Studio");
    await button("Atlas assistant").click();
    if(inCall) await voiceQA.inCall({p,button,shot,channel:"codex",prompt:"Review the navigation\nKeep existing routes."});
    else {
    await button("Set up voice").click();
    await p.getByLabel(/Check linked Codex chats locally/).check();
    await button("Save preferences").click();
    await button("Agent work").click();
    await p.getByLabel(/Request for Codex/).fill("Review the navigation\nKeep existing routes.");
    await button("Create draft").click();
    }
    const saved = async () => (await get(ep("assistant"))).jobs[0];
    await expect.poll(async () => (await saved())?.status).toBe("draft");
    assert.equal((await saved()).codex.queueId, undefined);
    if(!inCall) await expect(p.getByText("Open Design review in Codex", { exact: true })).toHaveAttribute(
      "href",
      "codex://threads/" + link.thread,
    );
    await button("Approve & queue").scrollIntoViewIfNeeded();
    await shot("review");
    await button("Approve & queue").click();
    await expect.poll(async () => (await saved()).status, { timeout: 16000 }).toBe("queued");
    if(inCall) await voiceQA.continueCall({p,button});
    const queued = await saved();
    assert(queued.codex.queueId && !queued.codex.turn);
    await expect(p.getByText(/Open the linked chat in Codex/).first()).toBeVisible();
    await p.goto("about:blank");
    await restart();
    await p.setViewportSize({ width: 390, height: 844 });
    await visit("/#projects/Studio");
    await button("Atlas assistant").click();
    if(inCall) await button("More details").click();
    await button("Agent work").click();
    await expect
      .poll(async () => (await saved()).events.length, { timeout: 15000 })
      .toBeGreaterThan(queued.events.length);
    assert.equal((await saved()).codex.queueId, queued.codex.queueId);
    await button("Remove queued message").scrollIntoViewIfNeeded();
    const dialog = p.getByRole("dialog", { name: "Atlas assistant" });
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await shot("recovered");
    await button("Remove queued message").click();
    await expect.poll(async () => (await saved()).status, { timeout: 15000 }).toBe("cancelled");
    await expect(p.getByText("Desktop · cancelled", { exact: true })).toBeVisible();
    assert.equal((await saved()).output, undefined);
    console.log(
      "Approved original desktop queue, restart receipt, mobile recovery and exact cancellation verified on a disposable account.",
    );
  },
  { env: { ...voiceEnv, ATLAS_USER_HOME: scratch, ATLAS_DESKTOP_QUEUE: "1" } },
);
