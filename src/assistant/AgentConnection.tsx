import { useState } from "react";
import { CheckCircle2, CircleAlert, Plug } from "lucide-react";
import { type AgentCheck, explainAgent } from "./agent-check";
import { workspaceRequest } from "./device-client";

export function AgentConnection({
  path,
  project,
  name,
  agent,
  minutes,
  limit,
}: {
  path: string;
  project: string;
  name: string;
  agent: string;
  minutes: number;
  limit: (value: number) => void;
}) {
  const [result, set] = useState<AgentCheck>();
  const [state, show] = useState<"idle" | "checking" | "failed">("idle");
  const check = async () => {
    if (state === "checking") return;
    show("checking");
    set(undefined);
    try {
      const response = await workspaceRequest<AgentCheck>(
        path + "/agent/check",
        "POST",
        { project, name },
        12000,
      );
      set(response);
      show("idle");
    } catch {
      show("failed");
    }
  };
  const match = result?.state === "matched";
  return (
    <section className="aa-agent-check" aria-label="Agent connection">
      <div>
        <strong>{agent}</strong>
        <button type="button" disabled={state === "checking"} onClick={() => void check()}>
          <Plug />
          {state === "checking" ? "Checking…" : result ? "Check again" : "Check agent"}
        </button>
      </div>
      <div role="status" aria-live="polite">
        {state === "failed" ? (
          <p>Couldn’t check this project. Refresh Atlas and check the connection again.</p>
        ) : result ? (
          <>
            <small>
              {match ? <CheckCircle2 /> : <CircleAlert />}
              {match ? "Matched" : "Unverified"} · {new Date(result.at).toLocaleTimeString()}
            </small>
            <p>{explainAgent(result)}</p>
          </>
        ) : (
          <p>Check this project’s destination and time limit without sending a prompt.</p>
        )}
      </div>
      {match && result && minutes > result.maxMinutes && (
        <button type="button" onClick={() => limit(result.maxMinutes)}>
          Use {result.maxMinutes} min for this draft
        </button>
      )}
    </section>
  );
}
