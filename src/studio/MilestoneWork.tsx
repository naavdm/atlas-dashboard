import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Check,
  CircleCheck,
  CircleDashed,
  Link2,
  ListChecks,
  Plus,
  Search,
  Unlink,
  X,
} from "lucide-react";
import { applyMilestoneChoice, milestoneStatus, type MilestoneChoice } from "@shared/milestones";
import type { Project } from "@shared/projects";
import type { Todo, Todos } from "@shared/todos";
import { progress, displayedProgress } from "@shared/tracking";
import { workQueue } from "@shared/project-work";
import { counted } from "@shared/wording";
import { dayLabel, useStudio, useTasks } from "./state";
import { Modal, ErrorLine } from "./ui";
import "./milestone-work.css";

type Session = { p: Project; index: number; data: Todos };
const percent = (n: number | null) => (n === null ? "—" : n + "%");

function Meter({ done, total }: { done: number; total: number }) {
  return (
    <span aria-hidden="true" className="mw-meter">
      <i style={{ width: (total ? (100 * done) / total : 0) + "%" }} />
    </span>
  );
}

export function MilestoneList({
  p,
  data,
  lateOnly,
  blocked,
  disabled,
  toggle,
  editTask,
}: {
  p: Project;
  data: Todos;
  lateOnly: boolean;
  blocked: ReadonlySet<string>;
  disabled: boolean;
  toggle: (index: number) => void;
  editTask: (task?: Todo) => void;
}) {
  const { today } = useStudio();
  const [session, open] = useState<Session>();
  const items = useMemo(() => new Map(data.items.map((t) => [t.id, t])), [data.items]);
  return (
    <div className="mw-list">
      {p.milestones.map((m, i) => {
        if (lateOnly && (m.done || !m.date || m.date >= today)) return null;
        const { completed, total, state } = milestoneStatus(m, items);
        const waiting = m.work?.ids.filter((id) => blocked.has(id)).length;
        const action = m.work
          ? state === "Ready for sign-off"
            ? "Sign off"
            : m.work.needsReview
              ? "Review links"
              : "Manage tasks"
          : "Link tasks";
        return (
          <div key={i} className="mw-step">
            <div className="mw-line">
              <label className="st-check mw-name">
                <input
                  type="checkbox"
                  checked={m.done}
                  disabled={disabled || !!m.work}
                  onChange={() => toggle(i)}
                />
                <span>{m.title}</span>
              </label>
              <small className={m.date && m.date < today && !m.done ? "st-late" : ""}>
                {m.date && dayLabel(m.date) + " · "}
                {m.weight ?? 1} pt
              </small>
              {!p.archived && (
                <button
                  type="button"
                  className="st-link"
                  aria-label={action + " · " + m.title}
                  aria-haspopup="dialog"
                  disabled={disabled}
                  onClick={() => open({ p, index: i, data })}
                >
                  <Link2 size={15} />
                  {action}
                </button>
              )}
            </div>
            {m.work && (
              <div className="mw-detail">
                <Meter done={completed} total={total} />
                <small>
                  {completed} / {total} tasks
                </small>
                <small className={waiting || m.work.needsReview ? "st-warn" : ""}>
                  {waiting ? waiting + " blocked" : state}
                </small>
              </div>
            )}
          </div>
        );
      })}
      {session && <WorkDialog initial={session} close={() => open(undefined)} editTask={editTask} />}
    </div>
  );
}

function WorkDialog({
  initial,
  close,
  editTask,
}: {
  initial: Session;
  close: () => void;
  editTask: (task?: Todo) => void;
}) {
  const { today } = useStudio();
  const { p, index, data } = initial;
  const m = p.milestones[index];
  const { data: live, save, query, busy, error } = useTasks();
  const stale = live.revision !== data.revision || query.isError;
  const [ids, setIds] = useState(m.work?.ids ?? []);
  const [mode, choose] = useState(m.work?.mode ?? "automatic");
  const [term, search] = useState("");
  const [limit, more] = useState(12);
  const [left, expand] = useState(12);
  const [manual, detach] = useState(false);
  const tasks = useMemo(() => data.items.filter((t) => t.project === p.name), [data, p]);
  const queue = useMemo(() => workQueue(tasks, data.items, today), [tasks, data, today]);
  const items = useMemo(() => new Map(data.items.map((t) => [t.id, t])), [data]);
  const owners = useMemo(() => {
    const map = new Map<string, string>();
    p.milestones.forEach((v, i) => {
      if (index !== i) v.work?.ids.forEach((id) => map.set(id, v.title));
    });
    return map;
  }, [p, index]);
  const selected = useMemo(() => new Set(ids), [ids]);
  const linked = queue.rows.filter((t) => selected.has(t.id));
  const filter = term.trim().toLowerCase();
  const matches = queue.rows.filter((t) => !selected.has(t.id) && t.title.toLowerCase().includes(filter));
  const available = matches.filter((t) => !owners.has(t.id));
  const candidates = [...available, ...matches.filter((t) => owners.has(t.id))];
  const blocked = linked.filter((t) => queue.blocked.has(t.id)).length;
  const completed = linked.filter((t) => t.completedAt).length;
  const total = linked.length;
  const remaining = total - completed;
  const ready = !!total && !remaining;
  const sameLinks =
    !!m.work &&
    !manual &&
    mode === m.work.mode &&
    m.work.ids.length === total &&
    m.work.ids.every((id) => selected.has(id));
  const unchanged = sameLinks && !m.work?.needsReview;
  const sign = unchanged && mode === "review" && ready;
  const choice: MilestoneChoice = {
    index,
    title: m.title,
    mode: manual ? "manual" : mode,
    ids: manual ? [] : ids,
    signOff: sign && !m.done,
  };
  const preview = manual || total ? applyMilestoneChoice(p, tasks, choice) : undefined;
  const before = progress(p, tasks, data.reports);
  const after = preview ? progress(preview, tasks, data.reports) : before;
  const label = manual
    ? "Return to manual"
    : sign
      ? m.done
        ? "Reopen milestone"
        : "Sign off"
      : m.work?.needsReview
        ? "Confirm links"
        : "Save links";
  const dirty = !!m.work ? !sameLinks : !!total;
  const canSave = !!preview && (dirty || sign || !!m.work?.needsReview) && !stale;
  const state = manual
    ? "Manual tracking"
    : m.work?.needsReview && sameLinks
      ? "Review links"
      : !total
        ? "Choose tasks"
        : remaining
          ? "In progress"
          : mode === "automatic"
            ? "Complete"
            : unchanged && m.done
              ? "Signed off"
              : "Ready for sign-off";
  const hybrid =
    after.parts.some((v) => v.source === "weighted") && after.parts.some((v) => v.source === "tasks");
  const openTask = (task?: Todo) => {
    close();
    editTask(task);
  };
  async function commit() {
    if (!canSave || busy) return;
    if (await save({ action: "milestoneWork", projectName: p.name, projectId: p.id, choice }, data.revision))
      close();
  }
  function summary(task: Todo) {
    if (task.completedAt) return "Completed";
    const due = task.dueDate ? (task.dueDate < today ? "Overdue · " : "Due ") + dayLabel(task.dueDate) : "";
    const dependencies = task.meta?.depends
      .map((id) => items.get(id))
      .filter((t) => t && !t.completedAt)
      .map((t) => t!.title);
    return (
      [
        dependencies?.length
          ? "Blocked by " + dependencies.join(", ")
          : task.meta?.stage === "waiting"
            ? "Waiting"
            : "",
        due,
      ]
        .filter(Boolean)
        .join(" · ") || "Ready to start"
    );
  }
  return (
    <Modal title={"Milestone · " + m.title} wide busy={busy} close={close}>
      <fieldset className="mw-editor st-write-scope" disabled={busy}>
        <div className="mw-summary">
          <div className="mw-progress">
            <div className="st-between">
              <strong>{total ? percent(displayedProgress((100 * completed) / total)) : "—"}</strong>
              <small>Task progress</small>
            </div>
            <Meter done={completed} total={total} />
          </div>
          <div>
            <small>Completed</small>
            <strong>
              {completed} <span>/ {total}</span>
            </strong>
          </div>
          <div>
            <small>Remaining</small>
            <strong>{remaining}</strong>
          </div>
          <div>
            <small>Blocked</small>
            <strong className={blocked ? "st-warn" : ""}>{blocked}</strong>
          </div>
        </div>
        {m.work?.needsReview && (
          <p className="st-warn">
            A task left this milestone. Confirm the remaining links, add a replacement or return to manual
            tracking.
          </p>
        )}
        <div className="mw-settings">
          <div>
            <strong>{state}</strong>
            <small>
              {manual
                ? "Remove links and keep the current completion state. Tasks stay in the project."
                : mode === "automatic"
                  ? "Completes when every linked task is done."
                  : sign
                    ? m.done
                      ? "Reopen to withdraw your approval."
                      : "All tasks are complete. Sign off to finish this milestone."
                    : "Finish all linked tasks, then sign off to complete the milestone."}
            </small>
          </div>
          <label>
            Completion
            <select
              aria-label="Completion"
              value={manual ? "manual" : mode}
              onChange={(e) => {
                const method = e.target.value;
                detach(method === "manual");
                if (method === "automatic" || method === "review") choose(method);
              }}
            >
              <option value="automatic">Automatic</option>
              <option value="review">Require sign-off</option>
              {m.work && <option value="manual">Manual · unlink tasks</option>}
            </select>
          </label>
        </div>
        {!manual && (
          <div className="mw-columns">
            <section>
              <h3>
                <ListChecks size={18} />
                Linked tasks <small>{total}</small>
              </h3>
              {total === 0 ? (
                <p className="mw-blank">Select project tasks to track this milestone.</p>
              ) : (
                <>
                  <div className="mw-scroll">
                    {linked.slice(0, left).map((t) => (
                      <div className="mw-item" key={t.id}>
                        {t.completedAt ? (
                          <CircleCheck size={17} className="mw-done" />
                        ) : (
                          <CircleDashed size={17} />
                        )}
                        <div>
                          {!dirty && !stale ? (
                            <button
                              type="button"
                              className="st-link"
                              aria-label={"Open " + t.title}
                              onClick={() => openTask(t)}
                            >
                              {t.title} <ArrowUpRight size={14} />
                            </button>
                          ) : (
                            <span>{t.title}</span>
                          )}
                          <small className={queue.blocked.has(t.id) ? "st-warn" : ""}>{summary(t)}</small>
                        </div>
                        <button
                          type="button"
                          className="st-icon"
                          aria-label={"Unlink " + t.title}
                          title="Unlink task"
                          onClick={() => setIds(ids.filter((id) => id !== t.id))}
                        >
                          <X size={16} />
                        </button>
                      </div>
                    ))}
                    {total > left && (
                      <button type="button" className="st-link" onClick={() => expand(left + 30)}>
                        Show more linked tasks
                      </button>
                    )}
                  </div>
                </>
              )}
            </section>
            <section>
              <h3>
                <Link2 size={17} />
                Project tasks <small>{counted(available.length, "available task")}</small>
              </h3>
              <div className="mw-search">
                <Search size={16} />
                <input
                  aria-label="Search project tasks to link"
                  type="search"
                  placeholder="Find a task…"
                  value={term}
                  onChange={(e) => {
                    search(e.target.value);
                    more(12);
                  }}
                />
              </div>
              <div className="mw-scroll">
                {candidates.slice(0, limit).map((t) => {
                  const owner = owners.get(t.id);
                  return (
                    <button
                      type="button"
                      className="mw-item mw-add"
                      key={t.id}
                      disabled={!!owner}
                      aria-label={owner ? t.title + " · Linked to " + owner : "Link " + t.title}
                      onClick={() => {
                        setIds([...ids, t.id]);
                        search("");
                        more(12);
                      }}
                    >
                      <span>
                        {t.title}
                        <small className={queue.blocked.has(t.id) ? "st-warn" : ""}>
                          {owner ? "Linked to " + owner : summary(t)}
                        </small>
                      </span>
                      {owner ? <Link2 size={16} /> : <Plus size={18} />}
                    </button>
                  );
                })}
                {!candidates.length && (
                  <p className="mw-blank">
                    {term
                      ? "No matching tasks."
                      : tasks.length
                        ? "All project tasks are linked."
                        : "Add a project task to start tracking."}
                  </p>
                )}
                {candidates.length > limit && (
                  <button type="button" className="st-link" onClick={() => more(limit + 30)}>
                    Show more project tasks
                  </button>
                )}
              </div>
              {!dirty && !stale && (
                <button type="button" className="st-link" onClick={() => openTask()}>
                  <Plus size={15} />
                  Add project task
                </button>
              )}
            </section>
          </div>
        )}
        {stale ? (
          <div role="alert" className="st-warn">
            This project changed or could not be refreshed. Close and reopen the milestone to review the
            latest tasks.
          </div>
        ) : (
          <ErrorLine error={error} />
        )}
        <footer className="st-actions st-between">
          <div role="status">
            <strong>
              {!preview
                ? "Select at least one task"
                : before.value === after.value
                  ? "Project progress · " + percent(before.value)
                  : "Project progress · " + percent(before.value) + " → " + percent(after.value)}
            </strong>
            <small>
              {manual
                ? "All project tasks will stay in place."
                : hybrid
                  ? "Linked work counts through milestone points only."
                  : after.method === "weighted" && m.weight && m.weight > 1
                    ? m.weight + " points on completion"
                    : p.name}
            </small>
          </div>
          <button className="st-btn primary" type="button" disabled={!canSave} onClick={() => void commit()}>
            {manual ? <Unlink size={16} /> : <Check size={16} />}
            {label}
          </button>
        </footer>
      </fieldset>
    </Modal>
  );
}
