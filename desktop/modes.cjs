const { app, BrowserWindow, Menu, dialog, ipcMain, session, screen, clipboard }=require("electron");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {discover,lookup,address,inventory,ts,match,probe,hostManager,Notice,digest,read,write}=require("./network.cjs");
const setupFile=path.join(__dirname,"modes.html");
const setupURL=pathToFileURL(setupFile).href;
const icon=path.join(__dirname,"icon.png");
function denyPermissions(s) {
  s.setPermissionRequestHandler((_w,_p,reply)=>reply(false));
  s.setPermissionCheckHandler(()=>false);
  s.setDevicePermissionHandler(()=>false);
}
function options() {
  const {width,height}=screen.getPrimaryDisplay().workAreaSize;
  return {title:"Atlas Dashboard",icon,backgroundColor:"#030e16",show:false,
    width:Math.min(width,1480),height:Math.min(height,940),
    minWidth:Math.min(width,660),minHeight:Math.min(height,480),
    titleBarStyle:"hidden",titleBarOverlay:{color:"#04121d",symbolColor:"#94bdd2",height:34}};
}
function nativeModes(profile, workspace, openStandalone) {
  const file=path.join(profile,"mode.json");
  let setup,main,choice,opening=false,error="",view="",quitting=false;
  let previousOrigin="";
  const managers=new Map();
  const host=hostManager(profile,()=>{
    if(!quitting && choice?.mode==="host"){
      error="Sharing stopped. Check Tailscale, then restart hosting here.";
      show("host");
    }
  });
  const fail=e=>e instanceof Notice?e.message:"Couldn’t open Atlas. Check your connection and try again.";
  const showWindow=w=>{if(w&&!w.isDestroyed()){if(w.isMinimized())w.restore();w.show();w.focus();}};
  function current(){return setup && !setup.isDestroyed()?setup:main;}
  function show(page="") {
    if(quitting)return;
    view=page;
    if(setup&&!setup.isDestroyed()){showWindow(setup);return;}
    const s=session.fromPartition("atlas-setup");
    denyPermissions(s);
    const w=setup=new BrowserWindow({...options(),parent:main,modal:!!main,
      webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,session:s,preload:path.join(__dirname,"setup-preload.cjs")}});
    w.webContents.setWindowOpenHandler(()=>({action:"deny"}));
    w.webContents.on("will-navigate",e=>e.preventDefault());
    w.webContents.on("will-attach-webview",e=>e.preventDefault());
    w.once("ready-to-show",()=>showWindow(w));
    w.on("close",e=>{if(opening&&!quitting)e.preventDefault();});
    w.on("closed",()=>{if(setup===w)setup=null;});
    void w.loadFile(setupFile);
  }
  function remoteSession(origin,id) {
    const key=origin+"|"+id;
    if(!managers.has(key)){
      const s=session.fromPartition("persist:atlas-host-"+digest(key));
      denyPermissions(s);
      s.webRequest.onBeforeRequest((d,cb)=>{
        let cancel=true;
        try {
          const u=new URL(d.url);
          cancel=u.origin!==origin || u.protocol!=="https:" || !!u.username || !!u.password;
        }catch{}
        cb({cancel});
      });
      managers.set(key,s);
    }
    return managers.get(key);
  }
  function connectedMenu() {
    if(!main || main.isDestroyed() || !choice?.origin)return;
    Menu.buildFromTemplate([
      {label:choice.mode==="host"?"Hosting on this computer":"Connected to "+new URL(choice.origin).hostname,enabled:false},
      {label:"Copy private address",click:()=>clipboard.writeText(choice.origin+"/")},
      ...(choice.mode==="host"?[{label:"Manage devices…",click:()=>show("host")}]:[]),
      {label:"Change workspace mode…",click:()=>show()},
      {type:"separator"},{role:"zoomIn"},{role:"zoomOut"},{role:"resetZoom"},{role:"togglefullscreen"},
      {type:"separator"},{label:host.running()?"Quit and stop hosting":"Quit",click:()=>app.quit()}
    ]).popup({window:main});
  }
  ipcMain.on("atlas-connected-menu",e=>{
    if(main&&!main.isDestroyed() && e.senderFrame===main.webContents.mainFrame &&
        e.senderFrame.url.startsWith(choice.origin+"/"))connectedMenu();
  });
  async function connected(origin,mode,net,pinned) {
    const {target}=match(net,origin,pinned);
    const s=remoteSession(origin,target.id);
    await probe(s,origin);
    if(quitting)return;
    if(main && choice?.origin===origin && choice.id===target.id && choice.mode===mode && !main.isDestroyed() && main.webContents.getURL().startsWith(origin+"/") && await main.webContents.executeJavaScript('document.documentElement.dataset.atlasHost==="true"').catch(()=>false)){
      setup?.destroy();showWindow(main);return;
    }
    const w=new BrowserWindow({...options(),webPreferences:{session:s,sandbox:true,contextIsolation:true,
      nodeIntegration:false,preload:path.join(__dirname,"connected-preload.cjs")}});
    const wc=w.webContents;
    wc.setWindowOpenHandler(()=>({action:"deny"}));
    wc.on("will-attach-webview",e=>e.preventDefault());
    for(const ev of ["will-frame-navigate","will-redirect"])wc.on(ev,e=>{
      if(!e.url?.startsWith(origin+"/"))e.preventDefault();
    });
    wc.on("before-input-event",(e,k)=>{
      if(k.type!=="keyDown")return;
      if(k.control&&k.key===",")connectedMenu();
      else if(k.key==="F11")w.setFullScreen(!w.isFullScreen());
      else return;
      e.preventDefault();
    });
    try {
      await wc.loadURL(origin+"/");
      if(wc.getURL().split("/")[2]!==new URL(origin).host ||
         !await wc.executeJavaScript('document.documentElement.dataset.atlasHost==="true"'))
        throw new Notice("Atlas Host did not open. Check device access and try again.");
      const record={mode,origin,id:target.id};
      write(file,record);
      const old=main;
      choice=record; main=w;
      setup?.destroy();showWindow(w);
      old?.destroy();
      if(mode!=="host")host.stop();
      wc.on("did-fail-load",(_e,code,_desc,_url,isMainFrame)=>{
        if(isMainFrame&&code!==-3&&w===main&&!quitting){
          error="The host is unavailable. Reconnect when it’s online.";
          show(mode);
        }
      });
      w.on("closed",()=>{if(main===w)main=null;});
    } catch(e){w.destroy();throw e;}
  }
  async function select(mode,value={},resume=false) {
    if(opening)return {error:"Atlas is already opening."};
    opening=true;
    const wasRunning=host.running();
    try {
      if(mode==="connect" && host.running() && choice?.mode==="host" && choice.origin===address(value.origin)){
        setup?.destroy();showWindow(main);return {};
      }
      if(main && (mode!==choice?.mode || mode==="connect")){
        const r=await dialog.showMessageBox(setup||main,{type:"question",title:"Change workspace",
          message:"Switch workspaces?",detail:"Save any open drafts first. Your workspaces stay separate."+
            (host.running()?" This will disconnect devices using this host.":""),
          buttons:["Switch workspace","Cancel"],defaultId:1,cancelId:1});
        if(r.response!==0)return {error:"Your current workspace is still open."};
      }
      if(mode==="standalone"){
        if(choice?.mode==="standalone" && main){setup?.destroy();return {};}
        const local=await openStandalone();
        const old=main;
        choice={mode};main=local;write(file,choice);
        setup?.destroy();old?.destroy();host.stop();
        return {};
      }
      const net=inventory(await ts("status"));
      const origin=mode==="host"?await host.launch(value.port,value.ids,resume,value.revision):address(value.origin);
      previousOrigin=origin;
      await connected(origin,mode,net,mode==="connect"?value.id:undefined);
      return {};
    } catch(e) {
      if(!wasRunning && mode==="host")host.stop();
      return {error:fail(e)};
    } finally {opening=false;}
  }
  ipcMain.handle("atlas-setup",async (e,action,value)=>{
    if(!setup || setup.isDestroyed() || e.senderFrame!==setup.webContents.mainFrame || e.senderFrame.url!==setupURL)
      return {error:"Open Atlas setup from the app."};
    try {
      if(action==="initial")return {mode:choice?.mode||"",origin:previousOrigin||choice?.origin||"",page:view,error,canClose:!!main};
      if(action==="resume" && !main && choice?.mode==="connect")
        return await select("connect",choice,true);
      if(action==="cancel"&&!opening){setup.close();return {};}
      if(action==="devices")return await host.listing();
      if(action==="discover")return await discover(inventory(await ts("status")),choice);
      if(["inspect","pair","unpair"].includes(action)){
        const net=inventory(await ts("status"));
        const saved=choice?.mode==="connect" && choice.origin===address(value.origin);
        const {origin,target}=match(net,value.origin,saved?choice.id:value.id);
        if(action!=="inspect" && value.id!==target.id)throw new Notice("Choose the host again.");
        const info=await lookup(origin,action==="inspect"?"discovery":action==="pair"?"pair":"cancel");
        return {name:target.name,id:target.id,origin,...info};
      }
      if(["standalone","connect","host"].includes(action)) {
        error="";
        if(action==="connect" && choice?.mode==="connect" && choice?.origin===address(value?.origin))
          return await select(action,choice,true);
        return await select(action,value);
      }
    } catch(e){return {error:fail(e)};}
    return {error:"Choose a workspace mode."};
  });
  app.on("before-quit",()=>{quitting=true;host.stop();});
  return {
    show,focus:()=>showWindow(current()),
    async start(){
      Menu.setApplicationMenu(null);
      try {
        choice=read(file);
        if(!choice && fs.existsSync(workspace) && fs.readdirSync(workspace).length)choice={mode:"standalone"};
        if(!choice){show();return;}
        if(!["standalone","connect","host"].includes(choice.mode)) throw Error();
        if(choice.mode==="standalone"){main=await openStandalone();return;}
        const result=await select(choice.mode,choice,true);
        if(result.error){error=result.error;show(choice.mode);}
      } catch(e) {if(choice?.mode==="standalone")throw e;error=fail(e);show();}
    }
  };
}
module.exports={nativeModes};
