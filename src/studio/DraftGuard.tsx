import { useEffect, useMemo, useState } from "react";
import type { Planner, Item } from "@shared/planner";
import type { Todos } from "@shared/todos";

const names = {
  notes: "note",
  counters: "counter",
  links: "bookmark",
  routines: "routine",
  goals: "goal",
  events: "event",
  agents: "agent",
  jobs: "automation",
  usage: "usage entry",
  allowances: "allowance",
  widgets: "widget",
};
type Kind = keyof typeof names;
const human = (key: string) => key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
function describe(value: unknown, depth = 0): string {
  if (value === null || value === "" || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value))
    return value.length > 10
      ? value.length + " entries"
      : value.map((v) => describe(v, depth + 1)).join(", ") || "None";
  if (typeof value === "object")
    return depth > 2
      ? "More details"
      : Object.entries(value)
          .filter(([k, v]) => k !== "id" && v != null && v !== "")
          .map(([k, v]) => human(k) + " · " + describe(v, depth + 1))
          .join(" / ");
  return String(value);
}

// A completed focus timer, for example, advances the whole planner. Its
// revision should not lock an unrelated new note out of Save forever.
// Use only the latest revision whose edited record the owner has reviewed.
export function usePlannerDraft(
  data: Planner,
  kind: Kind,
  original: Item<Kind> | undefined,
  close: () => void,
  reset: () => void,
) {
  const [base, accept] = useState(original);
  const latest = base
    ? (data[kind] as { data: Item<Kind> }[]).find((r) => r.data.id === base.id)?.data
    : undefined;
  const changed = useMemo(() => {
    if (!base || !latest || latest === base) return [];
    return [...new Set([...Object.keys(base), ...Object.keys(latest)])]
      .filter((k) => JSON.stringify(Reflect.get(base, k)) !== JSON.stringify(Reflect.get(latest, k)))
      .map((k) => k.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase());
  }, [base, latest]);
  // An old series or tracker holds its own history. Reapplying that
  // stale array would also overwrite changes outside the edited fields.
  const protectedRows = changed.some((k) => ["exceptions", "history", "points", "values"].includes(k));
  const conflict =
    base && (!latest || changed.length) ? (
      <div className="st-stack st-inset" role="alert">
        {latest ? (
          <>
            <strong>The saved {names[kind]} changed</strong>
            <p>
              {protectedRows
                ? "New history was saved elsewhere. Copy your changes and reopen this entry to preserve that history."
                : "Review the saved changes before deciding which version to keep."}
            </p>
            <details className="st-fold">
              <summary>Review saved version</summary>
              <dl className="st-stack">
                {changed.map((key) => {
                  const name = Object.keys(latest).find((k) => human(k) === key);
                  return (
                    <div key={key}>
                      <dt className="st-dim">{key === "body" ? "Note text" : key}</dt>
                      <dd style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                        {name ? describe(Reflect.get(latest, name)) : "Removed"}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </details>
            <div className="st-tools">
              <button type="button" className="st-btn" onClick={close}>
                Discard draft
              </button>
              {!protectedRows && (
                <button
                  type="button"
                  className="st-btn"
                  onClick={() => {
                    accept(latest);
                    reset();
                  }}
                >
                  Keep my draft
                </button>
              )}
            </div>
          </>
        ) : (
          <p>This {names[kind]} has been deleted. Copy your draft before closing.</p>
        )}
      </div>
    ) : null;
  return { conflict, revision: data.revision };
}

function capture(label: string, data?: Todos) {
  const p = data?.projects?.find((p) => p.name === label.trim());
  return { label, id: p?.id, saved: !!p, ready: !!data };
}

// Free task labels remain supported. Bind a known project when the owner
// picks it, so a deleted or reused name can never receive an old draft.
export function useDraftProject(initial: string, data?: Todos) {
  const [choice, choose] = useState(() => capture(initial, data));
  const select = (value: string) => choose(capture(value, data));
  useEffect(() => {
    if (data && !choice.ready) choose((c) => (c.ready ? c : capture(c.label, data)));
  }, [data, choice.ready]);
  const byName = data?.projects?.find((p) => p.name === choice.label.trim());
  const current = choice.id ? data?.projects?.find((p) => p.id === choice.id) : byName;
  const linked = choice.ready && !!choice.label.trim();
  const changed = linked && (choice.saved ? !current || current.id !== choice.id : !!current);
  const blocked = !!choice.label.trim() && (!data || !choice.ready || changed);
  const renamed = !!choice.id && !!current && current.name !== choice.label.trim();
  const name = renamed ? current.name : choice.label;
  const notice =
    changed && data ? (
      <div className="st-stack" role="alert">
        <small>The project selection has changed. Choose a project again or clear it to continue.</small>
        <div className="st-tools">
          {byName && (
            <button type="button" className="st-btn" onClick={() => select(byName.name)}>
              Use {byName.name}
            </button>
          )}
          <button type="button" className="st-btn" onClick={() => select("")}>
            Clear project
          </button>
        </div>
      </div>
    ) : renamed ? (
      <small role="status">
        {choice.label} was renamed to {name}. Your draft follows the same project.
      </small>
    ) : blocked ? (
      <small role="status">Waiting for the project list. Clear the project to continue without it.</small>
    ) : null;
  return { name, id: choice.id, select, blocked, notice };
}
