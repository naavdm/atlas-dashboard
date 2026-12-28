import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, writeFile, rm, readFile, stat } from "node:fs/promises";
import { spawn, execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { request } from "node:http";
import { isolated } from "./local.mjs";

test("ordinary desktop has no Atlas Host APIs or manifest", async t => {
  const {send} = await isolated(t,null);
  for (const p of ["changes","devices","discovery","requests","pairing.js"]) await send("/api/host/"+p,undefined,404);
});

test("host isolates storage, rejects forged local proxy headers and supports offline revocation",
  {skip: process.platform !== "linux" || process.getuid() === 0, timeout:25000}, async t=>{
  const root = await mkdtemp(join(tmpdir(),"atlas-host-"));
  const file = join(root,"devices.json"), name = "test.example.ts.net:9999", login = "example@example.invalid";
  const config = { address:name,owner:createHash("sha256").update(login).digest("hex"),
    devices:[{id:"core",name:"Host"},{id:"desktop",name:"Desktop"}]};
  await writeFile(file,JSON.stringify(config),{mode:0o600});
  await writeFile(join(root,"workspace.json"),"unrelated data");
  const env = {PATH:process.env.PATH,HOME:root,ATLAS_HOST:"1",ATLAS_PORT:"0"};
  const proc = spawn(process.execPath,[resolve("dist/server.mjs")],{env,cwd:root,stdio:["ignore","pipe","inherit"]});
  t.after(async()=>{
    if (proc.exitCode===null && proc.signalCode===null) {
      const stopped = once(proc,"exit"); proc.kill(); await stopped;
    }
    await rm(root,{recursive:true,force:true});
  });
  const [msg] = await Promise.race([once(proc.stdout,"data"),once(proc,"exit")]);
  const port = Number(/^Atlas Host ready on (\d+)/.exec(String(msg))?.[1]);
  assert.ok(port);
  for(const path of ["/","/api/companies","/api/host/changes","/api/host/discovery","/api/host/requests","/api/host/devices","/atlas.webmanifest"]) {
    const status = await new Promise((ok,fail)=>{
      const r = request({hostname:"127.0.0.1",port,path,headers:{
        host:name,"X-Forwarded-Host":name,"X-Forwarded-Proto":"https","X-Forwarded-For":"100.80.90.10",
        "Tailscale-User-Login":login}},res=>{res.resume();ok(res.statusCode);});
      r.on("error",fail);r.end();
    });
    assert.equal(status,403);
  }
  execFileSync(process.execPath,["host/atlas-host.mjs","revoke","desktop"],{env:{...env,ATLAS_HOST_DIR:root}});
  assert.deepEqual(JSON.parse(await readFile(file,"utf8")).devices,config.devices.slice(0,1));
  assert.equal((await stat(file)).mode & 0o077,0);
  assert.equal((await stat(join(root,"shared-workspace"))).mode & 0o077,0);
  assert.equal(await readFile(join(root,"workspace.json"),"utf8"),"unrelated data");
});
