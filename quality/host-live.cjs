// Explicit, disposable Tailscale integration check. Never accept a workspace URL.
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { mkdtempSync, rmSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const port = process.argv[2];
if (!/^\d{4,5}$/.test(port)) throw Error("Specify an unused private test port.");
const root = mkdtempSync(join(tmpdir(), "atlas-host-test-"));
const env = { ...process.env, ATLAS_HOST_DIR: root };
const script = "host/atlas-host.mjs";
const args = [script, "run"];
const version = require("../package.json").version;
const cli = (...a) => execFileSync(process.execPath, [script, ...a], { env, encoding: "utf8" });
const proof = process.env.ATLAS_QA_EVIDENCE;
let service, browser, url, a, b;
async function start() {
  service = spawn(process.execPath, args, { env, stdio: ["ignore","pipe","inherit"] });
  for (let n = 0; n < 60; n++) {
    await delay(250);
    if (service.exitCode !== null) throw Error("Private test route failed to start.");
    if (!existsFixture()) continue;
    const r = await fetch(url + "/api/companies", {signal: AbortSignal.timeout(2500)}).catch(()=>null);
    if (r?.ok) return;
    if (r?.status === 403) throw Error("Tailscale did not authenticate this host.");
  }
  throw Error("Host startup timed out.");
}
function existsFixture(){
  return require("node:fs").existsSync(join(root, "shared-workspace"));
}
async function stop() {
  if (!service || service.exitCode !== null) return;
  const ended = once(service, "exit");
  service.kill();
  await ended;
}
async function main(){
  cli("init", "", port);
  const c = JSON.parse(readFileSync(join(root, "devices.json")));
  url = "https://" + c.address;
  await start();
  browser = await chromium.launch();
  [a,b] = await Promise.all([1440,1920].map(width=>browser.newPage({viewport:{width,height:970}})));
  const errors = [];
  for(const p of [a,b]) p.on("pageerror", e=>errors.push(e.message));
  const shot = async (p,name) => {if(proof) await p.screenshot({path:join(proof,name+".png")})};
  const get = async (path) => (await fetch(url+path)).json();
  const post = async (path, data, status=200) => {
    const r = await fetch(url+path,{method:"POST",headers:{"X-Atlas-Client":version,Origin:url,"Content-Type":"application/json"},body:JSON.stringify(data)});
    assert.equal(r.status,status,path+" returned "+r.status);
    return r.json();
  };
  assert.deepEqual(await get("/api/companies"),[]);
  assert.equal((await get("/api/host/devices")).devices.length,1);
  const registry = join(root,"devices.json");
  try {
    const network = require("../desktop/network.cjs");
    assert.equal((await network.lookup(url)).state,"approved");
    writeFileSync(registry,JSON.stringify({...c,devices:[{id:"fixture",name:"Fixture host"}]}));
    assert.equal((await network.lookup(url)).state,"available");
    assert.equal((await fetch(url+"/api/host/requests")).status,403);
    for(const headers of [{Origin:url},{"X-Atlas-Pair":"1"},{Origin:"https://other.invalid","X-Atlas-Pair":"1"}]){
      assert.equal((await fetch(url+"/api/host/pair",{method:"POST",headers})).status,403);
    }
    const ticket=await network.lookup(url,"pair");
    assert.equal(ticket.state,"pending");
    assert.equal((await network.lookup(url)).code,ticket.code);
    await a.goto(url);
    await expect(a.locator("#code")).toHaveText(ticket.code);
    await a.getByText("Cancel request").click();
    await expect(a.getByText("Request access",{exact:true})).toBeEnabled();
    assert.equal((await network.lookup(url)).state,"available");
    console.log("Verified private discovery, request, pending browser page and cancellation.");
    writeFileSync(registry,JSON.stringify({...c,devices:[]}));
    for (const path of ["/","/api/companies","/api/host/devices","/api/host/changes","/app.js"])
      assert.equal((await fetch(url+path)).status,403);
    writeFileSync(registry,JSON.stringify({...c,owner:"0".repeat(64)}));
    assert.equal((await fetch(url+"/api/companies")).status,403);
    assert.equal((await fetch(url+"/api/host/discovery")).status,403);
  } finally { writeFileSync(registry,JSON.stringify(c)); }
  console.log("Revoked device and mismatched account denied.");
  assert.equal((await fetch(url+"/api/companies",{headers:{origin:"https://another.invalid"}})).status,403);
  assert.equal((await fetch(url+"/api/workspace/setup",{method:"POST"})).status,403);
  await a.goto(url);
  await expect(a.getByRole("heading",{name:"Welcome to Atlas Host"})).toBeVisible({timeout:15000});
  await a.waitForTimeout(700);
  await shot(a,"host-welcome");
  const setup = {name:"Atlas test",starter:"full"};
  // Use the real standalone desktop handler against an empty, temporary
  // profile. The test runner never reads from an installed Atlas account.
  const transfer = process.argv.includes("--transfer");
  let companyId;
  if (transfer) {
    const { isolated } = await import("../tests/local.mjs");
    let cleanup;
    try {
      const donor = await isolated({after(fn){cleanup=fn}}, "full");
      await donor.send("planner",{requestId:randomUUID(),expectedRevision:0,change:{action:"notes",
        data:{id:randomUUID(),title:"Before migration",color:"iris",body:"Test note",project:"",pinned:false}}});
      const archive = await donor.send("portable");
      ({companyId} = await post("/api/workspace/setup-import",archive,201));
      await post("/api/workspace/setup",setup,409);
      assert.equal((await get("/api/workspace/atlas/owner/planner/"+companyId)).notes[0].data.title,"Before migration");
      assert.equal((await donor.send("planner")).notes[0].data.title,"Before migration");
      console.log("Standalone portable restore retained original note. Duplicate setup blocked.");
    } finally {await cleanup?.();}
  } else ({companyId} = await post("/api/workspace/setup",setup,201));
  const ep = name=>"/api/workspace/atlas/owner/"+name+"/"+companyId;
  await Promise.all([a,b].map(async p=>{
    await p.goto(url);
    await expect(p.getByRole("button",{name:"Atlas Host · Connected"})).toBeVisible({timeout:15000});
    await expect(p.getByRole("button",{name:"Add to-do"})).toBeEnabled({timeout:10000});
  }));
  const clock = p=>p.locator('[aria-label="Local clock"]');
  await expect(clock(b)).toHaveCount(1);
  const original = await get(ep("home-layouts"));
  const home = structuredClone(original.preferences);
  home.layout.hidden = [...new Set([...(home.layout.hidden || []),"clock"])];
  await post(ep("home-layouts"),{expectedRevision:original.revision,preferences:home});
  await expect(clock(a)).toHaveCount(0,{timeout:8000});
  await expect(clock(b)).toHaveCount(0,{timeout:8000});
  await post(ep("home-layouts"),{expectedRevision:original.revision,preferences:original.preferences},409);
  await post(ep("home-layouts"),{expectedRevision:original.revision+1,preferences:original.preferences});
  await expect(clock(b)).toHaveCount(1,{timeout:8000});
  console.log("Home layout removal, stale save rejection and restore synced.");
  const title = "Review workspace sync";
  const task = p=>p.getByRole("checkbox",{name:title});
  await a.getByRole("button",{name:"Add to-do"}).click();
  await a.getByPlaceholder("What needs doing?").fill(title);
  const t = Date.now();
  await a.getByRole("button",{name:"Add task",exact:true}).click();
  await expect(task(b)).toBeVisible({timeout:8000});
  console.log("Created in A, visible in B in",Date.now()-t,"ms");
  const snapshot = await get(ep("todos"));
  assert.equal(snapshot.items.length,1);
  await b.getByRole("button",{name:"Atlas Host · Connected"}).click();
  await expect(b.getByText("Approved devices")).toBeVisible();
  await b.waitForTimeout(500);
  await shot(b,"host-devices");
  await b.keyboard.press("Escape");
  await task(b).click();
  await expect(task(a)).toHaveCount(0,{timeout:8000});
  const create = (title,expectedRevision)=>({action:"create",id:randomUUID(),title,project:"",dueDate:null,requestId:randomUUID(),expectedRevision});
  await post(ep("todos"),create("Old change",snapshot.revision),409);
  console.log("B completed, A updated. Stale revision rejected.");
  const revision = (await get(ep("todos"))).revision;
  await post(ep("projects"), {action:"saveProject", requestId:randomUUID(), expectedRevision:revision,
    previous:null,project:{name:"Live sync QA",tracking:{method:"manual",manual:20},target:null,release:"",
      repository:"",links:[],milestones:[],cover:null,color:"mint"}});
  await expect(a.getByText("Live sync QA",{exact:true}).first()).toBeVisible({timeout:8000});
  await expect(b.getByText("Live sync QA",{exact:true}).first()).toBeVisible({timeout:8000});
  await a.goto(url+"/#notes");
  await expect(a.getByPlaceholder("Search").first()).toBeVisible({timeout:12000});
  await post(ep("planner"),{requestId:randomUUID(),expectedRevision:(await get(ep("planner"))).revision,change:{action:"notes",
    data:{id:randomUUID(),title:"Shared decisions",color:"iris",body:"Test text",project:"",pinned:true}}});
  await expect(a.getByText("Shared decisions",{exact:true}).first()).toBeVisible({timeout:8000});
  console.log("Project and note synced across active pages.");
  await b.context().setOffline(true);
  await a.waitForTimeout(400);
  const data = await get(ep("todos"));
  await post(ep("todos"),create("Saved while away",data.revision));
  await b.context().setOffline(false);
  await b.evaluate(()=>window.dispatchEvent(new Event("online")));
  await expect(b.getByRole("checkbox",{name:"Saved while away"})).toBeVisible({timeout:8000});
  await stop();
  await expect(a.getByRole("button",{name:/Atlas Host · Reconnecting/})).toBeVisible({timeout:10000});
  await start();
  await expect(a.getByRole("button",{name:/Atlas Host · Connected/})).toBeVisible({timeout:12000});
  assert.equal((await get(ep("todos"))).items.length,2);
  assert.equal((await get("/api/companies"))[0].id,companyId);
  assert.deepEqual(errors,[]);
  console.log("Offline catch-up, host restart and persistence passed.");
  if (process.argv.includes("--idle")) {
    const client = await b.context().newCDPSession(b);
    await client.send("Performance.enable");
    const duration = async () => (await client.send("Performance.getMetrics")).metrics
      .find(m=>m.name==="TaskDuration").value;
    await delay(1500);
    let polls=0, writes=0;
    b.on("request", r=>{
      if(r.url().includes("/api/host/changes")) polls++;
      if(r.method()==="POST") writes++;
    });
    const before = await duration(), startTime = Date.now();
    await delay(32000);
    console.log("Idle Home tab, elapsed ms",Date.now()-startTime,"main thread task ms",
      Math.round(1000*((await duration())-before)),"change checks",polls,"POST requests",writes);
    assert(polls>=1 && polls<=3);
    assert.equal(writes,0);
  }
  writeFileSync(registry,JSON.stringify({...c,devices:[]}));
  await expect(b.getByText(/This device has no access/)).toBeVisible({timeout:22000});
  assert.equal((await fetch(url+ep("todos"))).status,403);
  console.log("Revoked active tab returned to the access screen.");
}
main().catch(async e=>{
  console.error(e);
  if(proof) for (const [i,p] of [a,b].entries()) await p?.screenshot({path:join(proof,"failed"+i+".png")}).catch(()=>{});
  process.exitCode = 1;
}).finally(async()=>{ await browser?.close(); await stop(); rmSync(root,{recursive:true,force:true}); });
