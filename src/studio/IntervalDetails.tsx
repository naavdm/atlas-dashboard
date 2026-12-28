import { findAssignment } from "@shared/session-link";
import { useMemo, useState } from "react";
import { ArrowLeft, ChevronRight, Pencil } from "lucide-react";
import { intervalBreakdown, type SessionIncrease } from "@shared/interval-breakdown";
import type { Reading } from "@shared/analytics";
import type { Planner } from "@shared/planner";
import type { TokenWindow } from "@shared/token-intervals";
import { counted } from "@shared/wording";
import { SaveForm, ErrorLine, Load, Modal, Segments } from "./ui";
import { usePlanner, useTasks } from "./state";
import "./intervals.css";

export type IntervalMatches = {
  rows: Reading[];
  assignments: Planner["assignments"];
};

type Edit = { source: string; origin: string; row: SessionIncrease; close: () => void };
function SessionProject({ source, origin, row, close }: Edit) {
  const { query, data, save, busy, error } = usePlanner();
  const tasks = useTasks();
  const [revision] = useState(data.revision);
  const [taskRevision] = useState(tasks.data.revision);
  const [prior] = useState(() => findAssignment(data.assignments, { source, origin, session: row.session }));
  const [id] = useState(() => prior?.id ?? crypto.randomUUID());
  const [project, pick] = useState(prior?.project ?? "");
  const stale = revision !== data.revision || taskRevision !== tasks.data.revision;
  const projects = (tasks.data.projects ?? []).filter((p) => !p.archived || p.name === prior?.project);
  const ready = !!query.data && !!tasks.query.data && !stale && project !== (prior?.project ?? "");
  return (
    <Modal title="Assign session" busy={busy} close={close}>
      <SaveForm busy={busy}
        className="st-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!ready) return;
          const ok =
            project || prior?.jobId
              ? await save(
                  {
                    action: "assignments",
                    data: { id, source, origin, session: row.session, project, jobId: prior?.jobId },
                  },
                  revision,
                )
              : await save({ action: "remove", collection: "assignments", id }, revision);
          if (ok) close();
        }}
      >
        <small>
          Session {row.session} · +{row.tokens.toLocaleString()} tokens in this selection
        </small>
        <Load query={query} />
        <Load query={tasks.query} />
        <label>
          Session project
          <select data-focus value={project} onChange={(e) => pick(e.target.value)}>
            <option value="">Automatic matching</option>
            {prior?.project && !projects.some((p) => p.name === prior.project) && (
              <option value={prior.project}>{prior.project}</option>
            )}
            {projects.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        {!projects.length && !prior?.project && (
          <small>Save a project in Projects to assign this session.</small>
        )}
        <small>
          Applies to the entire session, including other dates and AI Usage reports. Existing automation links
          are kept. Automatic matching removes only your project override.
        </small>
        <ErrorLine
          error={stale ? "Your workspace changed. Reopen this session to check its current project." : error}
        />
        <footer className="st-actions">
          <button type="submit" className="st-btn primary" disabled={busy || !ready}>
            {busy ? "Saving…" : "Save session project"}
          </button>
        </footer>
      </SaveForm>
    </Modal>
  );
}

export function IntervalDetails({
  source,
  origin,
  points,
  rows,
  assignments,
  selected,
}: IntervalMatches & { source: string; origin: string; points: TokenWindow[]; selected: boolean }) {
  const [view, show] = useState<"projects" | "sessions">("projects");
  const [project, choose] = useState<string>();
  const [limit, more] = useState(5);
  const [editing, edit] = useState<SessionIncrease>();
  const result = useMemo(
    () => intervalBreakdown(points, source, rows, assignments, origin),
    [points, source, rows, assignments, origin],
  );
  const picked = result.projects.find((p) => p.project === project);
  const sessions = picked?.sessions ?? result.sessions;
  const count = view === "projects" ? result.projects.length : sessions.length;
  function switchTo(next: typeof view, name?: string) {
    show(next);
    choose(name);
    more(5);
  }
  if (!result.retained) return null;
  return (
    <section className="st-stack interval-details" aria-label="Session increases">
      <div className="st-between">
        <strong>{selected ? "Growth in this interval" : "Where tokens increased"}</strong>
        <Segments
          label="Group observed increases"
          values={{ projects: "Projects", sessions: "Sessions" }}
          value={view}
          select={(v) => switchTo(v)}
        />
      </div>
      {result.unattributed > 0n && (
        <small className="st-warn">
          Breakdown covers {result.retained.toLocaleString()} of {result.tokens.toLocaleString()} tokens.
          Session details for the other {result.unattributed.toLocaleString()} were not retained.
        </small>
      )}
      {picked && (
        <div className="st-between">
          <button type="button" className="st-link" onClick={() => switchTo("projects")}>
            <ArrowLeft size={14} /> All projects
          </button>
          <strong>
            {picked.project || "Unmatched sessions"} · +{picked.tokens.toLocaleString()}
          </strong>
        </div>
      )}
      <div className="interval-rows">
        {view === "projects"
          ? result.projects.slice(0, limit).map((group) => (
              <button
                type="button"
                key={group.project}
                className="st-row"
                onClick={() => switchTo("sessions", group.project)}
              >
                <span className="grow">
                  <strong>{group.project || "Unmatched sessions"}</strong>
                  <small>{counted(group.sessions.length, "session")}</small>
                  <span className="interval-track" aria-hidden>
                    <span style={{ width: (100 * Number(group.tokens)) / Number(result.tokens) + "%" }} />
                  </span>
                </span>
                <strong>+{group.tokens.toLocaleString()}</strong>
                <ChevronRight size={16} aria-hidden />
              </button>
            ))
          : sessions.slice(0, limit).map((row) => (
              <button
                type="button"
                className="st-row"
                key={row.session}
                onClick={() => edit(row)}
                aria-haspopup="dialog"
              >
                <span className="grow">
                  <strong className="interval-name">
                    {picked ? "Session" : row.project || "Unmatched"}
                    <span className="interval-key" title={row.session}>
                      {row.session}
                    </span>
                  </strong>
                  <small>
                    {[
                      row.match,
                      row.latest?.model,
                      row.latest?.activity === "automation" ? "Automation" : "",
                      counted(row.checks, "interval"),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </span>
                <strong>+{row.tokens.toLocaleString()}</strong>
                <Pencil size={14} aria-hidden />
              </button>
            ))}
      </div>
      {count > limit && (
        <button type="button" className="st-link" onClick={() => more((n) => n + 15)}>
          Show more {view} · {count - limit} left
        </button>
      )}
      <small>
        {view === "projects"
          ? "Select a project to see its sessions. Matches reflect your current rules and assignments."
          : "Select a session to correct its project. Models reflect the latest session information."}
      </small>
      {editing && (
        <SessionProject
          key={origin}
          origin={origin}
          row={editing}
          source={source}
          close={() => edit(undefined)}
        />
      )}
    </section>
  );
}
