import { PairingInbox } from "./PairingInbox";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CloudOff, Monitor, Network, Server } from "lucide-react";
import { Modal } from "./ui";

export const hosted = typeof document !== "undefined" && document.documentElement?.dataset?.atlasHost === "true";
type Device = { name: string; current: boolean; lastSeen: number | null };
type Link = "Connecting" | "Connected" | "Reconnecting" | "Workspace changed";

// A suspended tab catches up with one read on return. No polling of AI tools,
// no background mutation retries, no workspace data in the change signal.
export function useHostLink(id: string, masked: boolean) {
  const client = useQueryClient();
  const [link, set] = useState<Link>("Connecting");
  useEffect(() => {
    if (!hosted || masked) return;
    let cursor = "", failures = 0, closed = false, timer: number | undefined;
    let current: AbortController | undefined;
    const schedule = (ms: number) => {
      clearTimeout(timer);
      if (!closed && !document.hidden) timer = window.setTimeout(poll, ms);
    };
    async function poll() {
      if (closed || document.hidden || current) return;
      const request = current = new AbortController();
      try {
        const res = await fetch("/api/host/changes?since=" + encodeURIComponent(cursor), {
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(24000)]), cache: "no-store",
        });
        if (closed || request.signal.aborted) return;
        if (res.status === 403) {
          client.clear();
          location.replace("/");
          return;
        }
        if (!res.ok) throw Error();
        const result = await res.json();
        if (closed || request.signal.aborted) return;
        if (!result.version) throw Error();
        window.dispatchEvent(new CustomEvent("atlas:requests",{detail:result.pending || 0}));
        if (result.workspace !== id) {
          set("Workspace changed");
          window.dispatchEvent(new Event("atlas:local-unreachable"));
          return;
        }
        if (cursor !== result.version || failures) {
          cursor = result.version;
          window.dispatchEvent(new Event("atlas:host-change"));
          void client.invalidateQueries({ predicate: q => q.queryKey[0] === "atlas-home" &&
            ["todos", "planner", "deadlines", "calendars", "connections", "activity", "workspaces"].includes(String(q.queryKey[1])) });
        }
        failures = 0;
        set("Connected");
        schedule(180);
      } catch {
        if (closed || request.signal.aborted) return;
        set("Reconnecting");
        if (!failures) window.dispatchEvent(new Event("atlas:local-unreachable"));
        schedule(Math.min(20000, 1000 * 2 ** failures++));
      } finally {
        if (request === current) current = undefined;
      }
    }
    function resume() {
      current?.abort();
      current = undefined;
      clearTimeout(timer);
      if (!document.hidden) {
        cursor = "";
        schedule(20);
      }
    }
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    window.addEventListener("pageshow", resume);
    schedule(80);
    return () => {
      closed = true;
      clearTimeout(timer);
      current?.abort();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("pageshow", resume);
    };
  }, [client, id, masked]);
  return link;
}

export function HostConnection({ link }: { link: Link }) {
  const [count,pending]=useState(0);
  const [revision,reload]=useState(0);
  useEffect(()=>{
    const update=(e:Event)=>pending((e as CustomEvent).detail);
    window.addEventListener("atlas:requests",update);
    return ()=>window.removeEventListener("atlas:requests",update);
  },[]);
  const [open, show] = useState(false);
  const [devices, update] = useState<Device[]>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    async function read() {
      try {
        const r = await fetch("/api/host/devices", { signal: AbortSignal.any([request.signal, AbortSignal.timeout(5000)]) });
        if (!r.ok) throw Error();
        const value = await r.json();
        if (!request.signal.aborted) { update(value.devices); fail(false); }
      } catch {
        if (!request.signal.aborted) fail(true);
      }
    }
    void read();
    const timer = setInterval(read, 10000);
    return () => { request.abort(); clearInterval(timer); };
  }, [open, link, revision]);
  const label = "Atlas Host · " + link + (count ? " · Device request" : "");
  return <>
    {count>0 && <button className="st-btn primary" onClick={()=>show(true)}>{count} device request{count===1?"":"s"}</button>}
    <button className="home-icon-button" aria-label={label} title={label} onClick={() => show(true)}>
      {link === "Connected" ? <Network size={17} style={{color:"var(--accent, #39d9ed)"}} /> : <CloudOff size={17}/>}
    </button>
    {open && <Modal title="Atlas Host" close={() => show(false)}>
      <div className="st-stack">
        <strong><Server size={16}/> {location.hostname.split(".")[0]} · {link}</strong>
        <p>Tasks, projects, notes and plans are saved on the host. Your theme and privacy settings stay on this device.</p>
        <PairingInbox refresh={()=>{pending(n=>Math.max(0,n-1));reload(n=>n+1);}}/>
        <strong>Approved devices</strong>
        {failed ? <span role="status">Can’t check devices. Reconnecting…</span> : !devices ? <span>Checking devices…</span> :
          devices.map((d,i) => <div key={i} style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>
            <Monitor size={16}/><span>{d.name}{i === 0 && " · Host"}</span>
            <small style={{marginInlineStart:"auto"}}>{d.current ? "This device" : !d.lastSeen ? "No visit since startup" :
              "Last seen " + new Date(d.lastSeen).toLocaleString()}</small>
          </div>)}
        <p>Leave Tailscale running. If the connection drops, saved data stays visible in the open tab. Check any unsaved edits after reconnecting.</p>
        <button className="st-btn primary" onClick={() => show(false)}>Done</button>
      </div>
    </Modal>}
  </>;
}
