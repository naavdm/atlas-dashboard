// Optional command-line bridge. No credentials enter the browser or dashboard server.
import { homedir } from "node:os";
import { join } from "node:path";
import { lstat, mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { localDay, metricIds, parseSnapshot, type Readings } from "./shared/wearables";

class SyncError extends Error {}
const services = {
  whoop: ["https://api.prod.whoop.com/developer/v2/", ["recovery","cycle","activity/sleep"]],
  oura: ["https://api.ouraring.com/v2/usercollection/", ["daily_sleep","daily_readiness","daily_activity","sleep"]],
  polar: ["https://www.polaraccesslink.com/v3/users/", ["sleep","activities"]],
} as const;
type Service = keyof typeof services;
export async function collect(service: Service, token:string, transport=fetch) {
  if(!Object.hasOwn(services,service) || !token.trim()) throw new SyncError("Missing provider or access token.");
  const [base,paths]=services[service];
  const rows:Readings={};
  let skipped=0;
  for(const path of paths){
    const url=new URL(path,base);
    if(service==="oura"){
      const day=new Date();
      day.setDate(day.getDate()-3);
      url.searchParams.set("start_date",localDay(day));
      day.setDate(day.getDate()+4);
      url.searchParams.set("end_date",localDay(day));
    }
    if(service==="whoop") url.searchParams.set("limit","5");
    const result=await transport(url,{redirect:"error",signal:AbortSignal.timeout(15000),
      headers:{Accept:"application/json",Authorization:"Bearer "+token}});
    if(result.status===401) throw new SyncError("Authorization expired. Supply a new access token.");
    if(result.status===429) throw new SyncError("Provider rate limit reached. Try later.");
    if([204,403,404].includes(result.status)){skipped++;continue;}
    if(!result.ok) throw new SyncError("Provider request failed.");
    const body=await result.text();
    if(body.length>16*1024*1024) throw new SyncError("Provider response too large.");
    let parsed;
    try{parsed=parseSnapshot(body,service);}
    catch{skipped++;continue;}
    for(const id of metricIds){
      const row=parsed[id],old=rows[id];
      if(row && (!old || row.day>old.day || row.day===old.day && (row.at??"")>=(old.at??""))) rows[id]=row;
    }
  }
  const readings=metricIds.flatMap(metric=>{
    const row=rows[metric];
    return row?[{metric,value:row.value,calendarDate:row.day,observedAt:row.at}]:[];
  });
  if(!readings.length) throw new SyncError("No measurements. Check data sharing and access scopes.");
  return {readings,skipped};
}
async function main(){
  const [name,flag,...extra]=process.argv.slice(2);
  if(!Object.hasOwn(services,name) || flag && flag!=="--watch" || extra.length)
    throw new SyncError("Usage: node dist/wearable-sync.mjs oura|whoop|polar [--watch]");
  const key="ATLAS_"+name.toUpperCase()+"_TOKEN";
  const token=process.env[key];
  if(!token) throw new SyncError("Provide an authorized personal OAuth access token through "+key+".");
  delete process.env[key];
  const folder=join(homedir(),".atlas-wearable");
  await mkdir(folder,{mode:0o700,recursive:true});
  const stat=await lstat(folder);
  if(!stat.isDirectory() || process.getuid && (stat.uid!==process.getuid() || (stat.mode&0o077)!==0))
    throw new SyncError("Atlas requires a private snapshot folder.");
  const dest=join(folder,name+".json");
  do {
    const {readings,skipped}=await collect(name as Service,token);
    const tmp=join(folder,randomUUID()+".tmp");
    try{
      await writeFile(tmp,JSON.stringify({readings}),{mode:0o600,flag:"wx",flush:true});
      await rename(tmp,dest);
    }finally{await unlink(tmp).catch(()=>{});}
    console.log("Updated",dest);
    if(skipped) console.warn("Some endpoints were unavailable or returned no usable readings.");
    if(!flag) break;
    await wait(1800000);
  }while(true);
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  main().catch(error=>{
    // Do not log transport exceptions, headers or vendor responses.
    console.error(error instanceof SyncError ? error.message : "Sync failed. Check connectivity, file access and authorization.");
    process.exitCode=1;
  });
