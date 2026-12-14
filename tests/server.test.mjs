import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

test("isolated Atlas workspace", {timeout: 30000}, async t => {
  const home = await mkdtemp(join(tmpdir(), "atlas-test-"));
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = String(socket.address().port);
  await new Promise(resolve => socket.close(resolve));
  const origin = "http://127.0.0.1:" + port;
  let child;
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    child.kill();
    await exited;
  }
  t.after(async () => {
    await stop();
    await rm(home, {recursive:true, force:true});
  });
  async function start() {
    child = spawn("./atlas", ["--no-open"], {
      env: {PATH: process.env.PATH, HOME: home, ATLAS_PORT: port},
      stdio: ["ignore", "pipe", "inherit"],
    });
    const [line] = await Promise.race([once(child.stdout, "data"), once(child, "exit")]);
    assert.equal(String(line).trim(), "Atlas is ready at " + origin);
  }
  const get = path => fetch(origin + path);
  const post = (path, data, from = origin) => fetch(origin + path, {
    method:"POST", headers:{"Content-Type":"application/json", ...(from && {Origin:from})},
    body:JSON.stringify(data),
  });
  const setup = "/api/workspace/setup";
  const starter = {name:"Test space", starter:"overview"};
  const base = "/api/workspace/atlas/owner/";
  await start();
  await t.test("only the published assets and API are available", async () => {
    const page = await get("/");
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("cache-control"), "no-store");
    assert.match(page.headers.get("content-security-policy"), /connect-src 'self'/);
    assert.equal(page.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.deepEqual(await (await get("/api/companies")).json(), []);
    for (const path of ["/server.mjs", "/workspace.json", "/src/server.ts", "/api/agents",
      "/api/plugins", "/api/auth/get-session", "/api/secrets", "/api/companies/LOCAL/skills",
      "/api/companies/LOCAL/routines", "/atlas/twin.png"]) {
      assert.equal((await get(path)).status, 404, path);
    }
  });
  await t.test("setup checks origin, size and starter", async () => {
    for (const from of ["", "https://example.invalid"]) {
      assert.equal((await post(setup, starter, from)).status, 403);
    }
    assert.equal((await post(setup, {...starter, name:" ".repeat(3000)})).status, 413);
    assert.equal((await post(setup, {...starter, starter:"unknown"})).status, 400);
    assert.equal((await post(setup, {...starter, name:"  "})).status, 400);
  });
  const created = await post(setup, starter);
  assert.equal(created.status, 201);
  const {companyId, issuePrefix} = await created.json();
  assert.equal(issuePrefix, "LOCAL");
  assert.equal((await post(setup, starter)).status, 409);
  const layouts = base + "home-layouts/" + companyId;
  const deadlines = base + "deadlines/" + companyId;
  await t.test("writes stay in the local workspace", async () => {
    for (const path of [layouts, deadlines]) {
      const wrong = path.replace(companyId, randomUUID());
      assert.equal((await get(wrong)).status, 404);
      assert.equal((await post(wrong, {})).status, 404);
    }
    assert.equal((await stat(join(home, ".atlas-local"))).mode & 0o777, 0o700);
    assert.equal((await stat(join(home, ".atlas-local", "workspace.json"))).mode & 0o777, 0o600);
  });
  await t.test("only supported widgets save and concurrent changes conflict", async () => {
    const state = await (await get(layouts)).json();
    assert.equal(state.revision, 1);
    assert.deepEqual(Object.keys(state).sort(), ["preferences", "revision"]);
    const update = {expectedRevision:1, preferences:state.preferences};
    update.preferences.layout.hidden = ["unsupported"];
    assert.equal((await post(layouts, update)).status, 400);
    update.preferences.layout.hidden = ["clock"];
    const results = await Promise.all([post(layouts, update), post(layouts, update)]);
    assert.deepEqual(results.map(r => r.status).sort(), [200,409]);
    for (const result of results) assert.equal((await result.json()).revision, 2);
  });
  const tasks = base + "todos/" + companyId;
  const first = { action:"create", id:randomUUID(), expectedRevision:0, requestId:randomUUID(),
    title:"  Review tests  ", project:"Studio", dueDate:"2028-02-29" };
  await t.test("to-dos are workspace scoped and malformed data is rejected", async () => {
    const other = base + "todos/" + randomUUID();
    assert.equal((await get(other)).status,404);
    assert.equal((await post(other, first)).status,404);
    assert.equal((await post(tasks, first, "https://example.invalid")).status,403);
    for (const fields of [{title:" "},{project:"a".repeat(49)},{dueDate:"2027-02-29"},{done:true},{title:"two\nlines"}])
      assert.equal((await post(tasks,{...first,...fields})).status,400);
    assert.deepEqual(await (await get(tasks)).json(), {revision:0, items:[]});
  });
  await t.test("task retries, concurrent changes and project names are consistent", async () => {
    for(let n=0;n<2;n++){
      const saved = await (await post(tasks, first)).json();
      assert.equal(saved.revision,1);
      assert.equal(saved.items[0].title,"Review tests");
      assert.equal("audit" in saved,false);
    }
    assert.equal((await post(tasks,{...first,title:"Conflicting change"})).status,409);
    const second = {...first,title:"Release",project:"studio",id:randomUUID(),expectedRevision:1,dueDate:null};
    const writes = await Promise.all([1,2].map(()=>post(tasks,{...second,requestId:randomUUID(),id:randomUUID()})));
    assert.deepEqual(writes.map(r=>r.status).sort(),[200,409]);
    const state = await (await get(tasks)).json();
    assert.deepEqual(state.items.map(t=>t.project),["Studio","Studio"]);
    assert.equal((await stat(join(home,".atlas-local",companyId,"todos.json"))).mode & 0o777,0o600);
    const done = {id:first.id,action:"complete",expectedRevision:2,requestId:randomUUID(),done:true};
    assert.equal((await post(tasks,done)).status,200);
    assert.equal((await post(tasks,done)).status,200);
  });
  await t.test("tasks persist through restart, reopen, edit and delete", async () => {
    await stop();
    await start();
    const before = await (await get(tasks)).json();
    assert.equal(before.revision,3);
    assert.ok(before.items.find(t=>t.id===first.id).completedAt);
    const send = async (expectedRevision,change) => (await post(tasks,{
      requestId:randomUUID(),expectedRevision,id:first.id,...change,
    })).json();
    const reopened = await send(3,{action:"complete",done:false});
    assert.equal(reopened.items.find(t=>t.id===first.id).completedAt,null);
    const edited = await send(4,{action:"edit",title:"New title",project:"",dueDate:null});
    assert.equal(edited.items.find(t=>t.id===first.id).title,"New title");
    const removed = await send(5,{action:"remove"});
    assert.equal(removed.items.length,1);
    assert.equal(removed.items[0].title,"Release");
    assert.equal(JSON.stringify(await (await get(layouts)).json()).includes("Release"),false);
  });
  const projectPath = base+"projects/"+companyId;
  const repoPath = base+"github/"+companyId;
  const project = {
    name:"Studio", repository:"example/studio", cover:null, color:"iris", release:"Beta", target:"2028-04-04",
    milestones:[{title:"Build",done:true},{title:"Test",done:false}],
    links:[{label:"Docs",url:"https://example.org/docs"}],
  };
  const save = {expectedRevision:6,requestId:randomUUID(),previous:"Studio",action:"saveProject",project};
  await t.test("project metadata is scoped, validated, and excluded from layout export", async () => {
    assert.equal((await post(projectPath+"other",save)).status,404);
    assert.equal((await post(projectPath,save,"https://other.invalid")).status,403);
    assert.equal((await post(repoPath,{repository:"name/foo/bar"})).status,400);
    assert.equal((await post(repoPath+"other",{repository:"org/lib"})).status,404);
    for(const bad of [{repository:"org/path?x=1"},{color:"other"},{target:"2026-02-29"},
        {cover:"data:image/svg+xml,..."},
        {links:[{label:"X",url:"javascript:alert(1)"}]},
        {links:[{label:"X",url:"https://user:pass@example.org"}]}]){
      assert.equal((await post(projectPath,{...save,project:{...project,...bad}})).status,400);
    }
    const result = await post(projectPath,save);
    assert.equal(result.status,200);
    assert.deepEqual((await result.json()).projects,[project]);
    assert.equal((await (await post(projectPath,save)).json()).revision,7);
    assert.equal(JSON.stringify(await (await get(layouts)).json()).includes("example/studio"),false);
  });
  await t.test("renaming a project updates its tasks atomically and removal preserves them",async () => {
    const update = {...save,requestId:randomUUID(),expectedRevision:7,project:{...project,name:"Studio Pro"}};
    assert.equal((await post(projectPath,{...update,previous:null,project:{...project,name:"studio"}})).status,409);
    const changed = await (await post(projectPath,update)).json();
    assert.equal(changed.items[0].project,"Studio Pro");
    assert.equal(changed.projects[0].name,"Studio Pro");
    assert.equal((await post(projectPath,{...update,requestId:randomUUID()})).status,409);
    await stop();
    await start();
    assert.deepEqual(await (await get(tasks)).json(),changed);
    const removed = await (await post(projectPath,{action:"removeProject",previous:"Studio Pro",
      requestId:randomUUID(),expectedRevision:8})).json();
    assert.deepEqual(removed.projects,[]);
    assert.equal(removed.items[0].project,"");
    assert.equal(removed.items[0].title,"Release");
  });
  const entry = {requestId:randomUUID(), expectedRevision:0, action:"create",
    id:randomUUID(), title:"Example", dueDate:"2028-03-10"};
  await t.test("deadline commands validate dates and tolerate retries", async () => {
    assert.equal((await post(deadlines, {...entry, dueDate:"2027-02-29"})).status, 400);
    for (let i=0; i<2; i++) {
      const result = await post(deadlines, entry);
      assert.equal(result.status, 200);
      const state = await result.json();
      assert.equal(state.revision, 1);
      assert.equal(state.items.length, 1);
      assert.equal(state.selectedId, entry.id);
      assert.equal("audit" in state, false);
    }
    assert.equal((await post(deadlines, {...entry, title:"Other"})).status, 409);
  });
  await t.test("saved workspace survives restart and deadline removal", async () => {
    await stop();
    await start();
    assert.equal((await (await get("/api/companies")).json())[0].id, companyId);
    assert.deepEqual((await (await get(layouts)).json()).preferences.layout.hidden, ["clock"]);
    assert.equal((await (await get(deadlines)).json()).selectedId, entry.id);
    const remove = {action:"remove", id:entry.id, expectedRevision:1, requestId:randomUUID()};
    const result = await post(deadlines, remove);
    assert.equal(result.status, 200);
    const state = await result.json();
    assert.equal(state.selectedId, null);
    assert.deepEqual(state.items, []);
    assert.equal("removed" in state, false);
  });
});
