const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: sleep } = require("node:timers/promises");
const run = promisify(execFile);
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const windows = process.platform === "win32";
const cli = windows ? path.join(process.env.ProgramFiles, "Tailscale", "tailscale.exe") :
  ["/usr/bin/tailscale","/usr/local/bin/tailscale","/snap/bin/tailscale"].find(p=>fs.existsSync(p));
const domainPattern = /^[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9-]{0,62}\.ts\.net$/i;
class Notice extends Error {}
function address(input) {
  const hint = "Use the private HTTPS address from Atlas Host, including its port.";
  if (typeof input !== "string" || input.length > 240 ||
      !/^(?:https:\/\/)?[a-z0-9.-]+(?::[0-9]{1,5})?(?:\/|\/LOCAL\/workspace\/home)?$/i.test(input.trim()))
    throw new Notice(hint);
  let u;
  try { u = new URL((/^https:/i.test(input.trim()) ? "" : "https://") + input.trim()); }
  catch { throw new Notice(hint); }
  if (!domainPattern.test(u.hostname) || Number(u.port) < 1024) throw new Notice(hint);
  return u.origin;
}
function write(file, value) {
  const temp = file + "." + crypto.randomUUID();
  try {
    fs.writeFileSync(temp, JSON.stringify(value), { flag:"wx", mode:0o600, flush:true });
    fs.renameSync(temp,file);
  } finally { fs.rmSync(temp,{force:true}); }
}
function read(file) {
  try {
    const s=fs.lstatSync(file);
    if(!s.isFile() || s.size>128*1024) throw Error();
    return JSON.parse(fs.readFileSync(file,"utf8"));
  } catch(e) {
    if(e.code==="ENOENT") return null;
    throw new Notice("Atlas couldn’t read its saved connection. Check the app profile.");
  }
}
async function ts(...args) {
  if (!cli || !fs.existsSync(cli)) throw new Notice("Install Tailscale on this computer and sign in first.");
  try {
    const {stdout}=await run(cli,[...args,"--json"],{windowsHide:true,timeout:6500,maxBuffer:8e6});
    return JSON.parse(stdout);
  } catch { throw new Notice("Open Tailscale and check that this computer is signed in."); }
}
function inventory(d) {
  const me=d.Self, login=d.User?.[me?.UserID]?.LoginName;
  if (!login || d.BackendState!=="Running" || !me?.ID) throw new Notice("Sign in to Tailscale with your personal account first.");
  const members=[me,...Object.values(d.Peer || {})].filter(p=>p.UserID===me.UserID && p.ID && !p.Expired)
    .map(p=>({id:p.ID,name:p.HostName,domain:p.DNSName?.replace(/\.$/,"").toLowerCase(),online:!!p.Online}))
    .filter(p=>domainPattern.test(p.domain));
  const self=members.find(p=>p.id===me.ID);
  if (!self) throw new Notice("Check the Tailscale computer name and HTTPS settings.");
  return {owner:digest(login),self,members};
}
function match(net, value, pinned) {
  const origin=address(value);
  const target=net.members.find(p=>p.domain===new URL(origin).hostname);
  if (!target) throw new Notice("Choose a Tailscale computer on your account. Check the address and account.");
  if (pinned && target.id!==pinned) throw new Notice("This address now points to a different computer. Check it before reconnecting.");
  return {origin,target};
}
// Fixed endpoint, OS-verified TLS, no cookies, redirects or user-provided paths.
function lookup(origin, action="discovery", timeout=5500) {
  if(!["discovery","pair","cancel"].includes(action))throw new Notice("Unknown pairing request.");
  const post=action!=="discovery";
  return new Promise((resolve,reject)=>{
    const error=()=>reject(new Notice("Can’t reach Atlas Host. Check Tailscale and try again."));
    const req=require("node:https").request(origin+"/api/host/"+action,{
      method:post?"POST":"GET",headers:post?{Origin:origin,"X-Atlas-Pair":"1"}:{},
      signal:AbortSignal.timeout(timeout),agent:false,
    },res=>{
      if(res.statusCode!==200 || !res.headers["content-type"]?.startsWith("application/json")){
        res.destroy();
        reject(new Notice(res.statusCode===429?"Wait a few seconds before requesting access again.":
          "This host does not support pairing. Check your Tailscale account and host version."));
        return;
      }
      let text="";
      res.setEncoding("utf8");
      res.on("data",chunk=>{text+=chunk;if(text.length>2048){res.destroy();error();}});
      res.on("error",error);
      res.on("end",()=>{
        try {resolve(parseHost(JSON.parse(text)));} catch {error();}
      });
    });
    req.on("error",error);
    req.end();
  });
}
function parseHost(v){
  if(v?.app!=="atlas-host" || v.version!==1 || !["approved","available","pending","declined"].includes(v.state))
    throw new Notice("This address didn’t respond as Atlas Host.");
  if(v.state==="pending"){
    if(typeof v.code!=="string"||!/^\d{6}$/.test(v.code)||!Number.isSafeInteger(v.expires))throw Error();
    return {state:v.state,code:v.code,expires:v.expires};
  }
  return {state:v.state};
}
async function discover(net,saved,check=lookup){
  const found=[],queue=[];
  if(saved?.mode==="connect"){
    const {origin,target}=match(net,saved.origin,saved.id);
    queue.push({target,origin});
  }
  for(const target of net.members){
    if(!target.online && target.id!==net.self.id)continue;
    const origin=address("https://"+target.domain+":8461");
    if(queue[0]?.origin!==origin)queue.push({target,origin});
  }
  const until=Date.now()+6500;
  async function worker(){
    while(queue.length && Date.now()<until){
      const {target,origin}=queue.shift();
      try{
        const result=await check(origin,"discovery",Math.min(2200,Math.max(1,until-Date.now())));
        found.push({name:target.name,origin,id:target.id,...result});
      }catch{/* An online device need not have Atlas installed. */}
    }
  }
  await Promise.all([worker(),worker(),worker(),worker()]);
  return {self:net.self.name,hosts:found.sort((a,b)=>a.origin.localeCompare(b.origin)),partial:queue.length>0};
}
async function probe(session,origin) {
  let res;
  try {
    res=await session.fetch(origin+"/api/host/devices",{
      method:"GET",cache:"no-store",credentials:"omit",redirect:"error",signal:AbortSignal.timeout(8500)
    });
  } catch { throw new Notice("Can’t reach Atlas Host. Check Tailscale, the port and whether the host is awake."); }
  if(res.status===403) throw new Notice("This computer needs approval. On the host, open Manage devices and approve this computer.");
  if(!res.ok || !res.headers.get("content-type")?.includes("application/json")) throw new Notice("This address didn’t respond as Atlas Host.");
  const info=await res.json().catch(()=>null);
  if(!info?.device || !Array.isArray(info.devices) || !info.devices.some(d=>d.current && d.name===info.device))
    throw new Notice("The response did not match Atlas Host. Check its address and port.");
}
const entry = p=>({id:p.id,name:p.name});
function reserve(routes,origin) {
  const {host,port}=new URL(origin);
  for(const r of [routes,...Object.values(routes.Foreground||{})]) {
    if (r.TCP?.[port] || r.Web?.[host] || r.AllowFunnel?.[host])
      throw new Notice("That port is already in use. Choose another or connect to the existing host.");
  }
}
function hostManager(profile,onFailure) {
  const root=path.join(profile,"shared-host");
  const file=path.join(root,"devices.json");
  let active;
  function verify(c,n) {
    if(c && (c.owner!==n.owner || c.devices?.[0]?.id!==n.self.id ||
        new URL(address("https://"+c.address)).hostname!==n.self.domain))
      throw new Notice("This shared workspace belongs to a different Tailscale identity. Switch accounts to continue.");
  }
  async function listing() {
    const n=inventory(await ts("status")), c=read(file);
    verify(c,n);
    const approved=c?.devices.slice(1)??[];
    const peers=n.members.filter(p=>p.id!==n.self.id);
    for(const old of approved) if(!peers.some(p=>p.id===old.id)) peers.push({...old,domain:"Unavailable",online:false});
    return {name:n.self.name,domain:n.self.domain,port:c ? new URL("https://"+c.address).port : "8461",
      running:!!active,configured:!!c,revision:digest(JSON.stringify(c)),peers:peers.map(p=>({...p,approved:approved.some(d=>d.id===p.id)}))};
  }
  function stop() {
    if(!active)return;
    const job=active;active=null;
    job.proxy?.kill(windows?"SIGTERM":"SIGINT");
    if(job.worker.connected) job.worker.disconnect();
    const timer=setTimeout(()=>{if(job.worker.exitCode===null && !job.worker.signalCode) job.worker.kill();},3500);
    timer.unref();
  }
  async function launch(port, ids, resume=false, revision) {
    const n=inventory(await ts("status"));
    const c=read(file);
    verify(c,n);
    if(resume && !c) throw new Notice("Host settings unavailable. Open Host a workspace to review this computer.");
    const origin=address("https://"+(c?.address || n.self.domain+":"+port));
    const selected=resume?c.devices.slice(1).map(d=>d.id):ids;
    if(!Array.isArray(selected)||selected.length>200||new Set(selected).size!==selected.length) throw new Notice("Review your device selection.");
    const devices=[entry(n.self), ...selected.map(id=>{
      const peer=n.members.find(p=>p.id===id) || c?.devices.find(p=>p.id===id);
      if(!peer || peer.id===n.self.id) throw new Notice("A computer changed. Refresh your list and try again.");
      return entry(peer);
    })];
    if(!active) reserve(await ts("serve","status"),origin);
    if(!fs.existsSync(root)) fs.mkdirSync(root,{mode:0o700});
    const dir=fs.lstatSync(root);
    if(!dir.isDirectory() || (process.getuid && (dir.uid!==process.getuid() || (dir.mode & 0o077))))
      throw new Notice("Atlas needs a private host folder in your app profile.");
    if(!resume){
      const lock=file+".edit";
      try{ fs.writeFileSync(lock,"",{flag:"wx",mode:0o600}); }
      catch{throw new Notice("Another device change is in progress. Try again.");}
      try{
        if(revision!==digest(JSON.stringify(read(file))))throw new Notice("Device access changed. Go back and reopen this list before saving.");
        write(file,{address:new URL(origin).host,owner:n.owner,devices});
      }finally{fs.unlinkSync(lock);}
    }
    if(active) return origin;
    const env={ELECTRON_RUN_AS_NODE:"1",HOME:root,ATLAS_HOST:"1",ATLAS_PORT:"0",ATLAS_TAILSCALE_BIN:cli,
      PATH: windows ? path.join(process.env.SystemRoot,"System32") : "/usr/bin:/bin"};
    if(windows) Object.assign(env,{SystemRoot:process.env.SystemRoot, USERPROFILE:root,
      TEMP:process.env.TEMP,TMP:process.env.TMP,LOCALAPPDATA:root,APPDATA:root});
    const worker=spawn(process.execPath,[path.join(__dirname,"dist/server.mjs")],
      {env,cwd:root,windowsHide:true,stdio:["ignore","ignore","ignore","ipc"]});
    const job=active={worker};
    let started=false;
    const lost=()=>{if(active===job){stop();if(started)onFailure();}};
    worker.once("error",lost);worker.once("exit",lost);
    try {
      const bound=await new Promise((ok,fail)=>{
        const timer=setTimeout(()=>fail(Error()),20000);
        worker.once("message",m=>{clearTimeout(timer);ok(m.port);});
        worker.once("error",()=>{clearTimeout(timer);fail(Error());});
        worker.once("exit",()=>{clearTimeout(timer);fail(Error());});
      });
      if(!Number.isInteger(bound)||active!==job) throw Error();
      const proxy=job.proxy=spawn(cli,["serve","--https="+new URL(origin).port,"http://127.0.0.1:"+bound],
        {windowsHide:true,stdio:"ignore"});
      proxy.once("error",lost);proxy.once("exit",lost);
      for(let i=0;i<20 && active===job;i++){
        await sleep(350);
        const routes=await ts("serve","status");
        if(Object.values(routes.Foreground||{}).some(r=>r.Web?.[new URL(origin).host]?.Handlers?.["/"]?.Proxy==="http://127.0.0.1:"+bound)){
          if(active!==job)break;
          started=true;
          return origin;
        }
      }
      throw Error();
    } catch {
      stop();
      throw new Notice("Couldn’t start a private host. Check Tailscale Serve access, HTTPS and the selected port.");
    }
  }
  return {listing,launch,stop,running:()=>!!active};
}
module.exports={lookup,parseHost,discover,address,inventory,ts,match,probe,hostManager,Notice,digest,write,read,reserve};
