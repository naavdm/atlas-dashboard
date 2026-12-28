import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, FileUp } from "lucide-react";
import {
  nameKey,
  planNotes,
  reviewFile,
  standing,
  taskNotes,
  type ProjectCopy,
} from "../shared/tracker-copy";
import { describeStanding } from "../shared/project-focus";
import type { Command, Snapshot } from "./contracts";

type Props = { s: Snapshot; workspace: string; write: (c: Command) => Promise<Snapshot> };
type Review = ReturnType<typeof reviewFile> & { tracker: number };
export function TrackerImport({ s, workspace, write }: Props) {
  const client = useQueryClient();
  const [review, load] = useState<Review>();
  const [chosen, pick] = useState(new Set<string>());
  const [linked, include] = useState(new Set<string>());
  const [ack, confirm] = useState(false);
  const [message, tell] = useState("");
  const [error, warn] = useState("");
  const [busy, wait] = useState(false);
  const inFlight = useRef(false);
  const summary = useRef<HTMLElement>(null);
  function reset() {
    load(undefined);
    pick(new Set());
    include(new Set());
    confirm(false);
    warn("");
    tell("");
  }
  async function read(file: File) {
    reset();
    wait(true);
    try {
      if (file.size > 8000000) throw Error("Choose a review file up to 8 MB.");
      const parsed = reviewFile(JSON.parse(await file.text()), workspace);
      load({ ...parsed, tracker: s.brief.revision });
    } catch (e) {
      warn(
        e instanceof Error && !(e instanceof SyntaxError)
          ? e.message
          : "Choose a valid Atlas project review file.",
      );
    } finally {
      wait(false);
    }
  }
  const stale = review && review.tracker !== s.brief.revision;
  const records = (review?.records ?? [])
    .filter((p) => chosen.has(p.id))
    .map((p) => ({ ...p, tasks: linked.has(p.id) ? p.tasks : [] }));
  const count = records.reduce((n, r) => n + r.tasks.length, 0);
  const command: ProjectCopy = {
    type: "copyProjects",
    workspace,
    company: review?.company ?? "",
    tracker: review?.tracker ?? 0,
    records,
  };
  const large = records.length > 100 || count > 2000 || new Blob([JSON.stringify(command)]).size > 3400000;
  const disabled = busy || !ack || !review || !records.length || !!stale || large;
  async function save() {
    if (disabled || inFlight.current) return;
    inFlight.current = true;
    wait(true);
    warn("");
    try {
      await write(command);
      reset();
      tell(
        "Imported " +
          records.length +
          " " +
          (records.length === 1 ? "project" : "projects") +
          " and " +
          count +
          " " +
          (count === 1 ? "task" : "tasks") +
          ". Open Projects to review the plan.",
      );
      summary.current?.focus();
    } catch (e) {
      confirm(false);
      warn(
        (e instanceof Error ? e.message + " " : "") + "Check Projects before retrying. No automatic retry.",
      );
    } finally {
      for (const kind of ["todos", "activity"])
        void client.invalidateQueries({ queryKey: ["atlas-home", kind, workspace] });
      wait(false);
      inFlight.current = false;
    }
  }
  function toggle(set: Set<string>, id: string, on: boolean) {
    confirm(false);
    warn("");
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  }
  return (
    <details className="aa-activity aa-transfer">
      <summary ref={summary}>
        Bring over original Atlas projects <ChevronDown aria-hidden="true" />
      </summary>
      <div className="aa-reference-form">
        {!review ? (
          <>
            <small>
              Use atlas-projects.py with a private backup of the original tracker. See the migration guide in
              Agent feeds. This workspace ID is
            </small>
            <code>{workspace}</code>
            <label>
              <FileUp aria-hidden="true" />
              Choose project review file
              <input
                disabled={busy}
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void read(f);
                }}
              />
            </label>
          </>
        ) : (
          <>
            <strong>Review the destination</strong>
            <small>
              Source company · {review.company}
              <br />
              Private workspace · {workspace}
            </small>
            <small>
              Only selected plans will be saved here. Paired browsers can read project status. No chats, agent
              permissions or live connections transfer. The original stays unchanged.
            </small>
            <small>
              Progress uses complete milestones and their weights. Open milestones get no partial credit.
              Original task weights and progress gates are reference notes only. A milestone without tasks
              stays unchecked.
            </small>
            {review.skipped.length > 0 && (
              <details>
                <summary>Skipped records · {review.skipped.length}</summary>
                {review.skipped.map((t) => (
                  <small key={t}>{t}</small>
                ))}
              </details>
            )}
            <div className="aa-reference-list">
              {review.records.map((p) => {
                const { active, archived } = standing(p);
                const conflict =
                  s.brief.projects.some((q) => nameKey(q.name) === nameKey(p.name)) ||
                  records.some((q) => q.id !== p.id && nameKey(q.name) === nameKey(p.name));
                const selected = chosen.has(p.id);
                return (
                  <div key={p.id}>
                    <label className="aa-toggle">
                      <input
                        type="checkbox"
                        checked={selected}
                        disabled={busy || !!stale || conflict}
                        onChange={(e) => {
                          pick(toggle(chosen, p.id, e.target.checked));
                          include(toggle(linked, p.id, false));
                        }}
                      />
                      <span>
                        {p.name}
                        <small>
                          {archived ? "Archived" : describeStanding(standing(p))} · {p.milestones.length}{" "}
                          milestones{conflict ? " · Name in use" : ""}
                        </small>
                      </span>
                    </label>
                    <details>
                      <summary>Review {p.name}</summary>
                      <small>
                        Original version {p.version} · {p.status}
                        {p.coordination
                          ? " · " +
                            p.coordination.lifecycle +
                            (p.coordination.tracked ? "" : " · Tracking off")
                          : ""}
                        {p.due ? " · Target " + p.due : ""}
                      </small>
                      <p style={{ whiteSpace: "pre-wrap" }}>{planNotes(p) || "No project notes."}</p>
                      {p.milestones.map((m) => (
                        <div key={m.id}>
                          <strong>
                            {m.done ? "Complete" : "Open"} · {m.title}
                          </strong>
                          <small>Weight {m.weight}</small>
                          {p.tasks
                            .filter((t) => t.milestone === m.id)
                            .map((t) => (
                              <details key={t.id}>
                                <summary>
                                  {t.title} · {t.state}
                                </summary>
                                <small>
                                  {t.priority} priority {t.due && " · Due " + t.due}{" "}
                                  {t.completedAt && " · Completed " + t.completedAt}{" "}
                                </small>
                                {t.dependencies.length > 0 && (
                                  <small>
                                    Needs{" "}
                                    {t.dependencies
                                      .map((id) => p.tasks.find((q) => q.id === id)!.title)
                                      .join(", ")}
                                  </small>
                                )}
                                <small>{taskNotes(t)}</small>
                              </details>
                            ))}
                        </div>
                      ))}
                    </details>
                    {selected &&
                      !!p.tasks.length &&
                      (active ? (
                        <label className="aa-toggle">
                          <input
                            type="checkbox"
                            checked={linked.has(p.id)}
                            disabled={busy || !!stale}
                            onChange={(e) => include(toggle(linked, p.id, e.target.checked))}
                          />
                          Include {p.tasks.length} tasks for {p.name} and link milestone progress
                        </label>
                      ) : (
                        <small>Plan only. Inactive projects add no tasks or reminders.</small>
                      ))}
                  </div>
                );
              })}
            </div>
            {records.length > 0 && (
              <>
                <small>
                  Without linked tasks, milestones stay manual. You can add tasks later in Projects. Importing
                  the same project again is blocked.
                </small>
                <label className="aa-toggle">
                  <input
                    disabled={busy || !!stale}
                    type="checkbox"
                    checked={ack}
                    onChange={(e) => confirm(e.target.checked)}
                  />
                  I checked the company, destination and selected records
                </label>
              </>
            )}
            {stale && (
              <p role="alert">Projects changed. Choose the file again to compare with the current list.</p>
            )}
            {large && <p role="alert">Select fewer projects or include fewer tasks.</p>}
            <button type="button" disabled={disabled} onClick={() => void save()}>
              Import {records.length} {records.length === 1 ? "project" : "projects"} · {count}{" "}
              {count === 1 ? "task" : "tasks"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                reset();
                summary.current?.focus();
              }}
            >
              Clear selection and file
            </button>
          </>
        )}
        {message && <p role="status">{message}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </details>
  );
}
