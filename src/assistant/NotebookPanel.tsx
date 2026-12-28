import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { workspaceRequest } from "./device-client";
import type { Command, Snapshot } from "./contracts";
import type { DecisionPage } from "./notebook";
type Source = "conversation" | "notebook";
type Props = {
  workspace: string;
  project: string;
  name: string;
  path: string;
  write: (c: Command) => Promise<Snapshot>;
};
export function Notebook({ workspace, project, name, path, write }: Props) {
  const client = useQueryClient();
  const [from, set] = useState<Source>("conversation");
  const [data, show] = useState<DecisionPage>();
  const [offset, move] = useState(0);
  const [selected, select] = useState<DecisionPage["rows"][number]>();
  const [error, warn] = useState("");
  const [message, tell] = useState("");
  const [busy, wait] = useState(false);
  const heading = useRef<HTMLElement>(null);
  const gen = useRef(0);
  const saving = useRef(false);
  const destination = from === "conversation" ? "project notebook" : "Atlas history";
  function reset() {
    gen.current++;
    show(undefined);
    warn("");
    tell("");
    select(undefined);
    move(0);
  }
  async function view(source: Source, start = 0) {
    if (saving.current) return;
    reset();
    const n = gen.current;
    set(source);
    move(start);
    wait(true);
    try {
      const page = await workspaceRequest<DecisionPage>(path + "/history/notebook", "POST", {
        project,
        name,
        from: source,
        offset: start,
      });
      if (n === gen.current) show(page);
    } catch {
      if (n === gen.current) warn("Couldn’t open these decisions. Refresh the project and try again.");
    } finally {
      if (n === gen.current) wait(false);
    }
  }
  async function copy() {
    if (!selected || busy || saving.current) return;
    saving.current = true;
    wait(true);
    warn("");
    tell("");
    const n = gen.current;
    try {
      await write({ type: "copyDecision", project, name, from, entry: selected.id, proof: selected.proof });
      if (n === gen.current) tell("Decision copied to " + destination + ". Both records are independent.");
    } catch (e) {
      if (n === gen.current)
        warn((e instanceof Error ? e.message + " " : "") + "Check both records before retrying. No automatic retry.");
    } finally {
      saving.current = false;
      for (const kind of ["planner", "activity"])
        void client.invalidateQueries({ queryKey: ["atlas-home", kind, workspace] });
      select(undefined);
      show(undefined);
      wait(false);
      if (n === gen.current) heading.current?.focus();
    }
  }
  return (
    <details
      className="aa-activity aa-transfer aa-notebook"
      onToggle={(e) => {
        if (!e.currentTarget.open) {
          reset();
          wait(saving.current);
        }
      }}
    >
      <summary ref={heading}>
        Project notebook · {name}
        <ChevronDown aria-hidden="true" />
      </summary>
      <div className="aa-reference-form">
        <small>
          Copy one decision at a time. Review the text first. Images and conversation history stay where they
          are.
        </small>
        {!selected ? (
          <>
            <button disabled={busy} type="button" onClick={() => void view("conversation")}>
              Review Atlas decisions
            </button>
            <button disabled={busy} type="button" onClick={() => void view("notebook")}>
              Review notebook decisions
            </button>
            {data && (
              <>
                <strong>
                  {from === "conversation" ? "Atlas history" : "Project notebook"} · {data.count} available
                </strong>
                {data.conflict > 0 && (
                  <small>
                    {data.conflict} already linked or using the same ID. Existing records stay unchanged.
                  </small>
                )}
                {data.skipped > 0 && (
                  <small>
                    {data.skipped} omitted. Check for private content, duplicates or long entries.
                  </small>
                )}
                {data.rows.map((r) => (
                  <button type="button" key={r.id} onClick={() => select(r)}>
                    {r.title} · {new Date(r.at).toLocaleDateString()}
                  </button>
                ))}
                {offset > 0 && (
                  <button type="button" onClick={() => void view(from, Math.max(0, offset - data.pageSize))}>
                    Newer decisions
                  </button>
                )}
                {offset + data.pageSize < data.count && (
                  <button type="button" onClick={() => void view(from, offset + data.pageSize)}>
                    Older decisions
                  </button>
                )}
              </>
            )}
          </>
        ) : (
          <>
            <small>
              To {destination} · {name}
            </small>
            {from === "conversation" && <strong>{selected.title}</strong>}
            <p style={{ whiteSpace: "pre-wrap" }}>{selected.body}</p>
            {selected.attached && <small>The attached view stays in Atlas history.</small>}
            <small>
              {from === "conversation"
                ? "The copy appears in Projects and Notes. Clearing Atlas history won’t delete it."
                : "The copy becomes part of Atlas memory. Paired browsers can read it and enabled context sharing can send it to a model."}
            </small>
            <button type="button" disabled={busy} onClick={() => void copy()}>
              Copy to {destination}
            </button>
            <button type="button" disabled={busy} onClick={() => select(undefined)}>
              Cancel copy
            </button>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
      </div>
    </details>
  );
}
