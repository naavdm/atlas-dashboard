const el=id=>document.getElementById(id);
let busy=false, state={}, retry;
function stopRetry(){clearTimeout(retry);}
for(const ev of ["pointerdown","keydown","input"]) document.addEventListener(ev,stopRetry,true);
function retrySaved(wait=6000) {
  retry=setTimeout(async()=>{
    if(busy||el("join").hidden)return;
    const r=await request("resume",null,"Reconnecting to your host…");
    if(r?.error && !el("join").hidden) retrySaved(Math.min(60000,wait*2));
  },wait);
}
function message(text,error=false){
  el("status").textContent=text||"";
  el("status").classList.toggle("error",error);
  el("status").hidden=!text;
  if(text)el("status").scrollIntoView({block:"nearest"});
}
async function request(action,value,pending){
  if(busy)return;
  busy=true;
  const controls=[...document.querySelectorAll("button:not(:disabled),input:not(:disabled),select:not(:disabled)")];
  controls.forEach(b=>b.disabled=true);
  message(pending);
  try{
    const result=await window.setup.request(action,value);
    message(result?.error,!!result?.error);
    return result?.error && !["initial","resume"].includes(action) ? null : result;
  }catch{message("Couldn’t open this workspace. Please try again.",true);}
  finally{busy=false;controls.forEach(b=>b.disabled=false);}
}
let generation=0, watcher, revision;
function reset(){
  clearTimeout(watcher);
  stopRetry();
  return ++generation;
}
async function scan(){
  const mine=reset();
  el("finder").hidden=false;
  el("pairing").hidden=true;
  el("summary").textContent="Looking for Atlas hosts…";
  el("hosts").replaceChildren();
  el("scan").disabled=true;
  const data=await window.setup.request("discover").catch(()=>({error:"Can’t check Tailscale right now."}));
  if(mine!==generation)return;
  el("scan").disabled=false;
  if(data.error){el("summary").textContent=data.error;return;}
  el("summary").textContent=data.hosts.length?"Available hosts":"No Atlas hosts found";
  el("approval").textContent=(data.partial?"Some devices didn’t respond. ":"")+
    (data.hosts.length?"Connecting from "+data.self:"Check that the host is awake and running Atlas. For a custom port, use its private address.");
  for(const item of data.hosts){
    const row=document.createElement("button"),label=document.createElement("span"),name=document.createElement("b");
    row.className="card"+(item.state==="approved"?"":" pending");
    name.textContent=item.name;
    const hint={approved:"Open workspace",available:"Request access",pending:"View pairing code",declined:"Request declined"};
    label.append(name,new URL(item.origin).hostname.split(".")[0]+" · "+hint[item.state]);
    row.append(label);row.onclick=()=>choose(item);
    el("hosts").append(row);
  }
}
async function choose(item){
  if(busy)return;
  const mine=reset();
  el("scan").disabled=false;
  if(item.state==="approved")return request("connect",item,"Opening your workspace…");
  const info=await window.setup.request("inspect",item).catch(()=>({error:"Can’t reach this host."}));
  if(mine!==generation)return;
  if(info.error){
    // Older hosts have no discovery endpoint but can still confirm a saved approval.
    if(!item.id)return request("connect",item,"Verifying private access…");
    message(info.error,true);el("scan").disabled=false;return;
  }
  present(info);
}
function present(host){
  const mine=reset();
  message("");
  if(host.state==="approved")return request("connect",host,"Opening your workspace…");
  el("back").textContent="← Hosts";
  el("finder").hidden=true;el("pairing").hidden=false;
  const waiting=host.state==="pending",declined=host.state==="declined";
  el("pair-title").textContent=waiting?"Match this code":declined?"Request declined":"Join "+host.name+"?";
  el("pair-detail").textContent=waiting?"Open Atlas on "+host.name+" and approve only if both screens show the same code.":
    declined?"Your workspace hasn’t changed. Wait a minute before trying again.":
    "Request full workspace access from "+host.name+". You’ll confirm a six-digit code on the host computer.";
  el("digits").hidden=!waiting;
  el("digits").textContent=host.code||"";
  el("pair-help").textContent=waiting?"Expires at "+new Date(host.expires).toLocaleTimeString()+". Atlas opens automatically after approval.":new URL(host.origin).host;
  const button=el("pair-action");
  button.textContent=waiting?"Cancel request":declined?"Back to hosts":"Request access";
  button.onclick=async()=>{
    if(declined)return display("connect");
    reset();
    const result=await request(waiting?"unpair":"pair",host,waiting?"Cancelling…":"Requesting access…");
    if(!result){button.textContent="Check access again";button.onclick=()=>choose(host);return;}
    if(waiting)return display("connect");
    present(result);
  };
  if(!waiting)return;
  async function poll(){
    if(mine!==generation)return;
    const result=await window.setup.request("inspect",host).catch(()=>({error:"Connection lost."}));
    if(mine!==generation)return;
    if(result.error){message("Reconnecting to the host…");}
    else if(result.state!=="pending" || host.code!==result.code)return present(result);
    else message("");
    watcher=setTimeout(poll,result.error?5500:2800);
  }
  watcher=setTimeout(poll,2300);
}
async function display(mode){
  reset();
  message("");
  el("back").textContent="← All modes";
  el("chooser").hidden=!!mode;
  el("join").hidden=mode!=="connect";
  el("share").hidden=mode!=="host";
  el("back").hidden=!mode;
  el("cancel").hidden=!state.canClose;
  if(mode==="connect"){
    el("url").value=state.origin||"";
    el("manual").open=!!state.origin;
    el("approval").textContent="";
    void scan();
  }
  if(mode==="host"){
    el("ready").hidden=true;el("retry").hidden=true;
    const data=await request("devices",null,"Checking Tailscale…");
    if(!data){el("retry").hidden=false;return;}
    revision=data.revision;
    el("ready").hidden=false;
    el("domain").textContent="https://"+data.domain+":";
    el("port").value=data.port;
    el("port").disabled=data.configured;
    el("start").textContent=data.running?"Save device access":data.configured?"Resume hosting":"Start hosting";
    el("hostTitle").textContent=data.running?"Manage devices":"Host on "+data.name;
    el("devices").replaceChildren();
    for(const device of data.peers){
      const label=document.createElement("label"),box=document.createElement("input"),text=document.createElement("span"),name=document.createElement("b");
      label.className="device";
      box.type="checkbox";box.checked=device.approved;box.value=device.id;
      name.textContent=device.name;
      text.append(name,device.domain.split(".")[0]+" · "+(device.online?"Online":"Offline"));
      label.append(box,text);el("devices").append(label);
    }
    if(!data.peers.length)el("devices").textContent="Only this computer. Add other devices in Tailscale first.";
  }
}
el("back").onclick=()=>display(!el("join").hidden&&!el("pairing").hidden?"connect":"");
el("scan").onclick=()=>{message("");void scan();};
el("cancel").onclick=()=>request("cancel");
el("standalone").onclick=()=>request("standalone",null,"Opening your local workspace…");
el("connect").onclick=()=>display("connect");
el("host").onclick=el("retry").onclick=()=>display("host");
el("url").onkeydown=e=>{if(e.key==="Enter")el("open").click();};
el("open").onclick=()=>choose({origin:el("url").value});
el("start").onclick=()=>request("host",{revision,port:el("port").value,ids:[...document.querySelectorAll("#devices input:checked")].map(b=>b.value)},"Checking your private host…");
(async()=>{
  state=await request("initial")||{};
  await display(state.page||"");
  if(state.error){
    message(state.error,true);
    if(!state.canClose && state.mode==="connect" && !el("join").hidden) {
      el("approval").textContent+=" Atlas will retry automatically until you edit this form.";
      retrySaved();
    }
  }
})();
