import { TopThreeButton } from "./TopThree";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarClock,
  CalendarDays,
  Check,
  ChevronRight,
  FileInput,
  Link2,
  Plus,
  Sunrise,
  X,
} from "lucide-react";
import { inMyDay, nextDay, taskLists, workDate, taskBlocks, visibleBlock } from "../lib/task-list";
import { workQueue } from "@shared/project-work";
import { calendarClock } from "../lib/zoned";
import { blockEnded, missedWork, occupiedMinutes, pastDue, type FitTask } from "../lib/day-fit";
import { PlanReview, duration, type Approval } from "./PlanReview";
import { dayLabel, go, useStudio, useTasks } from "./state";
import { Modal } from "./ui";
import { listPaste, PasteButton, PasteTasks, useUnfinishedDraft } from "./PasteTasks";
import { ScheduleExisting } from "./TaskSchedule";
import { minuteNumber } from "./time-slots";
import type { DayPick, DayPlanCommand, Todo } from "@shared/todos";
import { reviewedWork, workChoices } from "@shared/day-sources";
import { DayReviewButton } from "./DayReview";
import { DayTools, ToolPicks } from "./DayTools";
import { useSources } from "./connections";
import { TaskTransfer } from "./TaskTransfer";
import type { PlanJump } from "../components/home/HomeTodos";
import { FirstDay, saveFirstDraft } from "./FirstDay";
import "./day-plan.css";

function blank() {
  return { id: crypto.randomUUID(), title: "", planned: true, dueDate: "", showDate: false, estimate: "" };
}
function selectionLabel(task: Todo) {
  return [task.title, task.project, task.meta?.planned && "Planned " + dayLabel(task.meta.planned)]
    .filter(Boolean)
    .join(" · ");
}

type Props = {
  requestOpen?: boolean;
  opened?: () => void;
  hasWidget: boolean;
  showPlan: (jump: PlanJump) => void;
};
type ApprovedPlan = {
  command: Omit<DayPlanCommand, "expectedRevision" | "requestId">;
  view: PlanJump["view"];
};

export function DayLauncher(props: Props) {
  const { workspace, masked } = useStudio();
  const [open, setOpen] = useState(() => location.hash === "#home/start-quick" && !masked);
  useEffect(() => {
    if (masked) return;
    if (props.requestOpen) {
      setOpen(true);
      props.opened?.();
    }
    try {
      if (sessionStorage.getItem("atlas:first-day") === workspace.id) {
        sessionStorage.removeItem("atlas:first-day");
        setOpen(true);
      }
    } catch {
      /* The same entry point works without browser storage. */
    }
  }, [workspace.id, masked, props.requestOpen]);
  return (
    <>
      <button
        className="home-icon-button day-launch"
        type="button"
        aria-label="Plan my day"
        aria-haspopup="dialog"
        title="Plan my day"
        onClick={() => setOpen(true)}
      >
        <Sunrise size={18} aria-hidden />
        <span>Plan my day</span>
      </button>
      {open && (
        <DayPlan
          {...props}
          close={() => {
            if (location.hash === "#home/start-quick") history.replaceState(null, "", "#home");
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function TaskLabel({
  task: t,
  blocked,
  date,
  today,
  minute,
}: {
  task: Todo;
  blocked: boolean;
  date: string;
  today: string;
  minute: string;
}) {
  const block = visibleBlock(t, date, date === today ? minute : "");
  const planned = t.meta?.planned;
  const priority = t.meta?.priority;
  const due = t.dueDate;
  const detail = [
    blocked && "Blocked",
    t.project,
    due &&
      (pastDue(t, today, minute) ? "Overdue " : "Due ") +
        (due === today ? "today" : dayLabel(due)) +
        (t.meta?.time ? " " + t.meta.time : ""),
    planned &&
      planned !== block?.day &&
      (planned === date ? "Planned" : (planned < today ? "Missed " : "Planned ") + dayLabel(planned)),
    block &&
      (blockEnded(block, today, minute) ? "Past block " : block.day === date ? "" : "Reserved ") +
        (block.day === date ? "" : dayLabel(block.day) + " ") +
        block.from +
        "–" +
        block.until,
    t.meta?.minutes && duration(t.meta.minutes),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span className="dp-label">
      <span>{t.title}</span>
      <small>
        {(priority === "urgent" || priority === "high") && (
          <b>
            {priority === "urgent" ? "Urgent" : "High"}
            {detail && " · "}
          </b>
        )}
        {detail}
      </small>
    </span>
  );
}

function DayPlan({ close, hasWidget, showPlan }: Props & { close: () => void }) {
  const { today, now, prefs, timeZone, workspace, openSetup } = useStudio();
  const [simple, simplify] = useState(() => location.hash === "#home/start-quick");
  const [stored, markStored] = useState(false);
  const [draftProblem, showProblem] = useState("");
  const { data, query, save, busy, error, setError, hasPending } = useTasks();
  const [unconfirmed, retry] = useState<ApprovedPlan>();
  const [date, setDate] = useState(today);
  const tomorrow = nextDay(today);
  const when = date === today ? "Today" : date === tomorrow ? "Tomorrow" : dayLabel(date);
  const [booking, setBooking] = useState<Todo>();
  const [fitting, arrange] = useState(false);
  const [files, importFile] = useState(false);
  const [bring, openTools] = useState(false);
  const [copies, stage] = useState<DayPick[]>([]);
  const [leaving, leave] = useState(false);
  const reading = bring || copies.length > 0;
  const sources = useSources(reading);
  const tools = useMemo(
    () => workChoices(reading ? sources.data : undefined, reading ? data.items : []),
    [reading, sources.data, data.items],
  );
  const changedCopies = copies.some((pick) => !reviewedWork(tools.options, pick));
  const [mode, choose] = useState<string>();
  const [name, rename] = useState("");
  const [target, setTarget] = useState("");
  const [entries, setEntries] = useState(() => [blank()]);
  const [pasted, paste] = useState<string>();
  const occupied = entries.filter(
    (t) => t.title.trim() || t.dueDate || t.estimate || t.showDate || !t.planned,
  );
  const [picked, select] = useState(new Map<string, Todo>());
  const [term, search] = useState("");
  const [list, setList] = useState("all");
  const [limit, more] = useState(4);
  const [dayLimit, moreDay] = useState(20);
  const [review, setReview] = useState<PlanJump["view"]>();
  const last = useRef<HTMLInputElement>(null);
  const focusNew = useRef(false);
  useEffect(() => {
    if (focusNew.current) last.current?.focus();
    focusNew.current = false;
  }, [entries.length]);
  const { names, projects, open, day, candidates, blocked, openById } = useMemo(() => {
    const projects = new Map(data.projects?.map((p) => [p.name, p.id]));
    const names = [...new Set([...projects.keys(), ...data.items.map((t) => t.project).filter(Boolean)])];
    const { open, day } = taskLists(data.items, null, date);
    const { rows, blocked } = workQueue(open, open, date);
    return {
      names,
      projects,
      open,
      day,
      candidates: rows.filter((t) => !inMyDay(t, date)),
      blocked,
      openById: new Map(open.map((t) => [t.id, t])),
    };
  }, [data, date]);
  const initial = !names.length && !data.items.length;
  const quick = simple && initial && !!query.data;
  const choice = mode ?? (initial ? "new" : "");
  const creating = choice === "new";
  const linked = choice.startsWith("#") ? data.projects?.find((p) => p.id === choice.slice(1)) : undefined;
  const missingProject =
    (choice.startsWith("#") && !linked) ||
    (choice.startsWith("@") && (projects.has(choice.slice(1)) || !names.includes(choice.slice(1))));
  const project = creating ? name.trim() : (linked?.name ?? (choice.startsWith("@") ? choice.slice(1) : ""));
  const duplicate = creating && project && names.some((n) => n.toLowerCase() === project.toLowerCase());
  const tasks = entries.filter((t) => t.title.trim());
  const adding = tasks.length + copies.length > 0;
  const dirty =
    !review &&
    !unconfirmed &&
    !!(
      picked.size ||
      copies.length ||
      name.trim() ||
      target ||
      entries.some((row) => row.title.trim() || row.dueDate || row.estimate)
    );
  useUnfinishedDraft(dirty && !stored);
  function exit() {
    if (busy) return;
    if (dirty) leave(true);
    else close();
  }
  const needle = term.trim().toLowerCase();
  const selectedTasks = candidates.filter((t) => picked.has(t.id));
  const selected = selectedTasks.map((t) => t.id);
  // A background refresh can advance the revision while a person is
  // selecting tasks. Never overwrite another tab's new planned day silently.
  const changedPicks = Array.from(picked.values()).filter((before) => {
    const latest = openById.get(before.id);
    return (
      !latest ||
      latest.title !== before.title ||
      latest.project !== before.project ||
      (latest.meta?.planned ?? null) !== (before.meta?.planned ?? null)
    );
  });
  const stale = changedPicks.length > 0;
  const minute = calendarClock.minute(now);
  const missed = candidates.filter((t) => missedWork(t, today, minute));
  const ready = candidates.filter(
    (t) =>
      !blocked.has(t.id) && (t.meta?.stage ?? "queue") === "queue" && (!workDate(t) || workDate(t) <= date),
  );
  const group =
    list === "missed" ? missed : list === "ready" ? ready : list === "picked" ? selectedTasks : candidates;
  const filtered = !needle
    ? group
    : group.filter((t) =>
        [t.title, t.project, ...(t.meta?.tags ?? [])].join(" ").toLowerCase().includes(needle),
      );
  const known = [...day, ...selectedTasks];
  const pending = tasks.filter((t) => t.planned || t.dueDate === date);
  const estimated = [
    ...known.map((t) => t.meta?.minutes ?? 0),
    ...pending.map((t) => Number(t.estimate)),
    ...copies.map((p) => p.expected.minutes),
  ].filter((n) => Number.isInteger(n) && n > 0 && n <= 10080);
  const reserved = known.flatMap((t) =>
    taskBlocks(t)
      .filter((b) => b.day === date)
      .map((b) => ({
        id: t.id,
        title: t.title,
        start: minuteNumber(b.from),
        end: minuteNumber(b.until),
      })),
  );
  const booked = occupiedMinutes(reserved).reduce((total, [from, until]) => total + until - from, 0);
  const estimate = estimated.reduce((sum, n) => sum + n, 0);
  const newDayCount = pending.length + selected.length + copies.length;
  const dayCount = day.length + newDayCount;
  const hint = [
    estimate ? duration(estimate) + " estimated for " + estimated.length + " of " + dayCount : "",
    booked ? duration(booked) + " in task blocks" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const missingTask = !adding && creating && (!!name.trim() || !!target);
  const requireProject = creating && !project && (!initial || !!target);
  const invalid =
    busy ||
    !query.data ||
    stale ||
    changedCopies ||
    date < today ||
    missingTask ||
    (adding && (missingProject || requireProject || !!duplicate));
  const original = data.originalDays?.find((d) => d.day === date);
  const confirmExisting = !original && day.length > 0 && !adding && !selected.length;
  const canSave = !invalid && (adding || !!selected.length || confirmExisting);
  const canFit = !invalid && !!(known.length || copies.length || tasks.some((t) => t.planned));
  const fitTasks: FitTask[] = fitting
    ? [
        ...known.map((t) => ({
          id: t.id,
          title: t.title,
          project: t.project,
          dueDate: t.dueDate,
          dueTime: t.meta?.time,
          estimate: t.meta?.minutes ?? 0,
          block: visibleBlock(t, date, date === today ? minute : ""),
          multiple: !!t.booking?.more.length,
          priority: t.meta?.priority ?? ("normal" as const),
          blocked: blocked.has(t.id),
        })),
        ...copies.map(({ id, expected: row }) => ({
          id,
          title: row.title,
          project,
          dueDate: row.dueDate,
          dueTime: row.time,
          estimate: row.minutes,
          priority: row.priority,
          blocked: false,
        })),
        ...tasks
          .filter((t) => t.planned)
          .map((t) => ({
            id: t.id,
            title: t.title.trim(),
            project,
            dueDate: t.dueDate || null,
            estimate: Number(t.estimate),
            priority: prefs.priority,
            blocked: false,
          })),
      ]
    : [];

  function changeDate(next: string) {
    setDate(next);
    moreDay(20);
    setList("all");
    more(4);
    setError("");
  }
  function reveal(view: PlanJump["view"]) {
    if (!hasWidget || date !== today) {
      setReview(view);
      return;
    }
    close();
    showPlan({ date, view });
  }
  async function submit(approval?: Approval) {
    if (approval ? !canFit : !canSave) return false;
    if (calendarClock.day(Date.now()) > date) {
      setError("The day has changed. Choose today or tomorrow before saving.");
      return false;
    }
    const command: ApprovedPlan["command"] = {
      action: "planDay",
      originalZone: dayCount || approval ? timeZone : undefined,
      day: date,
      selected,
      priority: prefs.priority,
      project: adding ? project : "",
      projectId: adding ? linked?.id : undefined,
      createProject: adding && creating && !!project,
      target: adding && creating && project && target ? target : null,
      fromTools: copies.length ? copies : undefined,
      tasks: tasks.map((t) => ({
        title: t.title.trim(),
        planned: t.planned,
        dueDate: t.dueDate || null,
        minutes: t.estimate ? Number(t.estimate) : undefined,
        block: approval?.placements.get(t.id),
      })),
      schedule: approval && {
        ...approval.calendar,
        rows: [...known, ...copies].flatMap((t) => {
          const block = approval.placements.get(t.id);
          return block
            ? [{ id: t.id, block, previous: "expected" in t ? undefined : (t.meta?.block ?? undefined) }]
            : [];
        }),
      },
    };
    return commit({ command, view: newDayCount || approval || confirmExisting ? "day" : "open" });
  }
  async function commit(plan: ApprovedPlan) {
    const ok = await save(plan.command);
    // Both responses can be lost after the store commits. Never re-plan the
    // same work around its own saved blocks. Keep the approved body immutable
    // and let useWrite retry with the original idempotency key and revision.
    if (!ok && hasPending()) {
      arrange(false);
      retry(plan);
      return;
    }
    retry(undefined);
    if (!ok && copies.length) void sources.refetch();
    if (ok) {
      arrange(false);
      reveal(plan.view);
    }
    return ok;
  }
  function patch(id: string, update: Partial<ReturnType<typeof blank>>) {
    setEntries((rows) => rows.map((row) => (row.id === id ? { ...row, ...update } : row)));
  }
  function add() {
    focusNew.current = true;
    setEntries((prev) => [...prev, blank()]);
  }

  if (stored)
    return (
      <Modal title="First day saved for later" close={close} compact>
        <div className="st-stack">
          <p>
            Resume from Settings on this device. Your draft is private to this browser. No tasks or projects
            have been created.
          </p>
          <div className="st-actions">
            <button
              className="st-link"
              onClick={() => {
                close();
                openSetup("guided");
              }}
            >
              Resume setup
            </button>
            <button className="st-btn primary" onClick={close}>
              Open Home
            </button>
          </div>
        </div>
      </Modal>
    );
  if (review)
    return (
      <Modal
        title={review === "day" ? (date === today ? "My Day" : when + " · " + dayLabel(date)) : "Open tasks"}
        close={close}
        busy={busy}
      >
        <div className="dp-stack">
          <p role="status">
            {(review === "day" ? day : open).length
              ? "Check off tasks here or open Tasks for details."
              : "All caught up."}
          </p>
          {(review === "day" ? day : open).slice(0, dayLimit).map((t) => (
            <button
              type="button"
              className="dp-item dp-complete"
              key={t.id}
              role="checkbox"
              aria-checked={false}
              disabled={busy}
              onClick={() => void save({ action: "complete", id: t.id, done: true, timeZone })}
            >
              <span aria-hidden="true" className="dp-box" />
              <TaskLabel task={t} blocked={blocked.has(t.id)} date={date} today={today} minute={minute} />
            </button>
          ))}
          {(review === "day" ? day : open).length > dayLimit && (
            <button type="button" className="st-link" onClick={() => moreDay(dayLimit + 30)}>
              Show more
            </button>
          )}
          {error && <p role="alert">{error}</p>}
          {review === "day" && (
            <button
              type="button"
              className="st-btn"
              onClick={() => {
                close();
                go("calendar", date);
              }}
            >
              Open calendar
            </button>
          )}
          <button className="st-btn primary" onClick={close}>
            Done
          </button>
        </div>
      </Modal>
    );
  return (
    <Modal title={quick ? "Plan my first day" : "Plan my day"} close={exit} busy={busy}>
      {leaving && (
        <Modal compact title="Discard this plan?" close={() => leave(false)}>
          <div className="st-stack">
            <p>
              Your unsaved picks and new tasks will be lost. Files and connections you already saved stay in
              Atlas.
            </p>
            {quick && <p>Or keep this draft on this device and resume it in Settings.</p>}
            {draftProblem && <p role="alert">{draftProblem}</p>}
            <div className="st-actions">
              {quick && (
                <button
                  type="button"
                  className="st-btn"
                  onClick={() => {
                    const problem = saveFirstDraft(workspace.id, project, entries, date);
                    if (problem) showProblem(problem);
                    else markStored(true);
                  }}
                >
                  Save draft on this device
                </button>
              )}
              <button type="button" className="st-btn primary" data-focus onClick={() => leave(false)}>
                Keep editing
              </button>
              <button type="button" className="st-link" onClick={close}>
                Discard plan
              </button>
            </div>
          </div>
        </Modal>
      )}
      {files && <TaskTransfer planning close={() => importFile(false)} />}
      {bring && (
        <DayTools
          query={sources}
          choices={tools}
          picks={copies}
          project={project}
          when={when}
          close={() => openTools(false)}
          apply={(items) => {
            stage(items);
            openTools(false);
            setError("");
          }}
        />
      )}
      {booking && <ScheduleExisting day={date} task={booking} close={() => setBooking(undefined)} />}
      {pasted !== undefined && (
        <PasteTasks
          initial={pasted}
          close={() => paste(undefined)}
          draft={{
            mode: "plan",
            project,
            titles: occupied.map((t) => t.title),
            capacity: 12 - occupied.length,
            plannedLabel: "Plan for " + when.toLowerCase(),
            apply: (titles, planned) => {
              setEntries([...occupied, ...titles.map((title) => ({ ...blank(), title, planned }))]);
              paste(undefined);
            },
          }}
        />
      )}
      {fitting && (
        <PlanReview
          day={date}
          tasks={fitTasks}
          busy={busy}
          error={error}
          clearError={() => setError("")}
          invalid={invalid}
          canSave={canSave}
          close={() => {
            arrange(false);
            setError("");
          }}
          save={submit}
        />
      )}
      {unconfirmed ? (
        <div className="dp-stack">
          <strong role="alert">We couldn’t confirm your plan for {dayLabel(date)}.</strong>
          <p>
            Retry the original save to check whether it went through. If you close this window, check Tasks
            before entering the same work again.
          </p>
          <button
            type="button"
            className="st-btn primary"
            disabled={busy}
            onClick={() => void commit(unconfirmed)}
          >
            {busy ? "Checking…" : "Retry original save"}
          </button>
        </div>
      ) : query.isPending ? (
        <p role="status">Loading tasks…</p>
      ) : query.isError && !query.data ? (
        <p role="alert">
          Couldn’t load your tasks.{" "}
          <button className="st-link" onClick={() => void query.refetch()}>
            Retry
          </button>
        </p>
      ) : (
        <form
          className="dp-stack dp-plan"
          onSubmit={(e) => {
            e.preventDefault();
            if (e.target === e.currentTarget) void submit();
          }}
        >
          <div className="dp-body dp-stack">
            {date < today && (
              <small role="alert">It’s a new day. Choose Today to keep working on this plan.</small>
            )}
            {quick ? (
              <div className="dp-head">
                <Sunrise size={21} />
                <div className="grow">
                  <strong>Today · {dayLabel(date)}</strong>
                  <small>Enter a task. Save the plan, then check it off on Home.</small>
                </div>
              </div>
            ) : (
              <div className="dp-head">
                <Sunrise size={21} aria-hidden />
                <div className="grow">
                  <strong>
                    {dayLabel(date)} · {dayCount ? dayCount + " for " + when.toLowerCase() : when}
                  </strong>
                  <small>
                    {initial && !hint
                      ? "Start with a task. Add a project to see progress on Home."
                      : hint || "Includes planned, scheduled and due tasks."}
                  </small>
                  <div className="st-tools dp-day-tools">
                    <DayReviewButton disabled={busy} />
                    {date === today && <TopThreeButton disabled={busy} />}
                  </div>
                </div>
                <button
                  type="button"
                  className="st-btn dp-switch"
                  disabled={busy}
                  aria-label={date === today ? "Plan tomorrow" : "Plan today"}
                  onClick={() => changeDate(date === today ? tomorrow : today)}
                >
                  {date === today ? "Tomorrow" : "Today"}
                </button>
              </div>
            )}
            <div className="dp-columns" data-first={quick} data-split={!!(day.length || candidates.length)}>
              <div className="dp-stack dp-existing">
                {day.length > 0 && (
                  <details className="dp-current" open={!candidates.length}>
                    <summary>
                      {date === today ? "Already in My Day" : "Already in tomorrow’s plan"} · {day.length}
                    </summary>
                    <div className="dp-scroll">
                      {day.slice(0, dayLimit).map((t) => (
                        <div key={t.id} className="dp-item">
                          <button
                            type="button"
                            className="st-icon"
                            aria-label={"Schedule " + t.title}
                            title="Schedule individually"
                            disabled={busy}
                            onClick={() => setBooking(t)}
                          >
                            <CalendarClock size={16} />
                          </button>
                          <TaskLabel
                            task={t}
                            blocked={blocked.has(t.id)}
                            date={date}
                            today={today}
                            minute={minute}
                          />
                        </div>
                      ))}
                      {dayLimit < day.length && (
                        <button className="st-link" type="button" onClick={() => moreDay(dayLimit + 30)}>
                          Show more planned tasks
                        </button>
                      )}
                    </div>
                    <small>Scheduling one task here saves it separately.</small>
                    {!picked.size && !adding && (
                      <button className="st-link" type="button" onClick={() => reveal("day")}>
                        {date === today ? "View My Day" : "View tomorrow"} <ChevronRight size={14} />
                      </button>
                    )}
                  </details>
                )}
                {candidates.length > 0 && (
                  <section className="dp-tasks" aria-label="Open tasks">
                    <div className="dp-between">
                      <strong>Bring into {when.toLowerCase()}</strong>
                      <small aria-live="polite">{selected.length} selected</small>
                    </div>
                    {(candidates.length > 5 || missed.length > 0 || term || list !== "all") && (
                      <div className="dp-find">
                        <input
                          type="search"
                          aria-label="Find open tasks"
                          placeholder="Find tasks"
                          value={term}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") e.preventDefault();
                          }}
                          onChange={(e) => {
                            search(e.target.value);
                            more(4);
                          }}
                        />
                        <select
                          aria-label="Filter open tasks"
                          value={list}
                          onChange={(e) => {
                            setList(e.target.value);
                            more(4);
                          }}
                        >
                          <option value="all">All · {candidates.length}</option>
                          <option value="missed">Missed · {missed.length}</option>
                          <option value="ready">Ready · {ready.length}</option>
                          <option value="picked">Picked · {selected.length}</option>
                        </select>
                      </div>
                    )}
                    {list === "missed" && (
                      <small>
                        Past plans, overdue work and unfinished time blocks. Deadlines stay in place.
                      </small>
                    )}
                    <div className="dp-scroll" key={date + list} data-preview={limit === 4}>
                      {filtered.slice(0, limit).map((t) => (
                        <label key={t.id} className="dp-item">
                          <input
                            type="checkbox"
                            checked={picked.has(t.id)}
                            disabled={busy || (picked.size >= 500 && !picked.has(t.id))}
                            onChange={(e) => {
                              const next = new Map(picked);
                              if (e.target.checked) next.set(t.id, t);
                              else next.delete(t.id);
                              select(next);
                            }}
                          />
                          <TaskLabel
                            task={t}
                            blocked={blocked.has(t.id)}
                            date={date}
                            today={today}
                            minute={minute}
                          />
                        </label>
                      ))}
                      {!filtered.length && <small>No matching tasks</small>}
                      {filtered.length > limit && (
                        <button className="st-link" type="button" onClick={() => more(limit + 20)}>
                          Show more · {limit} of {filtered.length}
                        </button>
                      )}
                    </div>
                    {picked.size >= 500 && <small>Save this group before adding more tasks.</small>}
                  </section>
                )}
              </div>
              <div className="dp-stack dp-create">
                <fieldset className="dp-stack" disabled={busy}>
                  {!quick && (
                    <div className="dp-between">
                      <strong>Project</strong>
                      <select
                        aria-label="Project for new tasks"
                        value={choice}
                        onChange={(e) => choose(e.target.value)}
                      >
                        <option value="">No project</option>
                        <option value="new">+ New project</option>
                        {missingProject && (
                          <option value={choice} disabled>
                            Choose again
                          </option>
                        )}
                        {names.map((n) => (
                          <option key={n} value={projects.get(n) ? "#" + projects.get(n) : "@" + n}>
                            {n}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  {creating && (
                    <div className={quick ? "dp-first-project" : "dp-fields"}>
                      <label>
                        Project name
                        <input
                          data-focus={initial ? "" : undefined}
                          maxLength={48}
                          placeholder={initial ? "Optional project" : "What are you building?"}
                          value={name}
                          onChange={(e) => {
                            choose("new");
                            rename(e.target.value);
                          }}
                        />
                      </label>
                      {!quick && (
                        <label>
                          Target · optional
                          <input
                            type="date"
                            min="2000-01-01"
                            max="2199-12-31"
                            value={target}
                            onChange={(e) => {
                              choose("new");
                              setTarget(e.target.value);
                            }}
                          />
                        </label>
                      )}
                    </div>
                  )}
                  {duplicate && <p role="alert">Choose this project from the list to add tasks to it.</p>}
                  {missingProject && (
                    <p role="alert">This project changed. Select a project or choose No project.</p>
                  )}
                  {quick && <strong>Tasks</strong>}
                  <div className="dp-tasks">
                    {entries.map((t, i) => (
                      <div className="dp-entry" key={t.id}>
                        <input
                          ref={i === entries.length - 1 ? last : undefined}
                          aria-label={"Task " + (i + 1)}
                          maxLength={160}
                          required={!!(t.dueDate || t.estimate)}
                          placeholder={i ? "Another task" : "What’s the next step?"}
                          value={t.title}
                          onPaste={(e) => {
                            if (occupied.length < 12) listPaste(e, paste);
                          }}
                          onChange={(e) => patch(t.id, { title: e.target.value })}
                          onKeyDown={(e) => {
                            if (
                              e.key === "Enter" &&
                              !e.nativeEvent.isComposing &&
                              i === entries.length - 1 &&
                              entries.length < 12 &&
                              t.title.trim()
                            ) {
                              e.preventDefault();
                              add();
                            }
                          }}
                        />
                        <input
                          className="dp-minutes"
                          aria-label={"Estimate for task " + (i + 1) + " in minutes"}
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={10080}
                          placeholder="Min"
                          title="Estimated minutes"
                          value={t.estimate}
                          onChange={(e) => patch(t.id, { estimate: e.target.value })}
                        />
                        <button
                          type="button"
                          className="st-btn dp-today"
                          aria-pressed={t.planned}
                          title={t.planned ? "Move to later" : "Plan for " + when.toLowerCase()}
                          aria-label={"Plan task " + (i + 1) + " " + when.toLowerCase()}
                          onClick={() => patch(t.id, { planned: !t.planned })}
                        >
                          {t.planned && <Check size={13} />}
                          {t.planned ? when : "Later"}
                        </button>
                        {!quick && (
                          <button
                            type="button"
                            className="st-icon"
                            aria-label={"Due date for task " + (i + 1)}
                            title="Set a due date"
                            aria-expanded={t.showDate}
                            onClick={() => patch(t.id, { showDate: !t.showDate })}
                          >
                            <CalendarDays size={16} />
                          </button>
                        )}
                        {entries.length > 1 && (
                          <button
                            type="button"
                            className="st-icon"
                            aria-label={"Remove task " + (i + 1)}
                            onClick={() => setEntries(entries.filter((row) => row.id !== t.id))}
                          >
                            <X size={15} />
                          </button>
                        )}
                        {t.showDate && (
                          <label>
                            Due date
                            <input
                              type="date"
                              min="2000-01-01"
                              max="2199-12-31"
                              value={t.dueDate}
                              onChange={(e) => patch(t.id, { dueDate: e.target.value })}
                            />
                          </label>
                        )}
                        {!t.showDate && t.dueDate && (
                          <small className="dp-due">Due {dayLabel(t.dueDate)}</small>
                        )}
                      </div>
                    ))}
                    <div className="st-tools">
                      {entries.length < 12 && (
                        <button className="st-link" type="button" onClick={add}>
                          <Plus size={15} /> Add another task
                        </button>
                      )}
                      {occupied.length < 12 && <PasteButton open={() => paste("")} disabled={busy} />}
                    </div>
                  </div>
                  <small>
                    {quick
                      ? "Minutes are optional. Use Enter to add another task."
                      : "Minutes are optional. The calendar sets a separate due date."}
                    {tasks.some((t) => !t.planned && t.dueDate === date) &&
                      " Tasks due " + when.toLowerCase() + " still appear in the day."}
                  </small>
                </fieldset>
                {quick ? (
                  <button className="st-link" type="button" disabled={busy} onClick={() => simplify(false)}>
                    More options <ChevronRight size={14} />
                  </button>
                ) : (
                  <div className="dp-import">
                    <button
                      type="button"
                      className="st-link"
                      disabled={busy}
                      aria-haspopup="dialog"
                      onClick={() => importFile(true)}
                    >
                      <FileInput size={15} /> Import tasks
                    </button>
                    <button
                      type="button"
                      className="st-link"
                      disabled={busy}
                      aria-haspopup="dialog"
                      onClick={() => openTools(true)}
                    >
                      <Link2 size={15} /> From tools
                    </button>
                  </div>
                )}
                {!!copies.length && (
                  <ToolPicks
                    choices={tools}
                    picks={copies}
                    project={project}
                    when={when}
                    busy={busy}
                    remove={(id) => {
                      if (!busy) {
                        stage(copies.filter((p) => p.id !== id));
                        setError("");
                      }
                    }}
                  />
                )}
                {missingTask && <small>Add a task to create this project.</small>}
              </div>
              {quick && <FirstDay project={project} tasks={tasks} minutes={estimate} />}
            </div>
          </div>
          {stale ? (
            <div className="dp-updates">
              <strong role="alert">Selected tasks changed · {changedPicks.length}</strong>
              <div role="group" aria-label="Changes to your picks" tabIndex={0}>
                {changedPicks.map((before) => {
                  const latest = openById.get(before.id);
                  return (
                    <small key={before.id}>
                      {selectionLabel(before)} → {latest ? selectionLabel(latest) : "Completed or removed"}
                    </small>
                  );
                })}
              </div>
              <button
                className="st-link"
                type="button"
                onClick={() => {
                  select(new Map(selectedTasks.map((t) => [t.id, t])));
                  setError("");
                }}
              >
                Keep available picks
              </button>
            </div>
          ) : (
            error && <p role="alert">{error}</p>
          )}
          <div className="dp-between st-actions">
            <button type="button" className="st-link" onClick={exit} disabled={busy}>
              {initial ? "Maybe later" : "Cancel"}
            </button>
            {dayCount > 0 && (
              <small className="dp-original-note">
                {original ? "Original plan saved" : "First save keeps the original estimates."}
              </small>
            )}
            {!quick && canFit && (
              <button
                className="st-btn dp-fit"
                type="button"
                aria-haspopup="dialog"
                onClick={(e) => {
                  if (e.currentTarget.form?.reportValidity()) {
                    setError("");
                    arrange(true);
                  }
                }}
              >
                <CalendarClock size={15} aria-hidden /> Find time
              </button>
            )}
            <button className="st-btn primary" type="submit" disabled={!canSave}>
              {busy ? "Saving…" : "Save plan"}
              <ChevronRight size={16} />
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
