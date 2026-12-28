import { useEffect, useState } from "react";

type Ticket = { key:string; name:string; code:string; expires:number };
export function PairingInbox({ refresh }: { refresh?:()=>void }) {
  const [list,set]=useState<Ticket[]>([]);
  const [error,warn]=useState("");
  const [busy,lock]=useState(false);
  useEffect(()=>{
    let closed=false, owner=true, reading=false;
    async function read(){
      if(document.hidden || !owner || reading || busy)return;
      reading=true;
      try{
        const r=await fetch("/api/host/requests",{signal:AbortSignal.timeout(6000),cache:"no-store"});
        if(r.status===403 || r.status===404){ owner=false; if(!closed)set([]); return; }
        if(!r.ok)throw Error();
        const result=await r.json();
        if(!closed)set(result.requests);
      }catch{ if(!closed)set([]); }
      finally{reading=false;}
    }
    void read();
    const timer=setInterval(read,7500);
    document.addEventListener("visibilitychange",read);
    return ()=>{closed=true; clearInterval(timer);document.removeEventListener("visibilitychange",read);};
  },[busy]);
  async function decide(ticket:Ticket,action:"approve"|"decline"){
    lock(true);warn("");
    try{
      const r=await fetch("/api/host/requests/"+ticket.key+"/"+action,{
        method:"POST",headers:{"X-Atlas-Pair":"1"},signal:AbortSignal.timeout(8000)
      });
      if(r.status===410)warn("That request expired or was already handled.");
      else if(r.status===409)warn("Check for a duplicate device name or a change to the device list. Then try again.");
      else if(!r.ok)throw Error();
      else refresh?.();
      set(old=>old.filter(t=>t.key!==ticket.key));
    }catch{warn("Couldn’t confirm the change. Check the device list before retrying.");}
    finally{lock(false);}
  }
  if(!list.length&&!error)return null;
  return <section aria-label="Device requests" style={{background:"rgba(41,187,209,.09)",padding:16,borderRadius:14,display:"grid",gap:12}}>
    {error&&<span role="alert">{error}</span>}
    {!!list.length&&<><strong>Device requests</strong>
      <span>Approve only if the code matches on your other device. It will have full access to this workspace.</span></>}
    {list.map(t=><div key={t.key} style={{display:"flex",alignItems:"center",flexWrap:"wrap",gap:10}}>
      <div style={{marginRight:"auto",overflowWrap:"anywhere"}}>
        <strong>{t.name}</strong> · <small>Until {new Date(t.expires).toLocaleTimeString()}</small>
        <div style={{fontSize:24,letterSpacing:4,fontVariantNumeric:"tabular-nums",color:"var(--accent,#51deed)"}}>{t.code}</div>
      </div>
      {(["decline","approve"] as const).map(a=><button type="button" disabled={busy} key={a}
        className={"st-btn"+(a==="approve"?" primary":"")} onClick={()=>void decide(t,a)}
        style={{cursor:"pointer",padding:"9px 14px",borderRadius:9,border:0,color:a==="approve"?"#06202e":"#cce8f8",background:a==="approve"?"#52deef":"#143247"}}>
        {a==="approve"?"Approve":"Decline"}</button>)}
    </div>)}
  </section>;
}
