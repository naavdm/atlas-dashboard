import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

async function load(entry) {
  const {outputFiles} = await build({entryPoints:[entry],bundle:true,write:false,platform:"node",format:"esm"});
  return import("data:text/javascript;base64,"+Buffer.from(outputFiles[0].contents).toString("base64"));
}
const {nextDay,taskLists,workDate} = await load("src/lib/task-list.ts");
const {nextOccurrence} = await load("src/shared/recurrence.ts");
const {validSettings,defaultSetting} = await load("src/shared/atlas-home-preferences.ts");

test("today excludes completed, undated and overdue tasks and respects project selection", () => {
  const tasks = [
    {id:1,project:"",dueDate:null},
    {id:2,project:"Orbit",dueDate:"2026-03-29"},
    {id:3,project:"Orbit",dueDate:"2026-03-28"},
    {id:4,project:"Mobile",dueDate:"2026-03-29"},
    {id:5,project:"Orbit",dueDate:"2026-03-29",completedAt:"2026-03-29T10:00:00Z"},
    {id:6,project:"Orbit",dueDate:"2026-03-30"},
  ];
  const ids = list => list.map(t=>t.id);
  const all = taskLists(tasks,null,"2026-03-29");
  assert.deepEqual(ids(all.open),[3,2,4,6,1]);
  assert.deepEqual(ids(all.today),[2,4]);
  assert.deepEqual(ids(all.done),[5]);
  assert.deepEqual(ids(taskLists(tasks,"Orbit","2026-03-29").today),[2]);
  assert.deepEqual(ids(taskLists(tasks,"","2026-03-29").open),[1]);
  assert.deepEqual(ids(taskLists(tasks,"Orbit","2026-03-30").today),[6]);
});

test("a future reservation is visible without changing a different due date",()=>{
  const t={dueDate:"2026-03-28",meta:{planned:"2026-03-30",block:{day:"2026-03-29",from:"09:00",until:"09:45"}}};
  assert.equal(workDate(t),"2026-03-28");
  assert.equal(workDate(t,"2026-03-28"),"2026-03-29");
  assert.equal(workDate(t,"2026-03-29"),"2026-03-30");
  assert.equal(workDate(t,"2026-03-30"),"");
  assert.deepEqual(taskLists([t],null,"2026-03-29").day,[t]);
  assert.deepEqual(taskLists([t],null,"2026-03-29").today,[]);
});

test("tomorrow handles daylight saving, leap days and year changes", () => {
  assert.equal(nextDay("2026-03-29"),"2026-03-30");
  assert.equal(nextDay("2026-10-25"),"2026-10-26");
  assert.equal(nextDay("2028-02-28"),"2028-02-29");
  assert.equal(nextDay("2026-12-31"),"2027-01-01");
});

test("today is opt-in and existing starting views remain valid", () => {
  assert.deepEqual(defaultSetting("todos"),["open"]);
  for (const choice of ["open","projects","today"]) assert.ok(validSettings({todos:[choice]}));
  assert.equal(validSettings({todos:["open","today"]}),false);
});

test("repeats stay on cadence when completed early, late or across DST", () => {
  const everyThree = {unit:"day",every:3};
  assert.equal(nextOccurrence("2026-03-27","2026-03-24",everyThree),"2026-03-30");
  assert.equal(nextOccurrence("2026-03-27","2026-04-02",everyThree),"2026-04-05");
  assert.equal(nextOccurrence("2026-03-27","2026-04-04",everyThree),"2026-04-05");
  assert.equal(nextOccurrence("2199-12-31","2199-12-31",everyThree),null);
});

test("selected weekdays use Monday-based weeks and respect multi-week intervals", () => {
  const routine = {unit:"week",every:2,weekdays:[0,2,4]};
  assert.equal(nextOccurrence("2026-12-14","2026-12-14",routine),"2026-12-16");
  assert.equal(nextOccurrence("2026-12-16","2026-12-18",routine),"2026-12-28");
  assert.equal(nextOccurrence("2026-12-14","2027-01-03",routine),"2027-01-11");
  assert.equal(nextOccurrence("2026-12-18","2026-12-18",{...routine,every:1,weekdays:[0,1,2,3,4]}),"2026-12-21");
});

test("monthly schedules recover their target day after short months", () => {
  const rule = {unit:"month",every:1,day:31};
  assert.equal(nextOccurrence("2028-01-31","2028-01-31",rule),"2028-02-29");
  assert.equal(nextOccurrence("2028-02-29","2028-02-29",rule),"2028-03-31");
  assert.equal(nextOccurrence("2028-01-31","2029-02-27",rule),"2029-02-28");
  assert.equal(nextOccurrence("2028-01-31","2029-02-27",{...rule,every:3}),"2029-04-30");
});

test("My Day includes plans and deadlines once each, respecting completion and project filters", () => {
  const today="2026-03-29";
  const task={project:"Orbit",meta:{planned:today}};
  const tasks=[task,{...task,dueDate:today},{dueDate:today},{...task,completedAt:"2026-03-29T10:00:00Z"},{dueDate:"2026-03-31"}];
  assert.equal(taskLists(tasks,null,today).day.length,3);
  assert.equal(taskLists(tasks,"Orbit",today).day.length,2);
  assert.equal(taskLists(tasks,null,"2026-03-30").day.length,0);
  assert.ok(validSettings({todos:["day"]}));
});
