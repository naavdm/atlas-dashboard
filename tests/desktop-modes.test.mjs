import {test} from "node:test";
import assert from "node:assert/strict";
import {moduleAt} from "./modules.mjs";
import net from "../desktop/network.cjs";
const origin="https://core.personal.ts.net:8461";
const status={BackendState:"Running",User:{"1":{LoginName:"test@example.invalid"}},
  Self:{ID:"a",HostName:"client",UserID:1,DNSName:"client.personal.ts.net."},
  Peer:{a:{ID:"b",HostName:"core",DNSName:"core.personal.ts.net.",UserID:1},
    b:{ID:"c",HostName:"core",DNSName:"other.personal.ts.net.",UserID:2}}};
test("address parsing rejects unsafe origins, credentials and arbitrary paths",()=>{
  assert.equal(net.address(origin+"/"),origin);
  assert.equal(net.address("core.personal.ts.net:8461/LOCAL/workspace/home"),origin);
  for(const s of ["https://core.personal.ts.net","http://core.personal.ts.net:8461",origin+"@evil.test",
    origin+"?key=1",origin+"/..",origin+"/callback",origin+"/#secret","https://u@core.personal.ts.net:8461",
    "localhost:8461","127.0.0.1:8461","core.personal.ts.net.evil.org:8443","core.personal.ts.net:65536","file:///tmp"])
    assert.throws(()=>net.address(s));
});
test("same-owner inventory and stored identity pin reject a renamed host",()=>{
  const n=net.inventory(status);
  assert.equal(n.members.length,2);
  assert.equal(net.match(n,origin,"b").target.id,"b");
  assert.throws(()=>net.match(n,origin,"old"));
  assert.throws(()=>net.match(n,origin.replace("core","other")));
  assert.throws(()=>net.inventory({...status,BackendState:"Stopped"}));
});
test("refuse existing Serve, Funnel and foreground routes",()=>{
  const busy={TCP:{"8461":{}}};
  for(const v of [busy,{Foreground:{x:busy}},{AllowFunnel:{"core.personal.ts.net:8461":true}},
      {Web:{"core.personal.ts.net:8461":{}}}])assert.throws(()=>net.reserve(v,origin));
  net.reserve({TCP:{"443":{}}},origin);
});
test("host check never follows redirects and requires an approved device",async()=>{
  const session=(body,status=200)=>({fetch:async(url,options)=>{
    assert.equal(url,origin+"/api/host/devices");
    assert.equal(options.redirect,"error");
    assert.equal(options.credentials,"omit");
    return Response.json(body,{status});
  }});
  await assert.rejects(net.probe(session({},403),origin),/approval/);
  await assert.rejects(net.probe(session({devices:[]}),origin));
  await net.probe(session({device:"test",devices:[{name:"test",current:true}]}),origin);
});
test("Windows loopback check requires exact outbound port pair and service process",async()=>{
  const {ownsConnection}=await moduleAt("src/windows-proxy.ts");
  const table=" TCP    127.0.0.1:4567  127.0.0.1:4321   ESTABLISHED  876\r\n";
  const service="SERVICE_NAME: Tailscale\r\n     PID                : 876\r\n";
  assert(ownsConnection(table,service,4567,4321));
  assert(!ownsConnection(table,service,4321,4567));
  assert(!ownsConnection(table,service.replace("876","888"),4567,4321));
  assert(!ownsConnection(table.replace("127.0.0.1","127.0.0.2"),service,4567,4321));
  assert(!ownsConnection(table,"",4567,4321));
});
