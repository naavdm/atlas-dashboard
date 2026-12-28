import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  writeFileSync,
  mkdtempSync,
  readFileSync,
  mkdirSync,
  existsSync,
  lstatSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { moduleAt } from "./modules.mjs";

const { makeSnapshot } = await moduleAt("src/shared/agent-context.ts");
const channel = crypto.randomUUID();
const project = {
  name: "Orion",
  milestones: [{ title: "Beta", date: null, done: false }],
  target: null,
  repository: "hidden",
  tracking: { description: "hidden" },
};
const tasks = [
  { project: project.name, title: "Report", description: "hidden", dueDate: null },
  { project: "other", title: "hidden", dueDate: null },
];
function context(opts = {}) {
  return makeSnapshot(project, tasks, null, {
    channel,
    capturedAt: new Date().toISOString(),
    access: "both",
    ...opts,
  });
}
const message = (method, params = {}, id) => ({ jsonrpc: "2.0", method, params, id });
const init = message(
  "initialize",
  { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "Atlas test", version: "0.1" } },
  1,
);
const ready = message("notifications/initialized");
const call = (name, args = {}, id = 4) => message("tools/call", { name, arguments: args }, id);
const task = call("atlas_propose_task", { title: "Review", due: "2027-01-03" });
const progress = call(
  "atlas_propose_progress",
  { percent: 70, summary: "Checked", evidence: ["Build artifact"] },
  5,
);
function testDir(t, ctx = context()) {
  const home = mkdtempSync(join(tmpdir(), "atlas-mcp-"));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const file = join(home, "snapshot.json");
  const dir = join(home, ".atlas-agents");
  const feed = join(dir, "mcp-" + channel + ".json");
  writeFileSync(file, JSON.stringify(ctx));
  function run(commands, permission, failed = false) {
    const args = [
      resolve("dist/web/atlas-mcp.mjs"),
      "--context",
      file,
      ...(permission ? ["--propose", permission] : []),
    ];
    const r = spawnSync(process.execPath, args, {
      cwd: home,
      input: commands.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join("\n") + "\n",
      encoding: "utf8",
      timeout: 10000,
      env: { HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot, TEMP: home, TMP: home },
    });
    assert.equal(r.status, failed ? 1 : 0, r.stderr.slice(-300));
    if (failed) {
      assert(!r.stderr.includes(file));
      assert.equal(r.stdout, "");
      return [];
    }
    assert.equal(r.stderr, "");
    return r.stdout
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((s) => JSON.parse(s));
  }
  return { home, dir, feed, file, run };
}

test("Project exports include only specifically approved fields and handle partial lists", () => {
  const basic = context();
  assert(!JSON.stringify(basic).includes("hidden"));
  assert.equal(basic.openTasks, undefined);
  assert.equal(basic.milestonesDetail, undefined);
  assert.deepEqual(basic.tasks, { done: 0, total: 1 });
  assert.equal(context({ withTasks: true }).openTasks[0].title, "Report");
  assert.equal(context({ withMilestones: true }).milestonesDetail[0].title, "Beta");
  assert(!JSON.stringify(context({ withTasks: true, withMilestones: true })).includes("hidden"));
});
test("MCP is read-only by default and enforces negotiation, bounds, access and non-disclosure", (t) => {
  const { dir, run } = testDir(t);
  const replies = run([
    message("tools/list", {}, 0),
    init,
    call("atlas_project"),
    ready,
    message("tools/list", {}, 2),
    call("atlas_project"),
    task,
    progress,
    "bad input",
    "X".repeat(68000),
    message("ping", {}, 10),
  ]);
  assert.equal(replies[0].error.code, -32002);
  assert.equal(replies[1].result.protocolVersion, "2025-11-25");
  assert.equal(replies[2].error.code, -32002);
  assert.equal(replies[3].result.tools.length, 1);
  assert.equal(replies[4].result.structuredContent.project, "Orion");
  assert(!JSON.stringify(replies).includes(channel));
  assert.deepEqual(
    replies.slice(5, 9).map((r) => r.error.code),
    [-32602, -32602, -32700, -32600],
  );
  assert.equal(replies.at(-1).id, 10);
  assert(!existsSync(dir));
});
test("MCP cannot grant more access than the exported snapshot or route proposals to another project", (t) => {
  const { feed, run } = testDir(t, context({ access: "tasks" }));
  run([init], "both", true);
  const replies = run(
    [
      init,
      ready,
      progress,
      call("atlas_propose_task", { title: "Draft", project: "Override" }),
      call("atlas_propose_task", { title: "Draft", due: "2027-02-29" }),
      task,
    ],
    "tasks",
  );
  assert.equal(replies[1].error.code, -32602);
  for (const row of replies.slice(2, 4)) assert.equal(row.result.isError, true);
  const doc = JSON.parse(readFileSync(feed));
  assert.equal(doc.tasks.length, 1);
  assert.equal(doc.tasks[0].project, "Orion");
  assert.equal(doc.reports.length, 0);
  if (process.platform !== "win32") assert.equal(lstatSync(feed).mode & 0o077, 0);
});
test("MCP proposal retries are idempotent and a changed snapshot cannot take over an inbox", (t) => {
  const { feed, run, file } = testDir(t);
  const entries = [init, ready, task, progress];
  for (const duplicate of [false, true]) {
    const replies = run(entries, "both");
    for (const r of replies.slice(1)) assert.equal(r.result.structuredContent.duplicate, duplicate);
  }
  const original = readFileSync(feed);
  assert.equal(JSON.parse(original).reports.length, 1);
  writeFileSync(file, JSON.stringify({ ...context(), project: "New" }));
  assert.equal(run([init], "progress")[0].error.code, -32603);
  assert.deepEqual(readFileSync(feed), original);
});
test("MCP refuses an unrelated existing feed, stale lock, unknown fields and links", (t) => {
  const { feed, run, dir, file, home } = testDir(t);
  mkdirSync(dir);
  writeFileSync(feed, "isolated data");
  assert.equal(run([init], "both")[0].error.code, -32603);
  assert.equal(readFileSync(feed, "utf8"), "isolated data");
  rmSync(feed);
  writeFileSync(feed + ".lock", "busy");
  assert.equal(run([init], "both")[0].error.code, -32603);
  assert(!existsSync(feed));
  rmSync(feed + ".lock");
  if (process.platform !== "win32") {
    symlinkSync(file, feed);
    assert.equal(run([init], "tasks")[0].error.code, -32603);
    assert(lstatSync(feed).isSymbolicLink());
    rmSync(feed);
    rmSync(dir, { recursive: true });
    symlinkSync(home, dir);
    assert.equal(run([init], "tasks")[0].error.code, -32603);
  }
  writeFileSync(file, JSON.stringify({ ...context(), privateNotes: "never expose" }));
  run([init], undefined, true);
});

test("the packaged agent can read consented milestone readiness without internal task IDs", t=>{
  const id=crypto.randomUUID();
  const ctx=makeSnapshot({...project,milestones:[{title:"Beta",done:false,work:{mode:"review",ids:[id]}}]},
    [{...tasks[0],id}],0,{channel,capturedAt:new Date().toISOString(),access:"read",withTasks:true,withMilestones:true});
  const {run}=testDir(t,ctx);
  const result=run([init,ready,call("atlas_project")])[1].result.structuredContent;
  assert.equal(result.milestonesDetail[0].linked.state,"In progress");
  assert.equal(result.openTasks[0].milestoneNumber,1);
  assert(!JSON.stringify(result).includes(id));
  assert(!JSON.stringify(result).includes("hidden"));
});
