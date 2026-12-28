import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import network from "../desktop/network.cjs";
const { pairing, grant }=await moduleAt("src/host-pairing.ts");
const host={id:"a",name:"Host"},desktop={id:"b",name:"Desktop"},phone={id:"c",name:"Phone"};
const base={address:"example",owner:"test",devices:[host,desktop]};
test("only the host can approve a verified requester, once",()=>{
  const config=structuredClone(base);
  const p=pairing((c,d)=>c.devices.push(d));
  assert.equal(p.status(config,phone).state,"available");
  assert.equal(p.action(config,phone,"pair"),200);
  const pending=p.status(config,phone);
  assert.match(pending.code,/^\d{6}$/);
  assert.equal(p.action(config,phone,"pair"),200);
  assert.deepEqual(p.status(config,phone),pending);
  assert.equal(p.inbox(config,phone),undefined);
  assert.equal(p.inbox(config,desktop),undefined);
  const [ticket]=p.inbox(config,host);
  assert.equal(ticket.code,pending.code);
  assert.equal(ticket.name,"Phone");
  assert(!("id" in ticket));
  const path="requests/"+ticket.key+"/approve";
  for(const d of [desktop,phone])assert.equal(p.action(config,d,path),403);
  assert.equal(p.action(config,host,path),200);
  assert.equal(p.status(config,phone).state,"approved");
  assert.equal(p.action(config,host,path),410);
  assert.deepEqual(config.devices,[host,desktop,phone]);
  config.devices.pop();
  assert.equal(p.status(config,phone).state,"available");
});
test("cancel, decline, cooldown, expiry and restart never grant access",()=>{
  let now=0;
  const p=pairing(()=>assert.fail(),()=>now);
  const request=()=>{
    assert.equal(p.action(base,phone,"pair"),200);
    return "requests/"+p.inbox(base,host)[0].key;
  };
  const path=request();
  assert.equal(p.action(base,host,path+"/decline"),200);
  assert.equal(p.action(base,host,path+"/approve"),410);
  assert.equal(p.status(base,phone).state,"declined");
  assert.equal(p.inbox(base,host).length,0);
  now+=60001;
  const key=request();
  p.action(base,phone,"cancel");
  assert.equal(p.action(base,host,key+"/approve"),410);
  assert.equal(p.action(base,phone,"pair"),429);
  now+=10001;
  const old=request();
  assert.equal(pairing(()=>{}).status(base,phone).state,"available");
  now+=300001;
  assert.equal(p.action(base,host,old+"/approve"),410);
  assert.equal(p.status(base,phone).state,"available");
});
test("grant preserves concurrent changes, blocks duplicate names, owner swaps and conflicting edits",t=>{
  const dir=mkdtempSync(join(tmpdir(),"atlas-pair-test-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,"devices.json");
  writeFileSync(file,JSON.stringify(base));
  grant(file,base,phone);
  grant(file,base,{id:"d",name:"Laptop"});
  assert.deepEqual(JSON.parse(readFileSync(file)).devices.map(d=>d.id),["a","b","c","d"]);
  if(process.platform!=="win32")assert.equal(statSync(file).mode&0o077,0);
  assert.throws(()=>grant(file,base,{id:"new",name:"PHONE"}));
  assert.throws(()=>grant(file,{...base,owner:"other"},phone));
  writeFileSync(file+".edit","");
  assert.throws(()=>grant(file,base,phone));
});
test("discovery filters other owners, expired and offline peers and uses only default or pinned ports",async()=>{
  const device=(id,UserID=1)=>({ID:id,HostName:id,DNSName:id+".demo.ts.net.",Online:true,UserID});
  const net=network.inventory({BackendState:"Running",Self:device("self"),User:{1:{LoginName:"owner"}},Peer:{
    a:device("core"),b:device("other",2),c:{...device("old"),Expired:true},d:{...device("offline"),Online:false},e:device("nohost")}});
  const seen=[];
  const result=await network.discover(net,{mode:"connect",origin:"https://core.demo.ts.net:9999",id:"core"},async(origin,action)=>{
    seen.push([origin,action]);if(origin.includes("core")&&origin.endsWith("9999"))return {state:"approved"};throw Error();
  });
  assert.equal(result.hosts.length,1);
  assert.equal(result.hosts[0].name,"core");
  assert.deepEqual(seen.map(([url])=>url).sort(),["core:8461","core:9999","nohost:8461","self:8461"].map(s=>"https://"+s.replace(":",".demo.ts.net:")));
  assert(seen.every(([,action])=>action==="discovery"));
  assert.throws(()=>network.parseHost({app:"atlas-host",version:1,state:"pending"}));
  assert.throws(()=>network.parseHost({app:"unrelated",version:1,state:"approved"}));
  assert.deepEqual(network.parseHost({app:"atlas-host",version:1,state:"approved",devices:[1]}),{state:"approved"});
});

test("a registry reorder cannot transfer approval authority during a session",()=>{
  const broker=pairing(()=>assert.fail(),Date.now,host.id);
  assert.equal(broker.action(base,phone,"pair"),200);
  const ticket=broker.inbox(base,host)[0];
  const changed={...base,devices:[desktop,host]};
  assert.equal(broker.inbox(changed,desktop),undefined);
  assert.equal(broker.action(changed,desktop,"requests/"+ticket.key+"/approve"),403);
  assert.equal(broker.status(base,phone).state,"pending");
});
