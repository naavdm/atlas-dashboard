import { useState } from "react";
import { Check, Clock3, Undo2 } from "lucide-react";
import { timeLinkLimit, type TimeLinksChange } from "@shared/planner";
import { effectiveTime } from "@shared/time-ledger";
import { projectNames, type Todos } from "@shared/todos";
import type { DailyCredit } from "../lib/review-time";
import { calendarClock } from "../lib/zoned";
import { logged, timeKinds } from "./TimeSummary";
import type { usePlanner } from "./state";
import { ErrorLine, Modal } from "./ui";

type Ledger = ReturnType<typeof usePlanner>;
type Batch = { change: TimeLinksChange; revision: number; label: string };
type Draft = { rows: DailyCredit[]; revision: number; tasks: number; allMs: number };
const duration = (ms: number) => logged(ms / 60000);
const sum = (rows: DailyCredit[]) => rows.reduce((ms, row) => ms + row.creditedMs, 0);

export function Unassigned({
  entries,
  ms,
  disabled,
  review,
}: {
  entries: DailyCredit[];
  ms: number;
  disabled: boolean;
  review: (rows: DailyCredit[]) => void;
}) {
  const [picked, set] = useState<string[]>([]);
  const [limit, show] = useState(8);
  const selected = new Set(picked);
  const rows = entries.filter((row) => selected.has(row.id));
  const all = entries.length <= timeLinkLimit;
  return (
    <details className="dr-unassigned">
      <summary>
        <i aria-hidden style={{ background: "#93aabe" }} />
        <span>Unassigned</span>
        <small>{duration(ms)}</small>
      </summary>
      <div className="dr-select">
        <div className="dp-between">
          <button
            type="button"
            className="st-link"
            disabled={disabled}
            onClick={() => set(picked.length ? [] : entries.slice(0, timeLinkLimit).map((row) => row.id))}
          >
            {picked.length ? "Clear selection" : all ? "Select all" : "First " + timeLinkLimit}
          </button>
          <button
            type="button"
            className="st-btn"
            disabled={disabled || !rows.length}
            aria-haspopup="dialog"
            onClick={() => review(rows)}
          >
            Assign{rows.length ? " · " + duration(sum(rows)) : ""}
          </button>
        </div>
        {entries.slice(0, limit).map((row, i) => {
          const source = row.imported
            ? timeKinds[row.imported === true ? "csv" : row.imported]
            : timeKinds[row.kind];
          const checked = selected.has(row.id);
          return (
            <label key={row.id} className="dp-item dr-check">
              <input
                type="checkbox"
                checked={checked}
                disabled={disabled || (!checked && picked.length >= timeLinkLimit)}
                onChange={() => set(checked ? picked.filter((id) => id !== row.id) : [...picked, row.id])}
              />
              <span className="dr-box" aria-hidden>
                <Check size={14} />
              </span>
              <span className="dp-label">
                <span>{row.title || "Untitled activity"}</span>
                <small>
                  {source} · {row.blocks ? calendarClock.minute(row.blocks[0].from) : "Entry " + (i + 1)}
                </small>
              </span>
              <small>{duration(row.creditedMs)}</small>
            </label>
          );
        })}
        {entries.length > limit && (
          <button className="st-link" type="button" onClick={() => show(limit + 20)}>
            More entries · {limit} of {entries.length}
          </button>
        )}
      </div>
    </details>
  );
}

function Destination({
  draft,
  todos,
  ledger,
  close,
  confirm,
}: {
  draft: Draft;
  todos: Todos;
  ledger: Ledger;
  close: () => void;
  confirm: (batch: Batch) => void;
}) {
  const [project, pickProject] = useState("");
  const [taskId, pickTask] = useState("");
  const [search, find] = useState("");
  const archived = new Set(todos.projects?.filter((p) => p.archived).map((p) => p.name));
  const projects = projectNames(todos).filter((name) => !archived.has(name));
  const tasks = todos.items.filter((t) => !archived.has(t.project) && (!project || t.project === project));
  const choices = tasks.filter((t) => t.title.toLowerCase().includes(search.trim().toLowerCase()));
  const task = choices.find((t) => t.id === taskId);
  const destination = task?.project ?? project;
  const stale = draft.tasks !== todos.revision || draft.revision !== ledger.data.revision;
  const count = draft.rows.length;
  const todayMs = sum(draft.rows);
  const submit = () => {
    if (stale || (!task && !project)) return;
    confirm({
      revision: draft.revision,
      change: {
        action: "timeLinks",
        taskRevision: draft.tasks,
        project: destination,
        taskId: task?.id,
        entries: draft.rows.map(({ id, taskId }) => ({ id, taskId })),
      },
      label: task ? [task.title, destination].filter(Boolean).join(" · ") : project,
    });
  };
  return (
    <Modal title="Assign time" close={close} busy={ledger.busy}>
      <div className="st-stack dr-destination">
        <div className="dp-head">
          <Clock3 size={20} aria-hidden />
          <div>
            <strong>
              {duration(todayMs)} today · {count} {count === 1 ? "entry" : "entries"}
            </strong>
            <small>{count === 1 ? draft.rows[0].title : "From Unassigned"}</small>
          </div>
        </div>
        {draft.allMs !== todayMs && (
          <small className="st-warn">
            Includes work outside today. The full entries will move ({duration(draft.allMs)} across all days).
          </small>
        )}
        {stale ? (
          <p role="alert">Your workspace changed. Close this window and review the selection again.</p>
        ) : !projects.length && !tasks.length ? (
          <p>Add a project or task first, then return to assign this time.</p>
        ) : (
          <>
            {!!projects.length && (
              <label>
                Project
                <select
                  value={destination}
                  disabled={ledger.busy}
                  onChange={(e) => {
                    pickProject(e.target.value);
                    pickTask("");
                    find("");
                  }}
                >
                  <option value="">{task ? "No project" : "Choose by task"}</option>
                  {projects.map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              </label>
            )}
            {tasks.length > 12 && (
              <label>
                Find a task
                <input
                  type="search"
                  value={search}
                  disabled={ledger.busy}
                  onChange={(e) => {
                    find(e.target.value);
                    pickTask("");
                  }}
                />
              </label>
            )}
            {!!tasks.length && (
              <label>
                Task{project ? " (optional)" : ""}
                <select value={taskId} disabled={ledger.busy} onChange={(e) => pickTask(e.target.value)}>
                  <option value="">{project ? "Project only" : "Select a task"}</option>
                  {choices.map((t) => (
                    <option key={t.id} value={t.id}>
                      {[t.title, !project && t.project, t.completedAt && "Completed"]
                        .filter(Boolean)
                        .join(" · ")}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {task && (
              <small>
                {destination
                  ? "Also counted toward " + destination + "."
                  : "This task has no project. Its time will appear under Task only."}
              </small>
            )}
            {!choices.length && search && <small>No matching tasks.</small>}
          </>
        )}
        <ErrorLine error={ledger.error} />
        <div className="st-actions st-tools">
          <button className="st-link" type="button" disabled={ledger.busy} onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="st-btn primary"
            disabled={ledger.busy || stale || (!project && !task)}
            onClick={submit}
          >
            {ledger.busy ? "Saving…" : "Assign " + duration(draft.allMs)}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function useTimeAssignment(ledger: Ledger, todos: Todos, today: string) {
  const [draft, edit] = useState<Draft>();
  const [last, remember] = useState<Batch>();
  const [retry, repeat] = useState<Batch>();
  const [undoRevision, notice] = useState<number>();
  function review(rows: DailyCredit[]) {
    const ids = new Set(rows.map((r) => r.id));
    const whole = effectiveTime(ledger.data.time).filter((r) => ids.has(r.id));
    ledger.setError("");
    edit({ rows, revision: ledger.data.revision, tasks: todos.revision, allMs: sum(whole) });
  }
  async function commit(batch: Batch) {
    if (!retry && calendarClock.day(Date.now()) !== today) {
      ledger.setError("The day changed. Reopen the review.");
      return;
    }
    const ok = await ledger.save(batch.change, batch.revision);
    repeat(!ok && ledger.hasPending() ? batch : undefined);
    if (!ok) {
      if (ledger.hasPending()) edit(undefined);
      return;
    }
    edit(undefined);
    remember(batch.change.undo ? undefined : batch);
    notice(batch.change.undo ? batch.revision + 1 : undefined);
  }
  const current = last && ledger.data.revision === last.revision + 1 ? last : undefined;
  const feedback = draft ? (
    <Destination
      draft={draft}
      ledger={ledger}
      todos={todos}
      confirm={commit}
      close={() => {
        edit(undefined);
        ledger.setError("");
      }}
    />
  ) : retry ? (
    <div role="alert" className="dp-between">
      Save not confirmed.
      <button type="button" className="st-link" disabled={ledger.busy} onClick={() => void commit(retry)}>
        Retry original save
      </button>
    </div>
  ) : (
    <>
      {undoRevision === ledger.data.revision && (
        <small role="status">Time returned to Unassigned.</small>
      )}
      {current && (
        <div className="dp-between dr-receipt" role="status">
          <span>Assigned to {current.label}</span>
          <button
            type="button"
            className="st-link"
            disabled={ledger.busy}
            onClick={() =>
              void commit({
                ...current,
                revision: current.revision + 1,
                change: { ...current.change, undo: true },
              })
            }
          >
            <Undo2 size={15} aria-hidden /> Undo
          </button>
        </div>
      )}
      <ErrorLine error={ledger.error} />
    </>
  );
  return { review, feedback, pending: !!retry, destination: current?.change.project };
}
