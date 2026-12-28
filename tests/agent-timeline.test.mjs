import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";
import { makeHermesHistory } from "./hermes-history-fixture.mjs";
import { makeOpenClaw } from "./openclaw-fixture.mjs";

const { getJobs, actionable, observedRuns, runStats, jobTimestamp, agentDirectory, usageByJob } =
  await moduleAt("src/studio/operations.ts");
const timestamp = (ms) => new Date(ms).toISOString();
const snapshot = (row) => ({sources:[row]});
const list = (row) => getJobs(undefined,snapshot(row));
const directory = (record, ...jobs) => agentDirectory(undefined,snapshot(record),jobs,[]);
const named = (row,name) => list(row).find(j => j.name === name);

async function local(t,source) {
  const local = await isolated(t);
  const old = process.env.ATLAS_USER_HOME;
  process.env.ATLAS_USER_HOME = local.root;
  t.after(() => {
    if (old) process.env.ATLAS_USER_HOME = old;
    else delete process.env.ATLAS_USER_HOME;
  });
  const config = {id:randomUUID(), label:source,source,enabled:true,minutes:0,target:""};
  const read = async (extra={}) => {
    const row=(await local.send("connections",{action:"connect",config:{...config,...extra}})).sources[0];
    assert(!row.error,row.error);
    assert.doesNotMatch(JSON.stringify(row),/never-send|private-/);
    return row;
  };
  return {...local,config,read};
}
function writeLedger(file,work) {
  const db=new DatabaseSync(file);
  try {work(db);} finally {db.close();}
}

test("Hermes later execution outranks the schedule snapshot without leaking messages or double-counting",async t=>{
  const {root,companyId,read}=await local(t,"hermes");
  const file=await makeHermesHistory(root);
  const jobs=join(root,".hermes","cron","jobs.json");
  const state=JSON.parse(await readFile(jobs,"utf8"));
  const at=Date.now()-1_000_000;
  const sticky=timestamp(at-9_900_000);
  Object.assign(state.jobs[0],{last_status:"ok",last_failure:{at:sticky,detail:"never-send"}});
  state.jobs[4].last_status="delivery_failed";
  state.jobs.push({id:"old",name:"No date",last_status:"ok",last_run_at:timestamp(Date.now()+1_000_000),
    last_failure:{at:timestamp(Date.now()+1_000_001),detail:"never-send"}});
  state.jobs.push({id:"stop",name:"Stopped",last_status:"cancelled",last_run_at:timestamp(at-1_000)});
  await writeFile(jobs,JSON.stringify(state));
  writeLedger(file,db=>{
    const add=db.prepare("INSERT INTO executions VALUES (?,?,?,?,?,?)");
    add.run("never-send",timestamp(at-50_000),timestamp(at),"failed",null,"never-send");
    add.run("never-send",timestamp(at-240_000),null,"running",null,"never-send");
  });
  const before=await readFile(file);
  const schedules=await read();
  const old=named(schedules,"Daily checks");
  assert.equal(old.status,"success");
  assert.equal(runStats(old).lastFailure,sticky);
  assert.equal(runStats(old).failed,0,"Sticky metadata must not become an extra attempt");
  assert.equal(named(schedules,"No date").last,null);
  assert.equal(named(schedules,"No date").lastFailureAt,undefined);
  assert.equal(named(schedules,"Stopped").notice,"cancelled");
  assert.equal(named(schedules,"Stopped").status,"skipped");
  const full=await read({executionLog:true});
  const current=named(full,"Daily checks");
  assert.equal(current.status,"failed");
  assert.equal(current.last,timestamp(at));
  assert.equal(current.durationMs,50_000);
  assert(!current.runningSince);
  assert(actionable(current));
  const stats=runStats(current);
  assert.equal(stats.lastFailure,timestamp(at));
  assert.equal(stats.lastSuccess,full.data.runLog.find(o=>o.result==="success").at);
  assert.equal(stats.total,3);
  assert.equal(stats.rate,33.3);
  assert.equal(observedRuns(snapshot(full)).filter(r=>r.name===current.name).length,6);
  assert(!actionable(named({...full,error:"Offline"},"Daily checks")));
  const running=named(full,"Working");
  assert.equal(running.status,"running");
  assert.equal(running.notice,undefined);
  assert.equal(running.previousNotice,"delivery-failed");
  assert(!actionable(running));
  assert.equal(jobTimestamp(running),running.runningSince);
  assert.notEqual(jobTimestamp(running),running.last);
  const row={agent:"Hermes · cron",jobId:running.id,origin:full.config.id,at:timestamp(10000),total:3};
  assert.equal(directory(full,row)[0].last,Date.parse(running.runningSince));
  assert.equal(usageByJob([row]).get(running.id)[0],row);
  assert.equal(named({...full,error:"Offline"},"Working").runningSince,undefined);
  assert.deepEqual(await readFile(file),before,"Read must not modify the execution database");
  assert.doesNotMatch(await readFile(join(root,companyId,"connections.json"),"utf8"),/never-send|lastFailureAt|observations|runLog/);
});

test("bounded Hermes history surfaces truncation, keeps the newest run and refuses to replace a newer real error with a stale pass",async t=>{
  const {root,read}=await local(t,"hermes");
  const file=await makeHermesHistory(root);
  const end=Date.now()-120_000;
  writeLedger(file,db=>{
    const add=db.prepare("INSERT INTO executions VALUES (?,?,?,?,?,?)");
    db.exec("BEGIN");
    for(let i=0;i<1002;i++){
      const when=end-2000*i;
      add.run("never-send",timestamp(when-1000),timestamp(when),"completed",null,"never-send");
    }
    db.exec("COMMIT");
  });
  const row=await read({executionLog:true});
  assert.equal(row.data.runLog.length,500);
  assert.match(row.data.warnings.join(" "),/500 results/);
  const recent=named(row,"Daily checks");
  assert.equal(recent.last,timestamp(end));
  assert.equal(recent.status,"success");
  assert.equal(runStats(recent).passed,500);
  const reported=row.data.jobs[0];
  reported.status="failed";
  reported.last=timestamp(end+1000);
  reported.notice=undefined;
  const newer=named(row,"Daily checks");
  assert.equal(newer.status,"failed");
  assert.equal(runStats(newer).lastFailure,reported.last);
  assert(actionable(newer));
});

test("OpenClaw reconciles starts, finished records, missing counters and paused activity conservatively",async t=>{
  const {root,read}=await local(t,"openclaw");
  const file=await makeOpenClaw(root);
  const start=Date.now()-120_000;
  writeLedger(file,db=>{
    db.exec("UPDATE cron_jobs SET running_at_ms=last_run_at_ms");
  });
  const first=(await read()).data.jobs[0];
  assert.equal(first.status,"success");
  assert.equal(first.runningSince,undefined);
  writeLedger(file,db=>{
    db.prepare("UPDATE cron_jobs SET running_at_ms=?").run(start);
    db.prepare("INSERT INTO cron_run_logs VALUES ('private-store','private-id',4,?,'error','private-session',?,30000,'Unit','AI',NULL,'never-send')")
      .run(start+30000,start);
  });
  const before=await readFile(file);
  const partial=await read({history:true});
  const failed=list(partial)[0];
  assert.equal(failed.status,"failed");
  assert.equal(failed.last,timestamp(start));
  assert.equal(failed.runningSince,undefined);
  assert.equal(failed.durationMs,30_000);
  assert.equal(runStats(failed).lastFailure,failed.last);
  assert.equal(runStats(failed).failed,2);
  assert.equal(runStats(failed).passed,1);
  assert.equal(partial.data.usage.length,2);
  assert(failed.limitedUsage);
  assert.deepEqual(await readFile(file),before);
  writeLedger(file,db=>db.prepare("UPDATE cron_jobs SET running_at_ms=?").run(start+60_000));
  const running=list(await read({history:true}))[0];
  assert.equal(running.status,"running");
  assert.equal(jobTimestamp(running),timestamp(start+60_000));
  assert.equal(running.durationMs,undefined);
  writeLedger(file,db=>{
    db.prepare("UPDATE cron_jobs SET running_at_ms=?, enabled=0").run(start+500_000);
    db.prepare("UPDATE cron_run_logs SET run_at_ms=? WHERE seq=3").run(start+500_000);
  });
  const paused=await read({history:false});
  assert.equal(paused.data.usage.length,1);
  assert.match(paused.data.warnings.join(" "),/future OpenClaw/);
  const tracker=list(paused)[0];
  assert.equal(tracker.enabled,false);
  assert(!actionable(tracker));
  assert.equal(tracker.status,"failed");
  assert.equal(tracker.history,undefined);
});

test("manual history stays chronological and does not round a failed execution to 100 percent",()=>{
  const results=[{result:"success",at:timestamp(1000)},{result:"failed",at:timestamp(3000)},
    {result:"skipped",at:timestamp(2000)}];
  const row={id:randomUUID(),title:"Local",enabled:true,next:null,history:results};
  const tracker=getJobs({jobs:[{data:row}]})[0];
  assert.equal(tracker.status,"failed");
  assert.equal(runStats(tracker).lastFailure,timestamp(3000));
  assert.equal(runStats(tracker).lastSuccess,timestamp(1000));
  assert.equal(runStats(tracker).history[0].result,"failed");
  assert.equal(results[0].result,"success","Editing guards must still receive the original unsorted record");
  const sequence=Array.from({length:500},(_,index)=>({result:index===0?"failed":"success",at:timestamp(100000-index)}));
  assert.equal(runStats({history:sequence}).rate,99.8);
  const past={...row,next:timestamp(3000)};
  assert.equal(getJobs({jobs:[{data:past}]},undefined,4000)[0].next,null);
  assert.equal(getJobs({jobs:[{data:past}]},undefined,1000)[0].next,past.next);
  assert.equal(getJobs({jobs:[{data:{...past,enabled:false}}]},undefined,1000)[0].next,null);
});

test("a missing OpenClaw event start does not turn its log write and schedule update into two runs",async t=>{
  const {root,read}=await local(t,"openclaw");
  const file=await makeOpenClaw(root);
  writeLedger(file,db=>db.exec("UPDATE cron_run_logs SET run_at_ms=NULL WHERE seq=3"));
  const source=await read({history:true});
  assert.match(source.data.warnings.join(" "),/comparable start times/);
  assert.equal(source.data.usage.length,2);
  assert.equal(observedRuns(snapshot(source)).length,3);
  assert.equal(runStats(list(source)[0]).passed,1);
});
