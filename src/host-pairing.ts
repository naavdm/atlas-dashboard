import { randomInt, randomUUID } from "node:crypto";
import { readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";

export type Device = { id: string; name: string };
export type Config = { address: string; owner: string; devices: Device[] };
type Ticket = { key: string; device: Device; code: string; expires: number; declined?: boolean };

// Every registry writer takes this same short, exclusive lock. Never overwrite
// a more recent desktop edit or grant against a different owner or host.
export function grant(file: string, expected: Config, device: Device) {
  const lock = file + ".edit";
  writeFileSync(lock, "", { flag: "wx", mode: 0o600 });
  try {
    const current: Config = JSON.parse(readFileSync(file, "utf8"));
    if (expected.address !== current.address || expected.owner !== current.owner ||
        !expected.devices[0] || expected.devices[0].id !== current.devices[0]?.id) throw Error();
    if (current.devices.some(d => d.id === device.id)) return;
    if (current.devices.length >= 201 ||
        current.devices.some(d => d.name.toLowerCase() === device.name.toLowerCase())) throw Error();
    current.devices.push(device);
    const tmp = file + "." + randomUUID();
    writeFileSync(tmp, JSON.stringify(current, null, 2), { flag:"wx", mode:0o600, flush:true });
    try { renameSync(tmp, file); } catch (e) { unlinkSync(tmp); throw e; }
  } finally { unlinkSync(lock); }
}

// Only the authenticated Tailscale identity can create a ticket for itself.
// The number is for visual comparison. It is never accepted as a credential.
export function pairing(save: (config: Config, d: Device) => void, now = Date.now, hostId?: string) {
  const isHost = (config:Config,d:Device) =>
    d.id === config.devices[0]?.id && (!hostId || d.id === hostId);
  const tickets = new Map<string, Ticket>();
  const cooldown = new Map<string, number>();
  function prune(config: Config) {
    for (const [id,t] of tickets)
      if (t.expires <= now() || config.devices.some(d=>d.id===id)) tickets.delete(id);
    for (const [id,until] of cooldown) if (until <= now()) cooldown.delete(id);
  }
  function status(config: Config, d: Device) {
    prune(config);
    const t = tickets.get(d.id);
    const state = config.devices.some(p=>p.id===d.id) ? "approved" :
      t?.declined ? "declined" : t ? "pending" : "available";
    return { app: "atlas-host", version: 1, state,
      ...(state === "pending" && t ? {code:t.code, expires:t.expires} : {}) };
  }
  function inbox(config: Config, d: Device) {
    prune(config);
    if (!isHost(config,d)) return;
    return Array.from(tickets.values()).filter(t=>!t.declined)
      .map(t=>({ key:t.key, name:t.device.name, code:t.code, expires:t.expires }));
  }
  function action(config: Config, d: Device, path: string) {
    const { state } = status(config,d);
    if (path === "pair" || path === "cancel") {
      if (path === "cancel") {
        if (state === "pending") tickets.delete(d.id);
      } else if (state === "available") {
        if (!config.devices.length || tickets.size >= 24 || cooldown.has(d.id)) return 429;
        const code = String(randomInt(100000,1000000));
        tickets.set(d.id,{key:randomUUID(),device:d,code,expires:now()+300000});
        cooldown.set(d.id,now()+10000);
      }
      return 200;
    }
    if (!isHost(config,d)) return 403;
    const match = /^requests\/([a-f0-9-]{36})\/(approve|decline)$/.exec(path);
    if (!match) return 404;
    const t = Array.from(tickets.values()).find(v=>v.key===match[1]&&!v.declined);
    if (!t) return 410;
    if (match[2] === "decline") {
      t.declined=true;
      t.expires=now()+60000;
    } else {
      try { save(config,t.device); } catch { return 409; }
      tickets.delete(t.device.id);
    }
    return 200;
  }
  return {status,inbox,action};
}

export const requestPage = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Atlas Host</title>
<style>
*{box-sizing:border-box}body{display:grid;place-items:center;min-height:100svh;margin:0;background:radial-gradient(ellipse at 30% 0%,#0b2b40,#030e16 68%);font:16px/1.55 system-ui;color:#dcf4ff}
main{width:min(92%,460px);padding:clamp(22px,6vw,42px);border-radius:24px;background:linear-gradient(130deg,#0c283b,#061a27);box-shadow:0 25px 80px #00101d99}
small{letter-spacing:.16em;color:#52ddeb}p{color:#a7c7d9}h1{font-size:28px;line-height:1.2}
strong{font-size:34px;letter-spacing:.18em;color:#5ee8f8}button{width:100%;border:0;border-radius:12px;padding:14px;color:#052130;background:#44dfed;font:inherit;font-weight:600;cursor:pointer}button:disabled{opacity:.6}
</style><main><small>ATLAS · PRIVATE WORKSPACE</small><h1>Connect this device</h1>
<p id="info" role="status">This device has no access. Checking your request…</p>
<strong id="code"></strong><p id="help"></p><button id="action" disabled>Request access</button></main>
<script src="/api/host/pairing.js"></script></html>`;

export const requestScript = `
const el=id=>document.getElementById(id);
let timer, pending=false, running=false;
async function check(action){
 if(running)return;
 running=true;
 clearTimeout(timer);
 const button=el("action");
 button.disabled=true;
 try{
  const r=await fetch("/api/host/"+(action||"discovery"),{method:action?"POST":"GET",headers:action?{"X-Atlas-Pair":"1"}:{},signal:AbortSignal.timeout(6000)});
  if(!r.ok)throw Error();
  const data=await r.json();
  if(data.state==="approved"){location.replace("/");return}
  const declined=data.state==="declined";
  el("info").textContent=declined?"The host declined this request. Try again in a minute.":data.state==="pending"?"Waiting for approval":"This device has no access. Ask to join this Atlas workspace.";
  pending=data.state==="pending";
  el("code").textContent=pending?data.code:"";
  el("help").textContent=pending?"On the host computer, open Atlas Host and approve the matching code within five minutes. This page will open automatically.":"Only the host computer can approve a new device.";
  button.textContent=pending?"Cancel request":declined?"Check again":"Request access";
  button.onclick=()=>check(pending?"cancel":declined?null:"pair");
  if(pending&&!document.hidden)timer=setTimeout(()=>check(),3000);
 }catch{
  el("info").textContent="Couldn’t check access. Wait a few seconds and try again.";
  button.textContent="Check again";button.onclick=()=>check();
 }finally{button.disabled=false;running=false}
}
document.addEventListener("visibilitychange",()=>{if(!document.hidden)check()});
check();`;
