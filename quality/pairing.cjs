// Device identities and desktop IPC are simulated. Exercise real setup assets,
// the owner component, ticket lifecycle and decisions without touching a host.
const { chromium,expect }=require("@playwright/test");
const { build }=require("esbuild");
const path=require("node:path"),fs=require("node:fs");
const proof=process.env.ATLAS_QA_EVIDENCE;
const host={name:"Studio",id:"host"}, device={name:"Laptop",id:"laptop"};
const config={devices:[host]};
async function main(){
  const {moduleAt}=await import("../tests/modules.mjs");
  const {pairing}=await moduleAt("src/host-pairing.ts");
  let time=Date.now(),connected=false;
  const broker=pairing((c,d)=>c.devices.push(d),()=>time);
  const component=await build({stdin:{contents:`
    import {createRoot} from "react-dom/client";
    import {PairingInbox} from "./src/studio/PairingInbox";
    createRoot(document.querySelector("main")).render(<PairingInbox/>);`,resolveDir:process.cwd(),loader:"tsx"},
    write:false,jsx:"automatic",bundle:true,platform:"browser"});
  const browser=await chromium.launch();
  try{
    const client=await browser.newPage({viewport:{width:1440,height:900}});
    const owner=await browser.newPage({viewport:{width:1100,height:740}});
    const shot=async(p,name)=>{if(proof){await p.waitForTimeout(300);await p.screenshot({path:path.join(proof,name+".png")});}};
    const origin="https://studio.demo.ts.net:8461";
    const info=()=>({...host,origin,...broker.status(config,device)});
    await client.exposeFunction("ipc",(act)=>{
      if(act==="initial")return {};
      if(act==="discover")return {self:device.name,hosts:[info()]};
      if(act==="connect"){connected=info().state==="approved";return {};}
      if(act==="pair")broker.action(config,device,"pair");
      if(act==="unpair")broker.action(config,device,"cancel");
      return info();
    });
    await client.addInitScript(()=>{window.setup={request:window.ipc};});
    await client.route("https://setup.invalid/**",route=>{
      const file=new URL(route.request().url()).pathname.slice(1);
      if(["modes.html","setup.js","modes.css"].includes(file))return route.fulfill({path:path.join("desktop",file)});
      if(file.startsWith("dist/web/")&&fs.existsSync(file))return route.fulfill({path:file});
      return route.abort();
    });
    await owner.route(origin+"/**",async route=>{
      const req=route.request(),u=new URL(req.url());
      if(u.pathname==="/")return route.fulfill({contentType:"text/html",body:'<body style="display:grid;place-items:center;background:#04101a;color:#cbe4f3;font:16px/1.5 system-ui"><main style="width:560px"></main></body>'});
      if(req.method()==="POST"){
        expect(req.headers()["x-atlas-pair"]).toBe("1");
        return route.fulfill({status:broker.action(config,host,u.pathname.slice("/api/host/".length)),json:{}});
      }
      return route.fulfill({json:{requests:broker.inbox(config,host)}});
    });
    await client.goto("https://setup.invalid/modes.html");
    await client.locator("#connect").click();
    await expect(client.locator("#hosts .card")).toHaveCount(1);
    await shot(client,"discovery");
    for(const action of ["Decline","Approve"]){
      await client.locator("#hosts .card").click();
      await client.locator("#pair-action").click();
      await expect(client.locator("#digits")).toBeVisible();
      const digits=await client.locator("#digits").textContent();
      await owner.goto(origin);
      await owner.addScriptTag({content:component.outputFiles[0].text});
      await expect(owner.getByText(digits,{exact:true})).toBeVisible();
      if(action==="Approve"){await shot(client,"matching");await shot(owner,"inbox");}
      await owner.getByRole("button",{name:action}).click();
      if(action==="Decline"){
        await expect(client.locator("#pair-title")).toHaveText("Request declined",{timeout:9000});
        expect(connected).toBe(false);time+=61000;
        await client.locator("#pair-action").click();
      }else await expect.poll(()=>connected,{timeout:9000}).toBe(true);
    }
    console.log("Simulated two-device flow passed. Discovery, code match, decline, retry, approval and auto-open.");
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
