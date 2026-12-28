// Exercise encrypted backup transfer between the standalone browser and an
// empty host. Refuse existing routes. No path or URL to a real workspace.
const {run,assert,expect} = require("./harness.cjs");
const {spawn,execFileSync} = require("node:child_process");
const {once} = require("node:events");
const {join} = require("node:path");
const {tmpdir} = require("node:os");
const {mkdtempSync,readFileSync,rmSync} = require("node:fs");
const {setTimeout:delay} = require("node:timers/promises");
const port = process.argv[2];
if(!/^\d{4,5}$/.test(port)) throw Error("Specify an unused private test port.");
run(async ({p,b,visit,get,post,ep,button,label})=>{
  const task = "Retained on both machines";
  await post(ep("todos"),{action:"create",title:task,project:"",dueDate:null,id:crypto.randomUUID(),
    requestId:crypto.randomUUID(),expectedRevision:0});
  await visit("/");
  await p.getByRole("link",{name:"Settings",exact:true}).click();
  await button("Export").click();
  const pass = crypto.randomUUID();
  await label("Backup password").fill(pass);
  await label("Confirm password").fill(pass);
  const event = p.waitForEvent("download");
  await button("Download encrypted file").click();
  const file = await event, buffer = readFileSync(await file.path());
  assert(!buffer.includes(task));
  const root = mkdtempSync(join(tmpdir(),"atlas-encrypted-"));
  const env = {...process.env,ATLAS_HOST_DIR:root};
  let host;
  try {
    execFileSync(process.execPath,["host/atlas-host.mjs","init","",port],{env});
    const url = "https://"+JSON.parse(readFileSync(join(root,"devices.json"))).address;
    host = spawn(process.execPath,["host/atlas-host.mjs","run"],{env,stdio:["ignore","pipe","inherit"]});
    let started = false;
    host.stdout.on("data",s=>{ if(String(s).includes("Atlas Host listening at")) started = true; });
    for(let i=0;i<60&&!started&&host.exitCode===null;i++) await delay(250);
    assert(started);
    const target = await b.newPage();
    await target.goto(url);
    const btn = name=>target.getByRole("button",{name,exact:true});
    await btn("Restore backup").click();
    await target.getByLabel("Backup file",{exact:true}).setInputFiles({
      name:file.suggestedFilename(),mimeType:"application/octet-stream",buffer});
    await target.getByLabel("Backup password",{exact:true}).fill(pass);
    await btn("Check file").click();
    await target.getByLabel("Use this backup as my starting workspace").check();
    await btn("Restore workspace").click();
    await expect(target.getByRole("button",{name:"Atlas Host · Connected"})).toBeVisible({timeout:15000});
    const list = await (await fetch(url+"/api/companies")).json();
    const path = "/api/workspace/atlas/owner/todos/"+list[0].id;
    const remote = await (await fetch(url+path)).json();
    assert.equal(remote.items[0].title,task);
    assert.equal((await get(ep("todos"))).items[0].title,task);
    await target.close();
    console.log("Encrypted browser export and first-run restore both passed.");
  } finally {
    if(host && host.exitCode===null && host.signalCode===null) {
      const exited = once(host,"exit");
      host.kill();
      await exited;
    }
    rmSync(root,{recursive:true,force:true});
  }
});
