import { useState } from "react";
import { ScanSearch } from "lucide-react";
import { localHints, type LocalHint } from "@shared/local-sources";
import { providers, type Connections } from "@shared/connections";
import { workspaceRequest } from "../api/workspace";
import { endpoint, useAction, useStudio } from "./state";
import { ErrorLine } from "./ui";

// User initiated and stateless. A hint says only that a standard folder exists.
export function DetectSources({
  data,
  connect,
}: {
  data: Connections;
  connect: (source: LocalHint["source"], target: LocalHint["target"], connectionId?: string) => void;
}) {
  const { workspace } = useStudio();
  const { run, busy, error } = useAction();
  const [results, found] = useState<LocalHint[]>();
  if (data.preview || !data.homeAvailable) return null;
  function detect() {
    void run(async () => {
      found(undefined);
      found(
        localHints.parse(
          await workspaceRequest(endpoint("detect-sources", workspace.id), "POST", {
            action: "detect",
          }),
        ),
      );
    });
  }
  return (
    <div className="st-stack st-detect">
      <div className="st-between">
        <small>
          Check standard folders on the computer running Atlas. This checks for Codex, Claude Code, Hermes and OpenClaw without opening files.
        </small>
        <button type="button" className="st-btn" onClick={detect} disabled={busy}>
          <ScanSearch size={16} aria-hidden />
          {busy ? "Checking folders…" : results ? "Check folders again" : "Find local tools"}
        </button>
      </div>
      <ErrorLine error={error} />
      {results && (
        <>
          <small role="status">
            {results.length
              ? "Review a folder to test access. A match does not confirm a working reader or quota access."
              : "No supported folders found. Check the OS user running Atlas. Linked, custom and inaccessible folders may be skipped. You can log usage manually in AI Usage."}
          </small>
          <div className="st-tools">
            {results.map(({ source, target }) => {
              const id = data.sources.find((s) => s.config.source === source && s.config.target === target)
                ?.config.id;
              return (
                <button
                  type="button"
                  key={source + target}
                  className="st-btn"
                  onClick={() => connect(source, target, id)}
                >
                  {id ? "Manage" : "Review"} {providers[source]}
                  {target && (target === "cli" ? " · CLI" : " · Desktop")}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
