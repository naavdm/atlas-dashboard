import "./base.css";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { AtlasSetupPage, WorkspaceProblem } from "./pages/AtlasSetupPage";
import type { Workspace } from "./studio/state";

declare global {
  interface Window {
    atlasFirstRead?: Promise<Response | null>;
  }
}

function App() {
  const [rechecking, setRechecking] = useState(false);
  const result = useQuery({
    queryKey: ["workspace"],
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: Infinity,
    queryFn: async (): Promise<Workspace[] | "recover"> => {
      const pending = window.atlasFirstRead;
      delete window.atlasFirstRead;
      const res = await (pending ?? fetch("/api/companies", { signal: AbortSignal.timeout(10000) }));
      if (!res) throw Error("Workspace unavailable");
      if (res.status === 503 && (await res.json().catch(() => ({})))?.code === "startup-recovery")
        return "recover";
      if (!res.ok) throw Error("Workspace unavailable");
      const data: unknown = await res.json();
      // No new setup is offered until a valid response confirms the store is empty.
      if (
        !Array.isArray(data) ||
        data.length > 1 ||
        data.some(
          (entry) =>
            !entry ||
            typeof entry.id !== "string" ||
            !entry.id ||
            typeof entry.name !== "string" ||
            typeof entry.quotaSources?.codex !== "boolean" ||
            typeof entry.quotaSources?.claude !== "boolean" ||
            (entry.preview !== undefined && typeof entry.preview !== "boolean"),
        )
      )
        throw Error("Workspace unavailable");
      return data;
    },
  });
  const workspace = result.data !== "recover" ? result.data?.[0] : undefined;
  const recovery = result.data === "recover";
  const first = result.isSuccess && !workspace && !recovery;
  async function checkAgain() {
    if (rechecking) return;
    setRechecking(true);
    const next = await result.refetch();
    if (next.isSuccess) document.dispatchEvent(new Event("atlas:launch-start"));
    setRechecking(false);
  }
  const [dialog, open] = useState<"backup" | "guide">();
  const [screen, start] = useState<typeof import("./Workspace")>();
  const [failed, fail] = useState(false);
  const required = !!(workspace || recovery || dialog);
  useEffect(() => {
    if (!required || screen) return;
    let active = true;
    import("./Workspace").then(
      (m) => {
        if (active) start(m);
      },
      () => {
        if (!active) return;
        fail(true);
        if (!first) document.dispatchEvent(new Event("atlas:launch-failed"));
      },
    );
    return () => {
      active = false;
    };
  }, [required, screen, first]);
  function close() {
    open(undefined);
    fail(false);
  }
  useEffect(() => {
    if (!first || dialog) return;
    function help(e: KeyboardEvent) {
      if (e.key !== "F1" || e.defaultPrevented || e.repeat || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      open("guide");
    }
    window.addEventListener("keydown", help);
    return () => window.removeEventListener("keydown", help);
  }, [first, dialog]);
  if (rechecking || result.isError) return <WorkspaceProblem waiting={rechecking} check={checkAgain} />;
  if (result.isPending) return null;
  if (recovery)
    return screen ? (
      <>
        <screen.GuideHost disabled={false} keys />
        <screen.StartupRecoveryPage />
      </>
    ) : null;
  if (workspace) return screen ? <screen.Home key={workspace.id} workspace={workspace} /> : null;
  return (
    <>
      <AtlasSetupPage restore={() => open("backup")} check={checkAgain} />
      {dialog &&
        (screen ? (
          dialog === "backup" ? (
            <screen.ImportBackup close={close} />
          ) : (
            <screen.Guide topic="start" close={close} />
          )
        ) : (
          <Opening failed={failed} close={close} />
        ))}
    </>
  );
}

// Backup and the full help viewer are requested only after an explicit action.
function Opening({ failed, close }: { failed: boolean; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="studio st-modal"
      aria-label="Opening Atlas"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="st-stack">
        <p role="status">
          {failed
            ? "Atlas couldn’t load this tool. Check your connection and reload to try again."
            : "Opening…"}
        </p>
        <div className="st-tools">
          <button type="button" className="st-btn" onClick={close}>
            {failed ? "Close" : "Cancel"}
          </button>
          {failed && (
            <button type="button" className="st-btn primary" onClick={() => location.reload()}>
              Reload Atlas
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}

// A local server and the desktop protocol work without internet. Browser
// connectivity only affects outbound requests made by individual adapters.
const client = new QueryClient({
  defaultOptions: { queries: { networkMode: "always" }, mutations: { networkMode: "always" } },
});
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <App />
  </QueryClientProvider>,
);
