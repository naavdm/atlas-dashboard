const {run,expect,assert,save}=require("./harness.cjs");
const {check}=require("./audit.cjs");
run(async({p,visit,button,label,shot,ready,restart,companyId})=>{
 await p.addInitScript({path:require.resolve("axe-core")});
 const leaked=[];
 p.on("request",r=>{
   if((r.postData()||"").includes("23107") || r.url().includes("23107"))leaked.push(r.method());
 });
 await p.addInitScript(()=>{
   window.testReads=0;
   window.atlasWearable={read:async key=>{
     if(key!=="connect"&&key!=="helper")return null;
     const day=new Date().toLocaleDateString("en-CA");
     window.testReads++;
     return {id:"helper",modified:window.testReads,rows:{steps:{day,value:23107},bodyBattery:{day,value:70+window.testReads},stress:{day,value:21},restingHeartRate:{day,value:52}}}
   }};
 });
 const readState=()=>p.evaluate(id=>new Promise((resolve,reject)=>{
  const db=indexedDB.open("atlas-twin");
  db.onsuccess=()=>{const r=db.result.transaction("workspaces").objectStore("workspaces").get(id);
  r.onsuccess=()=>{db.result.close();resolve(r.result)};r.onerror=()=>reject(r.error)};
 }),companyId);
 await visit("/#personal");
 await button("Manage wearables").click();
 await button("Garmin Connect").click();
 await p.getByText("How updates work").click();
 await expect(p.locator(".ws-permission")).toContainText("unofficial");
 await shot("garmin");
 await button("Find local Garmin data").click();
 const list=p.locator(".ws-readings");
 await expect(list).toContainText("Steps");
 await list.getByRole("button",{name:/Steps/}).click();
 await label("Save only selected metrics").check();
 const audits={};
 for (const [width,height] of [[320,700],[390,844],[768,980],[1440,940]]) {
  await p.setViewportSize({width,height});
  assert(await p.locator("dialog[open]").evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  audits[width]=await check(p);await shot("choice-"+width);
 }
 save("audit.json",audits);
 await button("Save to Home").click();
 await button("Keep tracker history on this device").click();
 await expect(p.locator("#main-content")).toContainText("History on");
 const initial=await readState();
 assert(!initial.data.rows.steps);assert(!initial.history[0].values.steps);assert.equal(initial.trackerMetrics.length,3);
 await p.getByRole("combobox",{name:"Tracker history limit"}).selectOption("7");
 await expect.poll(async()=>(await readState()).trackerLimit).toBe(7);
 await label("Only check my tracker file on request").click();
 await expect(label("Only check my tracker file on request")).toBeChecked();
 await expect.poll(async()=>(await readState()).trackerManual).toBe(true);
 await button("Manage wearables").click();
 await button("Refresh file").click();
 await expect.poll(async()=>(await readState()).data.rows.bodyBattery.value).toBe(72);
 assert(!(await readState()).data.rows.steps);
 await p.keyboard.press("Escape");
 await restart();await visit("/");
 await expect(p.locator(".tw")).toContainText("72");
 await expect(button("Reading times")).toHaveAttribute("title",/Saved to Atlas/);
 await button("Reading times").click();
 await expect(p.getByRole("dialog")).toContainText("measurement times");
 await p.keyboard.press("Escape");
 await p.getByRole("link",{name:"Personal",exact:true}).click();
 await shot("privacy");
 await button("Remove all readings on this device").click();
 await button("Confirm removal").click();
 await expect.poll(async()=>!!(await readState()).data).toBe(false);
 const state=await readState();
 assert(!state.trackerMetrics&&!state.history&&!state.manualLog&&!state.trackerManual);
 assert.deepEqual(leaked,[]);
 assert.deepEqual(Object.values(audits).flat().filter(x=>["serious","critical"].includes(x.impact)),[]);
 console.log("Simulated local reader, device-only filtering, history, refresh consent, no outgoing values, restart and removal passed");
});
