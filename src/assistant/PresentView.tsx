import { useLayoutEffect, useRef, useState } from "react";
import { MonitorPlay, MonitorStop } from "lucide-react";
import { workspaceRequest } from "./device-client";
import type { Frame } from "./contracts";

export type ScreenUpdate = { cursor: string; view?: Omit<Frame, "marks"> };

// Select coordinates explicitly. A draft label and any later additions to
// Frame must stay local until they have their own sharing rules.
function position({ asset, compare, step, zoom, x, y, passage, comparePassage }: Frame) {
  return { asset, compare, step, zoom, x, y, passage, comparePassage };
}

export function PresentView({ path, frame }: { path: string; frame: Frame }) {
  const [mode, set] = useState<"local" | "review" | "starting" | "live">("local");
  const [message, tell] = useState("");
  const latest = useRef(position(frame));
  const link = useRef<{ push: () => void; stop: () => void } | undefined>(undefined);
  useLayoutEffect(() => {
    latest.current = position(frame);
    link.current?.push();
  }, [frame]);
  useLayoutEffect(() => {
    const close = () => link.current?.stop();
    const hidden = () => {
      if (document.hidden) close();
    };
    window.addEventListener("pagehide", close);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", close);
      document.removeEventListener("visibilitychange", hidden);
      close();
    };
  }, [path]);
  function start() {
    if (document.hidden || link.current) return;
    const key = crypto.randomUUID();
    let closed = false,
      busy = false,
      n = 0,
      timer = 0,
      dirty = false;
    const send = (change: object) =>
      workspaceRequest<{ presenting?: boolean; stopped?: boolean }>(
        path + "/screen",
        "POST",
        { ...change, key },
        6000,
      );
    function stop() {
      if (closed) return;
      closed = true;
      link.current = undefined;
      clearTimeout(timer);
      set("local");
      // A late stop can only close the matching private key, never a new view.
      void send({ type: "stop" }).catch(() => {
        if (!link.current)
          tell("Couldn’t confirm the stop. The host expires an inactive presentation in 24 seconds.");
      });
    }
    function schedule(delay: number) {
      clearTimeout(timer);
      timer = window.setTimeout(() => void push(false), delay);
    }
    async function push(first: boolean) {
      if (closed || busy) return;
      dirty = false;
      busy = true;
      try {
        const result = await send(
          first ? { type: "begin", view: latest.current } : { type: "move", n: ++n, view: latest.current },
        );
        if (closed) {
          if (first) void send({ type: "stop" }).catch(() => {});
          return;
        }
        if (!result.presenting) throw Error("Check the connection to this workspace.");
        set("live");
        schedule(dirty ? 100 : 8000);
      } catch (e) {
        if (!closed) {
          stop();
          tell(e instanceof Error ? e.message : "Presentation interrupted. Start again to reconnect.");
        }
      } finally {
        busy = false;
      }
    }
    link.current = {
      push: () => {
        if (!dirty && !busy) schedule(100);
        dirty = true;
      },
      stop,
    };
    set("starting");
    tell("");
    void push(true);
  }
  return (
    <div className="aa-screen">
      {mode === "review" ? (
        <>
          <p>
            Show this saved visual and its comparison on other screens following this workspace. They can see
            zoom, focus and highlights. Save pins to share their labels.
          </p>
          <p>
            On the viewing screen, enable <strong>Follow new visuals</strong> in Voice and privacy and open
            Conversation. Changing visuals or leaving this view stops the presentation.
          </p>
          <button className="aa-main" onClick={start}>
            Start presenting
          </button>
          <button onClick={() => set("local")}>Cancel</button>
        </>
      ) : mode === "local" ? (
        <button
          onClick={() => {
            tell("");
            set("review");
          }}
        >
          <MonitorPlay />
          Present live
        </button>
      ) : (
        <button className="aa-danger" onClick={() => link.current?.stop()}>
          <MonitorStop />
          {mode === "live" ? "Stop presenting" : "Cancel connection"}
        </button>
      )}
      {message && <small role="status">{message}</small>}
    </div>
  );
}
