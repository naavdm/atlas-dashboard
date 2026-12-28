const {contextBridge,ipcRenderer} = require("electron");
if(window===window.top && location.protocol==="file:") {
  contextBridge.exposeInMainWorld("setup",{
    request:(action,value)=>ipcRenderer.invoke("atlas-setup",action,value),
  });
}
