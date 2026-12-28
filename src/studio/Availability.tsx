import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CloudOff, RefreshCw } from "lucide-react";
import { useStudio } from "./state";

// A lost local server is distinct from a disconnected provider. Do not retry
// writes here. Their editors retain the original request IDs for safe retries.
export function Availability() {
  const { workspace, masked } = useStudio();
  const client = useQueryClient();
  const [status, set] = useState<"healthy" | "offline" | "replaced" | "recovery">("healthy");
  const check = useRef(() => {});
  const covered = useRef(masked);
  useEffect(() => {
    covered.current = masked;
    if (!masked) check.current();
  }, [masked]);
  useEffect(() => {
    let timer: number | undefined,
      attempt = 0,
      stopped = false,
      pending = false,
      disconnected = false;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void probe(), Math.min(30000, 2000 * 2 ** attempt++));
    };
    function recovery() {
      if (stopped) return;
      disconnected = false;
      window.clearTimeout(timer);
      set("recovery");
    }
    async function probe() {
      if (stopped || pending || !disconnected || covered.current || document.hidden) return;
      pending = true;
      try {
        const response = await fetch("/api/companies", {
          cache: "no-store",
          signal: AbortSignal.timeout(4500),
        });
        if (response.status === 503 && (await response.json().catch(() => ({})))?.code === "startup-recovery")
          return recovery();
        if (!response.ok) throw Error();
        const companies = await response.json();
        if (!Array.isArray(companies)) throw Error();
        if (stopped) return;
        disconnected = false;
        attempt = 0;
        window.clearTimeout(timer);
        if (companies[0]?.id !== workspace.id) {
          set("replaced");
          return;
        }
        set("healthy");
        void client.invalidateQueries({ queryKey: ["atlas-home"] });
      } catch {
        if (!stopped) schedule();
      } finally {
        pending = false;
      }
    }
    const fail = () => {
      if (disconnected) return;
      disconnected = true;
      set("offline");
      schedule();
    };
    check.current = probe;
    window.addEventListener("atlas:local-unreachable", fail);
    window.addEventListener("atlas:recovery-required", recovery);
    window.addEventListener("online", probe);
    document.addEventListener("visibilitychange", probe);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener("atlas:local-unreachable", fail);
      window.removeEventListener("atlas:recovery-required", recovery);
      window.removeEventListener("online", probe);
      document.removeEventListener("visibilitychange", probe);
    };
  }, [workspace.id, client]);
  if (status === "healthy") return null;
  const replaced = status === "replaced";
  const recovery = status === "recovery";
  return (
    <aside className="st-availability" role="status">
      <CloudOff size={17} />
      <span>
        {recovery
          ? "The workspace needs recovery. Copy any unsaved drafts first."
          : replaced
            ? "Workspace changed. Save any drafts separately before reloading."
            : "Can’t reach Atlas. Showing the last loaded data. Retrying…"}
      </span>
      <button className="st-btn" onClick={() => (replaced || recovery ? location.reload() : check.current())}>
        <RefreshCw size={14} />
        {recovery ? "Open recovery" : replaced ? "Reload" : "Retry now"}
      </button>
    </aside>
  );
}
