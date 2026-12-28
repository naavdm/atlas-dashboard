import { useDraftProject } from "./DraftGuard";
import { useState } from "react";
import { TaskSchedule } from "./TaskSchedule";
import { Plus, X, CalendarClock } from "lucide-react";
import { canFollow, reflects, followLabels, relinkCandidate } from "@shared/task-link";
import { providers } from "@shared/connections";
import { taskMeta, watchedFields, type WatchedField, type Todo, type TaskMeta } from "@shared/todos";
import { nextOccurrence, weekday, type Repeat } from "@shared/recurrence";
import { TaskRepeat } from "../components/home/TaskRepeat";
import { externalKey, incoming, useSources } from "./connections";
import { SaveForm, Modal, FormActions, ProjectField, Fold, OutLink } from "./ui";
import { usePlannerData, useStudio, useTasks, shift } from "./state";

export const stages = { queue: "To do", doing: "In progress", waiting: "Waiting" };
export const priorities = { urgent: "Urgent", high: "High", normal: "Normal", low: "Low" };

export type ImportedTask = {
  external: NonNullable<Todo["external"]>;
  title: string;
  description: string;
  priority?: TaskMeta["priority"];
  minutes?: number;
  time?: string;
  tags?: string[];
};
export function TaskEdit({
  task,
  close,
  date,
  project,
  goal,
  stage,
  imported,
  initialTitle,
  planned,
}: {
  initialTitle?: string;
  planned?: string;
  imported?: ImportedTask;
  task?: Todo;
  close: () => void;
  date?: string;
  project?: string;
  goal?: string;
  stage?: TaskMeta["stage"];
}) {
  const { today, prefs } = useStudio();
  const { data, save, busy, error, setError } = useTasks();
  const planner = usePlannerData();
  const [base, setBase] = useState(task);
  const external = base?.external ?? imported?.external;
  const sources = useSources(!!external);
  const [scheduling, schedule] = useState(false);
  const [dependencySearch, findDependency] = useState("");
  const [dependencyLimit, showChoices] = useState(40);
  const [priorFields, setPriorFields] = useState<WatchedField[]>(task?.follow?.fields ?? []);
  const [reviewFields, setReviewFields] = useState<WatchedField[]>([]);
  const entries = external ? incoming(sources.data) : [];
  const direct = entries.find(({ source, item }) => externalKey(source, item) === external?.key);
  const candidates =
    base && external ? entries.filter(({ source, item }) => relinkCandidate(base, source, item)) : [];
  const [reviewed, confirm] = useState("");
  const match = candidates.length === 1 ? candidates[0] : undefined;
  const candidateKey = match && externalKey(match.source, match.item);
  const taken = candidateKey && data.items.some((t) => t.id !== base?.id && t.external?.key === candidateKey);
  const review =
    match && !taken && canFollow(match.source, match.item) && match.source.updated && candidateKey
      ? { sourceId: match.source.config.id, key: candidateKey, updated: match.source.updated }
      : undefined;
  const relink = review && reviewed === JSON.stringify(review) ? review : undefined;
  // Relinking is explicit and grants no field updates by default. Cancelling
  // a review must leave the saved source's selection intact.
  const following = relink ? reviewFields : priorFields;
  const chooseFields = relink ? setReviewFields : setPriorFields;
  const origin = direct ?? (!taken ? match : undefined);
  const latest = task ? data.items.find((t) => t.id === task.id) : undefined;
  const conflict = !!base && JSON.stringify(base) !== JSON.stringify(latest);
  const revision = data.revision;
  function latestValues() {
    if (!latest) return;
    const updated = latest.meta ?? taskMeta.parse({});
    setPriorFields(latest.follow?.fields ?? []);
    setReviewFields([]);
    confirm("");
    setBase(latest);
    setTitle(latest.title);
    setGroup(latest.project);
    setDue(latest.dueDate);
    setRepeat(latest.repeat ?? null);
    update(updated);
    setLabels(updated.tags.join(", "));
    setError("");
  }
  const [id] = useState(() => task?.id ?? crypto.randomUUID());
  const [title, setTitle] = useState(task?.title ?? imported?.title ?? initialTitle ?? "");
  const projectChoice = useDraftProject(task?.project ?? project ?? "", data);
  const { name: group, select: setGroup } = projectChoice;
  const [due, setDue] = useState<string | null>(task?.dueDate ?? date ?? null);
  const [repeat, setRepeat] = useState<Repeat | null>(task?.repeat ?? null);
  const [m, update] = useState<TaskMeta>(
    () =>
      task?.meta ??
      taskMeta.parse({
        planned,
        goal: goal ?? null,
        stage,
        time: imported?.time,
        tags: imported?.tags,
        minutes: imported?.minutes,
        priority: imported?.priority ?? (task || imported ? undefined : prefs.priority),
        description: imported?.description,
      }),
  );
  const change = (patch: Partial<TaskMeta>) => update({ ...m, ...patch });
  const tags = m.tags.join(", ");
  const [labels, setLabels] = useState(tags);
  const available = data.items.filter((t) => t.id !== id && (!t.completedAt || m.depends.includes(t.id)));
  const matches = available.filter((t) =>
    [t.title, t.project].join(" ").toLowerCase().includes(dependencySearch.trim().toLowerCase()),
  );
  const goals = planner.data?.goals ?? [];
  function changeDate(day: string | null) {
    if (repeat?.unit === "month" && day) setRepeat({ ...repeat, day: Number(day.slice(-2)) });
    if (
      repeat?.unit === "week" &&
      repeat.weekdays.length === 1 &&
      day &&
      due &&
      weekday(due) === repeat.weekdays[0]
    )
      setRepeat({ ...repeat, weekdays: [weekday(day)] });
    if (!day) change({ time: null });
    setDue(day);
  }
  const sourceId = relink?.sourceId ?? base?.follow?.sourceId ?? origin?.source.config.id;
  const fresh =
    origin &&
    (!match || !!relink) &&
    origin.source.config.id === sourceId &&
    canFollow(origin.source, origin.item);
  const eligible = (f: WatchedField) =>
    !!origin && fresh && reflects({ title, meta: m, dueDate: due, repeat }, origin.item, f);
  const changed = (f: WatchedField) =>
    !!base &&
    (f === "title"
      ? base.title !== title.trim()
      : f === "time"
        ? m.time !== base.meta?.time || due !== base.dueDate || !!repeat
        : f === "dueDate"
          ? due !== base.dueDate || !!repeat
          : m.priority !== (base.meta?.priority ?? "normal"));
  const keep = following.filter((f) =>
    !relink && base?.follow?.fields.includes(f) ? !changed(f) : eligible(f),
  );
  const retained = keep.filter((f) => f !== "time" || keep.includes("dueDate"));
  async function submit() {
    if (conflict || busy || projectChoice.blocked) return;
    if (reviewed && !relink) return setError("The link changed. Review it again or clear your choice.");
    const meta = taskMeta.safeParse({
      ...m,
      tags: Array.from(
        new Set(
          labels
            .split(",")
            .map((tag) => tag.trim())
            .filter(Boolean),
        ),
      ),
    });
    if (!meta.success)
      return setError("Use up to 12 labels of 32 characters each and fill in every subtask.");
    if (!title.trim()) return setError("Give your task a title.");
    if (repeat && (!due || !nextOccurrence(due, today, repeat)))
      return setError("Check your repeat interval and dates.");
    const follow = retained.length && sourceId ? { sourceId, fields: retained } : null;
    const ok = await save(
      {
        ...(external ? { follow } : {}),
        ...(relink ? { relink } : {}),
        action: task ? "edit" : "create",
        ...(imported ? { external: imported.external } : {}),
        title,
        project: group,
        id,
        dueDate: due,
        meta: meta.data,
        repeat,
      },
      revision,
    );
    if (ok) close();
  }
  return (
    <Modal title={task ? "Edit task" : "New task"} close={close} busy={busy} wide>
      <SaveForm busy={busy}
        className="st-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {imported && <p>This creates a local copy. Edits and completion stay in Atlas.</p>}
        <label>
          Task title
          <input
            data-focus
            required
            maxLength={160}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="What needs doing?"
          />
        </label>
        <div className="st-fields">
          <ProjectField data={data} free value={group} change={setGroup} />
          <label>
            Priority
            <select
              value={m.priority}
              onChange={(e) => change({ priority: e.target.value as TaskMeta["priority"] })}
            >
              {Object.entries(priorities).map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label>
            Due date
            <input
              type="date"
              min="2000-01-01"
              max="2199-12-31"
              required={!!repeat}
              value={due ?? ""}
              onChange={(e) => changeDate(e.target.value || null)}
            />
          </label>
          <label>
            Due time
            <input
              type="time"
              value={m.time ?? ""}
              onChange={(e) => {
                if (!due && e.target.value) setDue(today);
                change({ time: e.target.value || null });
              }}
            />
          </label>
        </div>
        <div className="st-tools" role="group" aria-label="Set due date">
          <button type="button" className="st-btn" onClick={() => changeDate(today)}>
            Today
          </button>
          <button type="button" className="st-btn" onClick={() => changeDate(shift(today, 1))}>
            Tomorrow
          </button>
          {!repeat && (
            <button type="button" className="st-link" onClick={() => changeDate(null)}>
              Clear date
            </button>
          )}
        </div>
        {!task?.completedAt && (
          <TaskRepeat
            today={today}
            dueDate={due}
            repeat={repeat}
            disabled={busy}
            onChange={(value) => {
              if (value && !due) setDue(today);
              setRepeat(value);
            }}
          />
        )}
        {!task?.completedAt && (
          <div className="st-between ts-schedule">
            <button type="button" className="st-btn" onClick={() => schedule(true)}>
              <CalendarClock size={16} /> {m.block ? "Change time block" : "Schedule work"}
            </button>
            {m.block ? (
              <small>
                {m.block.day} · {m.block.from}–{m.block.until}
                {repeat ? " · This occurrence" : ""}
              </small>
            ) : (
              <small>Find time on your calendar</small>
            )}
          </div>
        )}
        {!!base?.booking?.more.length && !task?.completedAt && (JSON.stringify(m.block) === JSON.stringify(base.meta?.block)
          ? <details><summary>{base.booking.more.length} more project sessions</summary>
            {base.booking.more.map(b => <p key={b.day + b.from}>{b.day} · {b.from}–{b.until}</p>)}</details>
          : <p className="st-warn">Saving replaces all sessions for this task.</p>)}
        <label>
          Description
          <textarea
            value={m.description}
            maxLength={5000}
            onChange={(e) => change({ description: e.target.value })}
            placeholder="Details, links or acceptance criteria"
          />
        </label>
        <details
          className="task-extra"
          open={
            !!(
              task?.meta?.minutes ||
              task?.meta?.tags.length ||
              task?.meta?.goal ||
              goal ||
              task?.meta?.planned ||
              planned ||
              stage ||
              (task?.meta?.stage && task.meta.stage !== "queue")
            )
          }
        >
          <summary>Planning, labels and goal</summary>
          <div className="st-fields">
            <label>
              Plan for
              <input
                type="date"
                min="2000-01-01"
                max="2199-12-31"
                value={m.planned ?? ""}
                onChange={(e) => change({ planned: e.target.value || null })}
              />
            </label>
            <label>
              Stage
              <select
                value={m.stage}
                onChange={(e) => change({ stage: e.target.value as TaskMeta["stage"] })}
              >
                {Object.entries(stages).map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Estimate in minutes
              <input
                type="number"
                min={0}
                max={10080}
                placeholder="Optional"
                value={m.minutes || ""}
                onChange={(e) => change({ minutes: +e.target.value })}
              />
            </label>
            <label>
              Labels
              <input
                maxLength={406}
                value={labels}
                placeholder="Separate with commas"
                onChange={(e) => setLabels(e.target.value)}
              />
            </label>
            <label>
              Goal
              <select value={m.goal ?? ""} onChange={(e) => change({ goal: e.target.value || null })}>
                <option value="">No goal</option>
                {m.goal && !goals.some((g) => g.data.id === m.goal) && (
                  <option value={m.goal}>Goal unavailable</option>
                )}
                {goals.map(({ data: g }) => (
                  <option value={g.id} key={g.id}>
                    {g.title}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </details>
        {m.checklist.map((row, i) => (
          <div className="st-tools" key={i}>
            <input
              aria-label={"Mark subtask " + (i + 1)}
              type="checkbox"
              checked={row.done}
              onChange={() =>
                change({ checklist: m.checklist.map((r, j) => (i === j ? { ...row, done: !row.done } : r)) })
              }
            />
            <label className="grow">
              <span className="sr-only">Subtask {i + 1}</span>
              <input
                required
                maxLength={160}
                placeholder="Subtask"
                value={row.title}
                onChange={(e) =>
                  change({
                    checklist: m.checklist.map((r, j) => (i === j ? { ...row, title: e.target.value } : r)),
                  })
                }
              />
            </label>
            <button
              className="st-icon"
              type="button"
              aria-label={"Remove subtask " + (i + 1)}
              onClick={() => change({ checklist: m.checklist.filter((_, j) => j !== i) })}
            >
              <X size={15} />
            </button>
          </div>
        ))}
        <button
          className="st-link"
          disabled={m.checklist.length >= 64}
          type="button"
          onClick={() => change({ checklist: [...m.checklist, { done: false, title: "" }] })}
        >
          <Plus size={16} />
          Add subtask
        </button>
        {available.length > 0 && (
          <Fold title={"Blocked by · " + m.depends.length}>
            {available.length > 15 && (
              <input
                type="search"
                aria-label="Filter dependencies"
                value={dependencySearch}
                onChange={(e) => {
                  findDependency(e.target.value);
                  showChoices(40);
                }}
                placeholder="Find a task or project…"
              />
            )}
            <div className="st-options">
              {matches.slice(0, dependencyLimit).map((t) => (
                <label key={t.id} className="st-check">
                  <input
                    type="checkbox"
                    checked={m.depends.includes(t.id)}
                    onChange={(e) =>
                      change({
                        depends: e.target.checked
                          ? [...m.depends, t.id]
                          : m.depends.filter((dep) => dep !== t.id),
                      })
                    }
                  />
                  {t.title}
                  {t.completedAt ? " · Done" : ""}
                </label>
              ))}
            </div>
            {matches.length > dependencyLimit && (
              <button type="button" className="st-link" onClick={() => showChoices((n) => n + 40)}>
                More tasks · {matches.length - dependencyLimit} remaining
              </button>
            )}
          </Fold>
        )}
        {task?.external && (
          <div className="st-stack">
            <small>
              Local copy from {providers[task.external.kind]}. Edits and completion stay in Atlas.
            </small>
            {taken && <small>The current item is already linked to another local copy.</small>}
            {reviewed && !relink && (
              <div role="alert">
                The source changed. Check the current item before linking it.
                <button
                  type="button"
                  className="st-link"
                  onClick={() => {
                    confirm("");
                    setError("");
                  }}
                >
                  Clear choice
                </button>
              </div>
            )}
            {origin ? (
              <div className="st-stack st-reviewed">
                <div className="st-between">
                  <strong>
                    {match && "Review link · "}
                    {origin.source.config.label}
                  </strong>
                  {origin.item.url && <OutLink url={origin.item.url}>Open source</OutLink>}
                </div>
                {origin.source.error && <small className="st-warn">Showing the last successful check.</small>}
                <span>{origin.item.title}</span>
                <small>
                  {[
                    match
                      ? (origin.source.data?.agent?.name ?? origin.source.config.target)
                      : origin.item.project,
                    origin.item.due,
                    origin.item.time,
                    origin.item.detail,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
                {match &&
                  (review ? (
                    <label className="st-check st-link-review">
                      <input
                        type="checkbox"
                        checked={!!relink}
                        onChange={(e) => {
                          setReviewFields([]);
                          confirm(e.target.checked ? JSON.stringify(review) : "");
                        }}
                      />
                      Link this exact item when I save
                    </label>
                  ) : (
                    <small>Refresh the original source to review this item.</small>
                  ))}
                {(!match || relink) && (
                  <div className="st-tools">
                    {title !== origin.item.title && (
                      <button type="button" className="st-btn" onClick={() => setTitle(origin.item.title)}>
                        Use source title
                      </button>
                    )}
                    {due !== origin.item.due && !(!origin.item.due && repeat) && (
                      <button type="button" className="st-btn" onClick={() => changeDate(origin.item.due)}>
                        Use source date
                      </button>
                    )}
                    {group !== origin.item.project && (
                      <button type="button" className="st-btn" onClick={() => setGroup(origin.item.project)}>
                        Use source project
                      </button>
                    )}
                    {origin.item.time && m.time !== origin.item.time && due === origin.item.due && (
                      <button
                        type="button"
                        className="st-btn"
                        onClick={() => change({ time: origin.item.time! })}
                      >
                        Use source time
                      </button>
                    )}
                    {origin.item.minutes && m.minutes !== origin.item.minutes && (
                      <button
                        type="button"
                        className="st-btn"
                        onClick={() => change({ minutes: origin.item.minutes! })}
                      >
                        Use source estimate
                      </button>
                    )}
                    {origin.item.tags?.some(
                      (tag) =>
                        !labels
                          .split(",")
                          .map((label) => label.trim())
                          .includes(tag),
                    ) && (
                      <button
                        type="button"
                        className="st-btn"
                        onClick={() =>
                          setLabels(
                            [
                              ...new Set([
                                ...labels
                                  .split(",")
                                  .map((tag) => tag.trim())
                                  .filter(Boolean),
                                ...origin.item.tags!,
                              ]),
                            ]
                              .slice(0, 12)
                              .join(", "),
                          )
                        }
                      >
                        Add source labels
                      </button>
                    )}
                    {origin.item.priority && m.priority !== origin.item.priority && (
                      <button
                        type="button"
                        className="st-btn"
                        onClick={() => change({ priority: origin.item.priority })}
                      >
                        Use source priority
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              !match && (
                <small>This item isn’t in the current source results. Its status hasn’t been inferred.</small>
              )
            )}
          </div>
        )}
        {external && !task?.completedAt && (
          <div className="st-stack st-reviewed">
            <strong>Follow source changes</strong>
            <small>
              Choose the fields to update from this source on refresh. Changing a followed field here makes it
              local. Completion, notes and project stay local.
            </small>
            <div className="st-tools">
              {watchedFields
                .filter((f) => f !== "time" || !!origin?.item.time || !!base?.follow?.fields.includes("time"))
                .map((field) => (
                  <label key={field} className="st-check">
                    <input
                      type="checkbox"
                      aria-label={"Follow " + followLabels[field].toLowerCase()}
                      checked={retained.includes(field)}
                      disabled={
                        (field === "time" && !retained.includes("dueDate")) ||
                        (!retained.includes(field) && !eligible(field))
                      }
                      onChange={(e) =>
                        chooseFields([
                          ...following.filter((f) => f !== field && !(field === "dueDate" && f === "time")),
                          ...(e.target.checked ? [field] : []),
                        ])
                      }
                    />
                    {followLabels[field]}
                  </label>
                ))}
            </div>
            {match && !relink ? (
              <small>
                {taken
                  ? "Updates are paused for this copy."
                  : "Updates are paused. Confirm this item, then choose which fields to follow."}
              </small>
            ) : !fresh ? (
              <small>
                Updates paused. Reconnect or refresh the original source. You can turn off following here.
              </small>
            ) : (
              <small>
                Only matching values can be linked. Missing fields are kept as they are. Repeating dates stay
                local.
              </small>
            )}
            {base?.follow?.fields.some((f) => !retained.includes(f)) && (
              <small>
                Saving stops updates for{" "}
                {base.follow.fields
                  .filter((f) => !retained.includes(f))
                  .map((f) => followLabels[f])
                  .join(", ")}
                .
              </small>
            )}
          </div>
        )}
        {projectChoice.notice}
        {conflict && !busy ? (
          <div className="st-stack st-alert" role="alert">
            {latest ? (
              <>
                <p>Another window changed this task. Review the saved version before using your draft.</p>
                <Fold title="View saved task">
                  <strong>{latest.title}</strong>
                  <p>
                    {[
                      latest.project,
                      latest.dueDate,
                      latest.meta?.priority,
                      latest.completedAt ? "Completed" : "Open",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {latest.meta?.description && <p>{latest.meta.description}</p>}
                  {latest.meta?.checklist.map((c, i) => (
                    <div key={i}>
                      {c.done ? "✓" : "○"} {c.title}
                    </div>
                  ))}
                </Fold>
                <div className="st-tools">
                  <button type="button" className="st-btn" onClick={latestValues}>
                    Load saved version
                  </button>
                  <button
                    type="button"
                    className="st-btn"
                    onClick={() => {
                      setBase(latest);
                      setError("");
                    }}
                  >
                    Keep my draft
                  </button>
                </div>
              </>
            ) : (
              <p>The original task has been deleted. Copy your draft before closing.</p>
            )}
          </div>
        ) : (
          <FormActions
            busy={busy}
            error={error}
            save={task ? "Save changes" : "Create task"}
            disabled={projectChoice.blocked}
            message={task?.repeat ? "Delete task and stop repeating?" : "Delete this task?"}
            remove={
              task
                ? async () => {
                    if (await save({ action: "remove", id }, revision)) close();
                  }
                : undefined
            }
          />
        )}
      </SaveForm>
      {scheduling && (
        <TaskSchedule
          initial={{
            id,
            title,
            day: m.planned ?? (due && due >= today ? due : today),
            minutes: m.minutes,
            block: m.block,
            more: base?.booking?.more,
            due,
          }}
          close={() => schedule(false)}
          apply={(block) => {
            change({ block });
            schedule(false);
          }}
        />
      )}
    </Modal>
  );
}
