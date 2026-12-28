import { useMemo, useState } from "react";
import { ArrowUpRight, Search } from "lucide-react";
import { findAssignment } from "@shared/session-link";
import { projectReview } from "@shared/attribution";
import type { Reading } from "@shared/analytics";
import { counted } from "@shared/wording";
import { dateStamp, fmt, usePlanner, useTasks } from "./state";
import { SaveForm, FormActions, ProjectField } from "./ui";

// User decisions are recorded locally as per-session overrides. Never mutate
// a remote record, and preserve an existing job link when changing projects.
export function SessionReview({ rows }: { rows: Reading[] }) {
  const { data, save, busy, error, setError } = usePlanner();
  const tasks = useTasks();
  const { unresolved, withoutSession } = useMemo(() => projectReview(rows), [rows]);
  const [selected, select] = useState<{ key: string; revision: number }>();
  const [count, show] = useState(8);
  const [project, change] = useState(""),
    [search, filter] = useState("");
  const q = search.trim().toLowerCase();
  const matches = q
    ? unresolved.filter(({ row: r, candidates, reasons }) =>
        [r.label, r.agent, r.session, r.model, ...candidates, ...reasons].some((s) =>
          s.toLowerCase().includes(q),
        ),
      )
    : unresolved;
  if (!unresolved.length && !withoutSession) return null;
  return (
    <details className="st-fold">
      <summary>Review matches · {counted(unresolved.length, "session")}</summary>
      <div className="st-stack">
        {!!withoutSession && (
          <small>
            {counted(withoutSession, "unlinked record")} without a session ID. Use a rule when an exact source
            value is available.
          </small>
        )}
        {(unresolved.length > 8 || !!search) && (
          <div className="st-search">
            <Search size={16} />
            <input
              aria-label="Find a session"
              type="search"
              placeholder="Search sessions or candidates"
              value={search}
              onChange={(e) => {
                filter(e.target.value);
                show(8);
              }}
            />
          </div>
        )}
        {!matches.length && !!q && <small>No sessions matched your search.</small>}
        {!!matches.length && (
          <div>
            {matches
              .slice(0, count)
              .map(({ row: r, tokens, measured, records, candidates, linked, reasons }) => {
                const key = r.sessionKey;
                const previous = findAssignment(data.assignments, r);
                const picked = selected?.key === key;
                // An unlinked source label can be longer than a local project name.
                // Keep it visible for review without offering an unsavable override.
                const options = new Set([...candidates, ...linked]);
                const names = [...options].filter((name) => name.length <= 48);
                async function assign() {
                  if (!project.trim()) return setError("Choose a project.");
                  if (!picked) return;
                  if (
                    await save(
                      {
                        action: "assignments",
                        data: {
                          id: previous?.id ?? crypto.randomUUID(),
                          source: r.source,
                          origin: r.origin,
                          session: r.session,
                          project: project.trim(),
                          jobId: previous?.jobId,
                        },
                      },
                      selected.revision,
                    )
                  ) {
                    select(undefined);
                    change("");
                  }
                }
                return (
                  <div key={key}>
                    <button
                      type="button"
                      className="st-row"
                      disabled={busy}
                      aria-expanded={picked}
                      onClick={() => {
                        select(picked ? undefined : { key, revision: data.revision });
                        change("");
                        setError("");
                      }}
                    >
                      <span className="st-source-note grow">
                        <strong>
                          {r.label} · {[r.agent, r.model].filter(Boolean).join(" · ") || r.provider}
                        </strong>
                        <small>
                          {dateStamp(r.at)} · {measured ? fmt(tokens) + " tokens" : "Tokens unavailable"}
                        </small>
                        <small>
                          {[...reasons].slice(0, 2).join(" · ") || "Multiple projects in this session"}
                        </small>
                      </span>
                      <ArrowUpRight size={15} />
                    </button>
                    {picked && (
                      <SaveForm busy={busy}
                        className="st-stack"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void assign();
                        }}
                      >
                        <small>
                          Session {r.session} · {counted(records, "record")}. This decision applies to the
                          whole session, including future refreshes.
                        </small>
                        {names.length < options.size && (
                          <small>Choose a project or enter a name of up to 48 characters.</small>
                        )}
                        {names.length > 0 && (
                          <div className="st-tools">
                            {names.map((name) => (
                              <button
                                className="st-btn"
                                key={name}
                                type="button"
                                aria-pressed={name === project}
                                onClick={() => change(name)}
                              >
                                {name}
                              </button>
                            ))}
                          </div>
                        )}
                        <ProjectField
                          free
                          required
                          data={tasks.data}
                          value={project}
                          change={change}
                          label="Assign to project"
                        />
                        <FormActions busy={busy} error={error} save="Assign session" />
                      </SaveForm>
                    )}
                  </div>
                );
              })}
          </div>
        )}
        {matches.length > count && (
          <button className="st-link" onClick={() => show((n) => n + 25)}>
            Show more · {matches.length - count} left
          </button>
        )}
      </div>
    </details>
  );
}
