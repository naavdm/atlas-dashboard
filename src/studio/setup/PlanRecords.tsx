import { useState } from "react";
import { listPaste, PasteButton, PasteTasks, useUnfinishedDraft } from "../PasteTasks";
import { ArrowRight, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import {
  setupContent,
  setupTaskTitle,
  planBytes,
  setupChecklistLimit,
  setupEstimateLimit,
  type SetupContent,
  type SetupPlan,
} from "@shared/setup-plan";
import { Modal, ErrorLine } from "../ui";
import { useStudio } from "../state";
import { counted } from "@shared/wording";
import { describeLink, type SetupProjectLink } from "@shared/setup-project";
import { type Project } from "@shared/projects";
import { ImportRepository } from "../ProjectLinks";

type Task = NonNullable<SetupContent["tasks"]>[number];
type Goal = NonNullable<SetupContent["goal"]>;
type Props = {
  initial: SetupContent;
  assistant?: SetupPlan;
  names: string[];
  projects: Project[];
  initialLink?: SetupProjectLink;
  close: () => void;
  apply: (value: SetupContent, link?: SetupProjectLink) => void;
};
const firstTask = (): Task => ({ title: "", today: true });
function extras(t: Task) {
  return !!(
    t.due ||
    t.planned ||
    t.minutes != null ||
    t.checklist?.some((s) => s.trim()) ||
    (t.priority && t.priority !== "normal")
  );
}
const goals: Record<Goal["source"], [string, string]> = {
  tasks: ["Complete these tasks", "Tasks"],
  routine: ["Check in to this routine", "Check-ins"],
  project: ["Finish this project", "Percent"],
  focus: ["Log time toward a target", "Minutes"],
  manual: ["Enter progress by hand", "Units"],
};
const trash = (label: string, action: () => void) => (
  <button type="button" className="st-icon" onClick={action} aria-label={label} title={label}>
    <Trash2 size={15} />
  </button>
);
const dateProps = { type: "date", min: "2000-01-01", max: "2199-12-31" };
export function PlanRecords({ initial, names, close, apply, assistant, projects, initialLink }: Props) {
  const { today } = useStudio();
  const [name, project] = useState(initial.project?.name ?? "");
  const [link, connect] = useState(initialLink);
  const [picking, pick] = useState(false);
  const [deadline, due] = useState(initial.project?.target ?? "");
  const [tasks, set] = useState<Task[]>(initial.tasks ?? [firstTask()]);
  const [open, expand] = useState<number>();
  const [routine, repeat] = useState(initial.routine);
  const [goal, track] = useState(initial.goal);
  const [job, automate] = useState(initial.automation);
  const [error, warn] = useState("");
  const [invalid, mark] = useState<{ row: number; field: string; message: string }>();
  const validation = (row: number, field: string) => ({
    id: "az-" + field + "-" + row,
    ...(invalid?.row === row && invalid.field === field
      ? { "aria-invalid": true, "aria-describedby": "az-planner-error" }
      : {}),
  });
  const [pasted, paste] = useState<string>();
  const [leaving, leave] = useState(false);
  const [baseline] = useState(() => JSON.stringify({ name, deadline, tasks, routine, goal, job }));
  const dirty =
    JSON.stringify({ name, deadline, tasks, routine, goal, job }) !== baseline || link !== initialLink;
  useUnfinishedDraft(dirty);
  const occupied = tasks.filter((t) => t.title.trim() || extras(t));
  const planned = tasks.filter((t) => (t.today || t.planned === today) && t.title.trim());
  const estimated = planned.filter((t) => t.minutes && t.minutes > 0 && t.minutes <= setupEstimateLimit);
  const minutes = estimated.reduce((sum, t) => sum + (t.minutes ?? 0), 0);
  const available = 25 - occupied.length;
  const count = tasks.filter((t) => t.title.trim()).length;
  function change(index: number, patch: Partial<Task>) {
    set((rows) => rows.map((t, i) => (i === index ? { ...t, ...patch } : t)));
  }
  function issue(i: number, field: string, message: string) {
    expand(i);
    mark({ row: i, field, message });
    requestAnimationFrame(() => document.getElementById("az-" + field + "-" + i)?.focus());
  }
  function submit() {
    mark(undefined);
    warn("");
    const label = name.trim();
    const records: Task[] = [];
    for (const [i, t] of tasks.entries()) {
      if (!t.title.trim()) {
        if (extras(t)) return issue(i, "title", "Give the task a name or remove the row.");
        continue;
      }
      if (!setupTaskTitle.safeParse(t.title).success)
        return issue(i, "title", "Use a short name without links, paths or private keys.");
      if (
        t.minutes !== undefined &&
        (!Number.isInteger(t.minutes) || t.minutes < 1 || t.minutes > setupEstimateLimit)
      )
        return issue(i, "estimate", "Enter an estimate of 1 to 10080 whole minutes.");
      const parts = t.checklist?.map((s) => s.trim()).filter(Boolean) ?? [];
      if (parts.length > setupChecklistLimit || parts.some((s) => !setupTaskTitle.safeParse(s).success))
        return issue(
          i,
          "checklist",
          "Use up to 64 subtasks, at most 160 characters each. Leave out links, paths and private keys.",
        );
      if (new Set(parts.map((s) => s.toLowerCase())).size !== parts.length)
        return issue(i, "checklist", "Give each subtask a different title.");
      records.push({ ...t, checklist: parts.length ? parts : undefined });
    }
    if (label && names.some((n) => n.toLowerCase() === label.toLowerCase()))
      return warn(
        "This project already exists. Clear the project name and deadline to select an existing project during review.",
      );
    if (!label && link) return warn("Give the project a name or remove the link from this draft.");
    if (!label && deadline) return warn("Give the project a name or clear the project deadline.");
    if (new Set(records.map((t) => t.title.trim().toLowerCase())).size !== records.length)
      return warn("Give each task a different title.");
    if (goal?.source === "project" && !label) return warn("Add a project name to track project progress.");
    if (goal?.source === "tasks" && goal.target > count)
      return warn("Your target needs at least " + goal.target + " tasks in this plan.");
    if (goal?.source === "routine" && !routine)
      return warn("Add the routine or choose another goal measure.");
    if (goal?.due && ["routine", "tasks", "focus"].includes(goal.source) && goal.due < today)
      return warn("Choose a goal date from today onward.");
    const draft: SetupContent = {
      ...(label ? { project: { name: label, target: deadline || undefined } } : {}),
      ...(records.length ? { tasks: records } : {}),
      ...(goal ? { goal } : {}),
      ...(routine ? { routine } : {}),
      ...(job ? { automation: job } : {}),
    };
    if (
      new TextEncoder().encode(JSON.stringify(assistant ? { ...assistant, create: draft } : draft)).length >
      planBytes
    )
      return warn("Keep your first plan under 24 KB. You can add more tasks after setup.");
    const result = setupContent.safeParse(draft);
    if (!result.success) {
      const key = result.error.issues[0]?.path[0];
      return warn(
        "Check " +
          (key === "automation"
            ? "the tracker"
            : key === "tasks"
              ? "your task titles"
              : "the " + String(key ?? "plan")) +
          ". Use short names without links, paths or private keys.",
      );
    }
    apply(result.data, link);
  }
  return (
    <Modal title="Plan your first day" close={() => (dirty ? leave(true) : close())} wide>
      <form
        className="az-records st-stack"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        onChange={() => {
          warn("");
          mark(undefined);
        }}
      >
        <small>Everything stays in this draft until you review and apply it.</small>
        <div className="st-fields">
          <label>
            New project{" "}
            <input
              data-focus
              autoComplete="off"
              maxLength={48}
              value={name}
              onChange={(e) => project(e.target.value)}
              placeholder="Optional · leave blank for Inbox"
            />
          </label>
          <label>
            Project deadline
            <input {...dateProps} value={deadline} onChange={(e) => due(e.target.value)} />
          </label>
        </div>
        {link ? (
          <div className="st-source-note">
            <small>{describeLink(link)}</small>
            <div className="st-tools">
              <button type="button" className="st-link" onClick={() => pick(true)}>
                Change link
              </button>
              <button
                type="button"
                className="st-link"
                onClick={() => {
                  connect(undefined);
                  warn("");
                }}
              >
                Remove link
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="st-link" onClick={() => pick(true)}>
            Link a repository or folder
          </button>
        )}
        {names.length > 0 && !name.trim() && (
          <small>Leave the project name blank to choose a saved project during review.</small>
        )}
        <section className="az-record-group" aria-label="Planned tasks">
          <div className="st-between">
            <h3>Tasks</h3>
            <small>
              {planned.length} in My Day
              {minutes > 0 &&
                " · " +
                  minutes +
                  " min estimated" +
                  (estimated.length < planned.length
                    ? " across " + estimated.length + " of " + planned.length
                    : "")}
            </small>
          </div>
          {tasks.map((t, i) => (
            <div className="az-record-task" key={i}>
              <div className="az-record-line">
                <input
                  maxLength={160}
                  {...validation(i, "title")}
                  aria-label={"Task " + (i + 1)}
                  onPaste={(e) => listPaste(e, paste)}
                  value={t.title}
                  placeholder="What’s next?"
                  onChange={(e) => change(i, { title: e.target.value })}
                  autoComplete="off"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      if (!t.title.trim()) return;
                      const form = e.currentTarget.form;
                      if (i === tasks.length - 1 && tasks.length < 25) set([...tasks, firstTask()]);
                      requestAnimationFrame(() =>
                        form?.querySelector<HTMLInputElement>('[aria-label="Task ' + (i + 2) + '"]')?.focus(),
                      );
                    }
                  }}
                />
                <label className="st-check">
                  <input
                    type="checkbox"
                    checked={!!t.today || t.planned === today}
                    aria-label={"Task " + (i + 1) + " in My Day"}
                    onChange={(e) => change(i, { today: e.target.checked, planned: undefined })}
                  />
                  Today
                </label>
                <button
                  type="button"
                  aria-label={"Task " + (i + 1) + " details"}
                  aria-expanded={open === i}
                  className="st-icon"
                  onClick={() => expand(open === i ? undefined : i)}
                  title="Dates, priority, estimate and subtasks"
                >
                  <SlidersHorizontal size={15} />
                </button>
                {trash("Remove task " + (i + 1), () => {
                  mark(undefined);
                  set(tasks.filter((_, key) => key !== i));
                  expand(undefined);
                })}
              </div>
              {open === i ? (
                <>
                  <div className="st-fields">
                    <label>
                      Planned date
                      <input
                        {...dateProps}
                        value={t.today ? today : (t.planned ?? "")}
                        onChange={(e) => change(i, { today: false, planned: e.target.value || undefined })}
                      />
                    </label>
                    <label>
                      Due date
                      <input
                        {...dateProps}
                        value={t.due ?? ""}
                        onChange={(e) => change(i, { due: e.target.value || undefined })}
                      />
                    </label>
                    <label>
                      Estimate in minutes
                      <input
                        type="number"
                        inputMode="numeric"
                        {...validation(i, "estimate")}
                        placeholder="Optional"
                        min={1}
                        max={setupEstimateLimit}
                        step={1}
                        value={t.minutes ?? ""}
                        onChange={(e) =>
                          change(i, { minutes: e.target.value ? e.target.valueAsNumber : undefined })
                        }
                      />
                    </label>
                    <label>
                      Priority
                      <select
                        value={t.priority ?? "normal"}
                        onChange={(e) => change(i, { priority: e.target.value as Task["priority"] })}
                      >
                        {["low", "normal", "high", "urgent"].map((k) => (
                          <option key={k} value={k}>
                            {k[0].toUpperCase() + k.slice(1)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label>
                    Subtasks
                    <textarea
                      rows={2}
                      placeholder="One per line"
                      autoComplete="off"
                      {...validation(i, "checklist")}
                      value={t.checklist?.join("\n") ?? ""}
                      onChange={(e) =>
                        change(i, { checklist: e.target.value ? e.target.value.split("\n") : undefined })
                      }
                    />
                  </label>
                </>
              ) : (
                extras(t) && (
                  <small>
                    {[
                      t.planned && "Planned " + t.planned,
                      t.minutes && t.minutes + " min",
                      t.checklist?.some((s) => s.trim()) &&
                        counted(t.checklist.filter((s) => s.trim()).length, "subtask"),
                      t.due && "Due " + t.due,
                      t.priority && t.priority !== "normal" && t.priority + " priority",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                )
              )}
              {invalid?.row === i && (
                <p className="st-alert" id="az-planner-error" role="alert">
                  {invalid.message}
                </p>
              )}
            </div>
          ))}
          <div className="st-tools">
            {tasks.length < 25 && (
              <button
                type="button"
                className="st-link"
                onClick={(e) => {
                  const form = e.currentTarget.form;
                  set([...tasks, firstTask()]);
                  requestAnimationFrame(() =>
                    form
                      ?.querySelector<HTMLInputElement>('[aria-label="Task ' + (tasks.length + 1) + '"]')
                      ?.focus(),
                  );
                }}
              >
                <Plus size={15} /> Add task
              </button>
            )}
            {available > 0 && <PasteButton open={() => paste("")} />}
          </div>
        </section>
        {routine && (
          <section className="az-record-group">
            <div className="st-between">
              <h3>Routine</h3>
              {trash("Remove routine", () => repeat(undefined))}
            </div>
            <label>
              Routine name
              <input
                required
                autoFocus={!initial.routine}
                value={routine.title}
                maxLength={100}
                onChange={(e) => repeat({ ...routine, title: e.target.value })}
              />
            </label>
            <div className="st-fields">
              <label>
                Repeat
                <select
                  value={routine.days}
                  onChange={(e) => repeat({ ...routine, days: e.target.value as typeof routine.days })}
                >
                  <option value="daily">Every day</option>
                  <option value="weekdays">Weekdays</option>
                  <option value="weekends">Weekends</option>
                </select>
              </label>
              <label>
                Time of day
                <input
                  type="time"
                  value={routine.time ?? ""}
                  onChange={(e) => repeat({ ...routine, time: e.target.value || undefined })}
                />
              </label>
            </div>
          </section>
        )}
        {goal && (
          <section className="az-record-group">
            <div className="st-between">
              <h3>Goal</h3>
              {trash("Remove goal", () => track(undefined))}
            </div>
            <label>
              Goal title
              <input
                required
                autoFocus={!initial.goal}
                value={goal.title}
                maxLength={100}
                onChange={(e) => track({ ...goal, title: e.target.value })}
              />
            </label>
            <label>
              How to measure
              <select
                value={goal.source}
                onChange={(e) => {
                  const source = e.target.value as Goal["source"];
                  track({
                    ...goal,
                    source,
                    target:
                      source === "project"
                        ? 100
                        : source === "tasks"
                          ? Math.max(1, count)
                          : source === "focus"
                            ? 30
                            : 1,
                  });
                }}
              >
                {(Object.keys(goals) as Goal["source"][]).map((k) => (
                  <option key={k} value={k}>
                    {goals[k][0]}
                  </option>
                ))}
              </select>
            </label>
            <div className="st-fields">
              <label>
                Target · {goals[goal.source][1]}
                <input
                  required
                  type="number"
                  step={1}
                  min={1}
                  max={goal.source === "project" ? 100 : 1000000}
                  value={goal.target || ""}
                  onChange={(e) => track({ ...goal, target: Number(e.target.value) })}
                />
              </label>
              <label>
                Goal date
                <input
                  {...dateProps}
                  value={goal.due ?? ""}
                  onChange={(e) => track({ ...goal, due: e.target.value || undefined })}
                />
              </label>
            </div>
          </section>
        )}
        {job && (
          <section className="az-record-group">
            <div className="st-between">
              <h3>Paused tracker</h3>
              {trash("Remove tracker", () => automate(undefined))}
            </div>
            <div className="st-fields">
              <label>
                Tracker title
                <input
                  required
                  value={job.title}
                  maxLength={100}
                  onChange={(e) => automate({ ...job, title: e.target.value })}
                />
              </label>
              <label>
                Schedule label
                <input
                  required
                  value={job.schedule}
                  maxLength={140}
                  onChange={(e) => automate({ ...job, schedule: e.target.value })}
                />
              </label>
            </div>
            <small>Only a local record. No job will run.</small>
          </section>
        )}
        {(!goal || !routine) && (
          <div className="st-tools">
            {!routine && (
              <button
                className="st-btn"
                type="button"
                onClick={() => repeat({ title: "", days: "weekdays" })}
              >
                <Plus size={15} /> Add routine
              </button>
            )}
            {!goal && (
              <button
                className="st-btn"
                type="button"
                onClick={() =>
                  track({
                    title: "",
                    source: count ? "tasks" : routine ? "routine" : "manual",
                    target: Math.max(1, count),
                  })
                }
              >
                <Plus size={15} /> Add goal
              </button>
            )}
          </div>
        )}
        <ErrorLine error={error} />
        <footer className="st-actions">
          <button type="button" className="st-link" onClick={close}>
            Cancel
          </button>
          <button className="st-btn primary" type="submit">
            Review records <ArrowRight size={15} />
          </button>
        </footer>
      </form>
      {picking && (
        <ImportRepository
          cards={projects}
          directory={link?.kind === "directory"}
          close={() => pick(false)}
          setup={{
            name,
            propose: (title, choice) => {
              project(title);
              connect(choice);
              warn("");
              pick(false);
            },
          }}
        />
      )}
      {pasted !== undefined && (
        <PasteTasks
          initial={pasted}
          close={() => paste(undefined)}
          draft={{
            mode: "setup",
            project: name,
            titles: occupied.map((t) => t.title),
            capacity: available,
            apply: (titles, today) => {
              set([...occupied, ...titles.map((title) => ({ title, today }))]);
              expand(undefined);
              warn("");
              paste(undefined);
            },
          }}
        />
      )}
      {leaving && (
        <Modal compact title="Discard these edits?" close={() => leave(false)}>
          <div className="st-stack">
            <p>Review your records to keep them in the setup draft.</p>
            <footer className="st-actions">
              <button type="button" className="st-btn primary" onClick={() => leave(false)}>
                Keep editing
              </button>
              <button type="button" className="st-btn danger" onClick={close}>
                Discard edits
              </button>
            </footer>
          </div>
        </Modal>
      )}
    </Modal>
  );
}
