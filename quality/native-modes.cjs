// Explicit Linux desktop test. Only use fresh temporary profiles and an unused
// private Tailscale port. No tool reads the user's desktop profile or account data.
const {_electron,expect}=require("@playwright/test");
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const {tmpdir}=require("node:os");
const executablePath=process.env.TEST_APP;
const port=process.argv[2];
if(!executablePath||!/^\d{4,5}$/.test(port)||process.platform!=="linux") throw Error("Set TEST_APP and specify a free Tailscale test port.");
const root=fs.mkdtempSync(path.join(tmpdir(),"atlas-desktop-qa-"));
const apps=new Set();
const profile=id=>path.join(root,id,"config","Atlas Dashboard");
const prefs=id=>path.join(profile(id),"mode.json");
const proof=process.env.ATLAS_QA_EVIDENCE;
const label="Native test task";
async function launch(id){
  const home=path.join(root,id);
  fs.mkdirSync(home,{recursive:true});
  const env={PATH:process.env.PATH,HOME:home,XDG_CONFIG_HOME:home+"/config",
    XDG_CACHE_HOME:home+"/cache",XDG_DATA_HOME:home+"/data",
    DISPLAY:process.env.DISPLAY,XAUTHORITY:process.env.XAUTHORITY,LANG:"en_US.UTF-8"};
  const app=await _electron.launch({executablePath,args:["--disable-gpu"],env,timeout:30000});
  apps.add(app);
  const p=await app.firstWindow({timeout:30000});
  p.setDefaultTimeout(18000);
  return {app,p};
}
async function close(app){await app.close();apps.delete(app);}
async function shot(p,key){
  if(proof){await p.waitForTimeout(500);await p.screenshot({path:path.join(proof,key+".png")});}
}
async function dashboard(app,host){
  const find=()=>app.windows().find(w=>w.url().startsWith(host+"/"));
  await expect.poll(()=>!!find(),{timeout:30000}).toBe(true);
  return find();
}
async function local(){
  const {p,app}=await launch("local");
  await p.locator("#host").waitFor();
  await shot(p,"modes");
  await p.locator("#connect").click();
  await p.locator("#manual summary").click();
  await expect(p.locator("#open")).toBeEnabled({timeout:12000});
  await p.locator("#url").fill("https://example.com");
  await p.locator("#open").click();
  await expect(p.locator("#status")).toContainText("private HTTPS");
  await p.locator("#back").click();
  await p.locator("#standalone").click();
  const local=await dashboard(app,"https://atlas.invalid");
  await expect(local.getByText("Welcome to Atlas",{exact:true})).toBeVisible({timeout:20000});
  await local.getByText("Skip setup",{exact:false}).first().click();
  await expect(local.getByRole("button",{name:"Refresh workspace"})).toBeVisible({timeout:20000});
  await close(app);
  fs.unlinkSync(prefs("local")); // A pre-mode profile
  const next=await launch("local");
  await expect(next.p.getByRole("button",{name:"Refresh workspace"})).toBeVisible({timeout:20000});
  assert.equal(new URL(next.p.url()).origin,"https://atlas.invalid");
  await close(next.app);
  console.log("Standalone launch and upgrade retained an existing workspace.");
}
async function shared(){
  const first=await launch("server");
  await first.p.locator("#host").click();
  await expect(first.p.locator("#port")).toBeVisible({timeout:12000});
  await first.p.locator("#port").fill(port);
  assert.equal(await first.p.locator("#devices input:checked").count(),0);
  const origin=(await first.p.locator("#domain").textContent())+port;
  await first.p.locator("#start").click();
  const hosted=await dashboard(first.app,origin);
  await expect(hosted.getByText("Welcome to Atlas Host",{exact:true})).toBeVisible({timeout:20000});
  assert.equal(await hosted.evaluate(()=>typeof window.atlasWearable),"undefined");
  await hosted.getByText("Skip setup",{exact:false}).first().click();
  await expect(hosted.getByRole("button",{name:"Atlas Host · Connected"})).toBeVisible({timeout:20000});
  await close(first.app);
  const second=await launch("server");
  await expect(second.p.getByRole("button",{name:"Atlas Host · Connected"})).toBeVisible({timeout:20000});
  assert.equal(new URL(second.p.url()).origin,origin);
  console.log("Private host created and reopened from the stored selection.");
  const client=await launch("client");
  await client.p.locator("#connect").click();
  await client.p.locator("#manual summary").click();
  await expect(client.p.locator("#open")).toBeEnabled({timeout:12000});
  await client.p.locator("#url").fill(origin);
  await client.p.locator("#open").click();
  const remote=await dashboard(client.app,origin);
  await expect(remote.getByRole("button",{name:"Atlas Host · Connected"})).toBeVisible({timeout:20000});
  await expect.poll(()=>client.p.isClosed()).toBe(true);
  assert.equal(JSON.parse(fs.readFileSync(prefs("client"))).mode,"connect");
  assert(!fs.existsSync(path.join(profile("client"),"workspace")));
  await remote.getByRole("button",{name:"Add to-do"}).click({timeout:12000});
  await remote.getByPlaceholder("What needs doing?").fill(label);
  await remote.getByRole("button",{name:"Add task",exact:true}).click();
  await expect(second.p.getByRole("checkbox",{name:label,exact:true})).toBeVisible({timeout:10000});
  console.log("Client saved a task, host received it live.");
  await close(client.app);
  await close(second.app);
  const offline=await launch("client");
  await expect(offline.p.locator("#status")).toContainText("reach Atlas Host",{timeout:20000});
  assert(!fs.existsSync(path.join(profile("client"),"workspace")));
  const back=await launch("server");
  const resumed=await dashboard(offline.app,origin);
  await expect(resumed.getByRole("checkbox",{name:label,exact:true})).toBeVisible({timeout:16000});
  await shot(resumed,"connected");
  console.log("Saved host reconnected after an offline launch without creating local data.");
  await close(offline.app);
  await close(back.app);
}
(async()=>{
  try{await local();await shared();}
  finally{
    for(const app of apps)await close(app).catch(()=>{});
    fs.rmSync(root,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e.message);process.exitCode=1;});
