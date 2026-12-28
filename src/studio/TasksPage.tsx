import { TaskTimerButton } from "./Stopwatch";
import { TopThreeButton } from "./TopThree";
import { visibleBlock, dailyPicks, prioritiesFirst, inMyDay, workDate, todaySlot } from "../lib/task-list";
import { DayReviewButton } from "./DayReview";
import { TaskTransfer } from "./TaskTransfer";
import { useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  Timer,
  CalendarClock,
  Check,
  ChevronRight,
  FileInput,
  Link2,
  Columns3,
  Clock3,
  Flag,
  ListChecks,
  ListTodo,
  Plus,
  Search,
  SlidersHorizontal,
  Unlink2,
} from "lucide-react";
import { repeatLabel } from "@shared/recurrence";
import { legacyLink } from "@shared/task-link";
import { providers } from "@shared/connections";
import type { TaskMeta, Todo } from "@shared/todos";
import { TaskEdit, stages, priorities } from "./TaskEdit";
import { ConnectedList, TaskImport } from "./Imports";
import { go, useStudio, useTasks, dayLabel, shift } from "./state";
import { Empty, ErrorLine, Load, Panel, ProjectField, Title, palette } from "./ui";
import type { RouteProps } from "./Navigation";
import { useTaskFeedback } from "./useTaskFeedback";
import "./tasks.css";

const views = {
  open: "Open",
  day: "My Day",
  inbox: "Inbox",
  today: "Today",
  tomorrow: "Tomorrow",
  upcoming: "Upcoming",
  scheduled: "Scheduled",
  ready: "Ready to start",
  waiting: "Blocked",
  late: "Overdue",
  repeat: "Recurring",
  board: "Board",
  projects: "By project",
  timeline: "Timeline",
  done: "Done",
  connected: "Connected",
};
const quickViews: View[] = ["open", "day", "today", "late", "done", "board"];
const tones = Object.values(palette);
function tagColor(label: string) {
  return tones[
    Array.from(label.toLowerCase()).reduce((hash, c) => (hash * 31 + c.charCodeAt(0)) % tones.length, 0)
  ];
}
function taskGroups(rows: Todo[], timeline: boolean, after: string) {
  const byKey = new Map<string, Todo[]>();
  for (const t of rows) {
    const key = timeline ? workDate(t, after) : t.project;
    const group = byKey.get(key) ?? [];
    group.push(t);
    byKey.set(key, group);
  }
  return [...byKey.entries()].sort(([a], [b]) => (a && b ? a.localeCompare(b) : a ? -1 : 1));
}
type View = keyof typeof views;
const priority = (t: Todo) => Object.keys(priorities).indexOf(t.meta?.priority ?? "normal");
const due = (t: Todo) => (t.dueDate ?? "z") + (t.meta?.time ?? "z");
const byDate = (a: Todo, b: Todo) => due(a).localeCompare(due(b)) || priority(a) - priority(b);
export function TaskLine({
  task: t,
  edit,
  toggle,
  disabled,
  select,
  blocked,
  rank = 0,
  milestone,
  showTimer = false,
}: {
  rank?: number;
  milestone?: string;
  showTimer?: boolean;
  task: Todo;
  edit: () => void;
  toggle: () => void;
  disabled: boolean;
  select?: { active: boolean; toggle: () => void };
  blocked?: boolean;
}) {
  const { today } = useStudio();
  const block = visibleBlock(t, today);
  const m = t.meta,
    level = m?.priority ?? "normal";
  const first =
    t.dueDate === today
      ? "Today"
      : t.dueDate === shift(today, 1)
        ? "Tomorrow"
        : t.dueDate && dayLabel(t.dueDate);
  const overdue = !t.completedAt && t.dueDate && t.dueDate < today;
  return (
    <div className="st-row st-task" data-done={!!t.completedAt}>
      {select ? (
        <input
          aria-label={"Select " + t.title}
          type="checkbox"
          checked={select.active}
          onChange={select.toggle}
        />
      ) : (
        <button
          className="st-box"
          role="checkbox"
          disabled={disabled}
          aria-checked={!!t.completedAt}
          aria-label={t.title}
          onClick={toggle}
        >
          <span>{t.completedAt && <Check size={14} />}</span>
        </button>
      )}
      <button className="st-task-content" disabled={disabled} onClick={edit} aria-label={"Edit " + t.title}>
        <span className="grow">
          <strong>{rank > 0 && <span className="top-rank">{rank}</span>}{t.title}</strong>
          <span className="st-task-meta">
            {t.project && <span>{t.project}</span>}
            {milestone && <span>{milestone}</span>}
            {level !== "normal" && (
              <span data-priority={level}>
                <Flag size={12} />
                {priorities[level]}
              </span>
            )}
            {blocked && (
              <span className="st-late">
                <Unlink2 size={12} />
                Blocked
              </span>
            )}
            {m && m.stage !== "queue" && !t.completedAt && <span>{stages[m.stage]}</span>}
            {block && (
              <span className="st-accent">
                <CalendarClock size={12} />
                {block.day === today ? "Today" : dayLabel(block.day)} · {block.from}–{block.until}
                {!!t.booking?.more.length && " · " + (1 + t.booking.more.length) + " sessions"}
              </span>
            )}
            {m?.planned && m.planned !== block?.day && (
              <span className="st-accent">
                <CalendarDays size={12} />
                Plan · {m.planned === today ? "Today" : dayLabel(m.planned)}
              </span>
            )}
            {t.repeat && <span>{repeatLabel(t.repeat)}</span>}
            {!!m?.minutes && (
              <span>
                <Clock3 size={12} />
                {m.minutes}m
              </span>
            )}
            {!!m?.checklist.length && (
              <span>
                <ListChecks size={13} />
                {m.checklist.filter((c) => c.done).length}/{m.checklist.length}
              </span>
            )}
            {m?.tags.slice(0, 2).map((tag) => (
              <span key={tag} style={{ color: tagColor(tag) }}>
                #{tag}
              </span>
            ))}
            {m && m.tags.length > 2 && <span title={m.tags.slice(2).join(", ")}>+{m.tags.length - 2}</span>}
            {t.external && (
              <span>
                {providers[t.external.kind]}
                {!t.completedAt && (legacyLink(t) ? " · Review link" : t.follow ? " · Linked" : "")}
              </span>
            )}
          </span>
        </span>
        {first && (
          <small className={overdue ? "st-late" : first === "Today" ? "st-accent task-due" : ""}>
            {overdue ? "Overdue · " : m?.block || m?.planned ? "Due · " : ""}
            {first} {m?.time}
          </small>
        )}
        <ChevronRight className="st-chevron" size={16} />
      </button>
      {showTimer && !select && !t.completedAt && rank > 0 && (
        <TaskTimerButton task={t} className="st-icon ts-timer" disabled={disabled} />
      )}
      {showTimer && !select && !t.completedAt && !rank && (
        <button
          className="st-icon ts-timer"
          type="button"
          aria-label={"Track time for " + t.title}
          title="Open task timer"
          onClick={() => go("time", "task:" + t.id)}
        >
          <Timer size={15} />
        </button>
      )}
    </div>
  );
}

export function TasksPage({ detail }: RouteProps) {
  const { today, timeZone, prefs } = useStudio();
  const { query, data, save, error, busy, setError } = useTasks();
  const { feedback, confirming, confirmTask } = useTaskFeedback();
  const [importing, showImport] = useState(false);
  const [files, transfer] = useState(false);
  const [view, setView] = useState<View>(prefs.taskView);
  const [tag, setTag] = useState("");
  const tags = useMemo(
    () => Array.from(new Set(data.items.flatMap((t) => t.meta?.tags ?? []))).sort(),
    [data.items],
  );
  const [term, search] = useState("");
  const [projectFilter, chooseGroup] = useState<{name:string;id?:string}>({name:""});
  const filter = (name:string) => chooseGroup({name, id: data.projects?.find((p) => p.name === name)?.id});
  const group = projectFilter.id
    ? data.projects?.find((p) => p.id === projectFilter.id)?.name ?? ""
    : projectFilter.name;
  const [order, sort] = useState("date");
  const [level, setLevel] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const filterCount = [level, tag, group, order !== "date"].filter(Boolean).length;
  const changeView = (v: View) => {
    if (v === "inbox") filter("");
    if (detail.startsWith("connected")) go("tasks");
    setView(v);
  };
  const [draft, setDraft] = useState<{ task?: Todo; stage?: TaskMeta["stage"] } | null>(null);
  const [selection, select] = useState<string[] | null>(null);
  const [destination, setDestination] = useState("");
  const [planDate, setPlanDate] = useState(today);
  const [drag, dragging] = useState("");
  const [batch, show] = useState(1);
  const visible = batch * (view === "board" ? 30 : 75);
  const [bulk, setBulk] = useState("stage:doing");
  const [handled, setHandled] = useState("");
  const ids = useMemo(() => new Set(data.items.filter((t) => !t.completedAt).map((t) => t.id)), [data.items]);
  const open = data.items.filter((t) => !t.completedAt);
  const todayCount = open.filter((t) => t.dueDate === today);
  const late = open.filter((t) => t.dueDate && t.dueDate < today).length;
  useEffect(() => {
    if (!query.data || !projectFilter.name) return;
    if (!group || (!data.projects?.some((p) => p.name === group) && !data.items.some((t) => t.project === group))) {
      chooseGroup({name:""});
      setError("The selected project is no longer available. Its task filter was cleared.");
    }
  }, [query.data, group, projectFilter.name]);
  useEffect(() => {
    if (!detail) {
      setHandled("");
      return;
    }
    if (detail === "inbox" || detail.startsWith("project:")) {
      if (!query.data) return;
      if (detail !== handled) {
        setView(detail === "inbox" ? "inbox" : "open");
        filter(detail === "inbox" ? "" : detail.slice(8));
        setHandled(detail);
      }
      return;
    }
    if (detail === "connected" || detail.startsWith("connected:")) {
      setView("connected");
      return;
    }
    if (!query.data || detail === handled) return;
    const target = data.items.find((t) => t.id === detail);
    if (target) setDraft({ task: target });
    else if (detail === "new") setDraft({});
    else if(detail==="files")transfer(true);
    else setError("Task unavailable. It may have been removed.");
    setHandled(detail);
  }, [detail, query.data, handled]);
  const picks = useMemo(() => dailyPicks(data, today), [data, today]);
  const rows = useMemo(() => {
    const tomorrow = shift(today, 1);
    const dateFor = (t: Todo) =>
      view === "tomorrow"
        ? inMyDay(t, tomorrow)
        : view === "upcoming"
          ? !!workDate(t, today)
          : view === "today"
            ? t.dueDate === today
            : !!t.dueDate && t.dueDate < today;
    const blocked = (t: Todo) => t.meta?.stage === "waiting" || !!t.meta?.depends.some((id) => ids.has(id));
    const matches = data.items.filter(
      (t) =>
        (view === "done" ? !!t.completedAt : !t.completedAt) &&
        (!group || group === t.project) &&
        (!level || level === (t.meta?.priority ?? "normal")) &&
        (view !== "inbox" || !t.project) &&
        (!tag || t.meta?.tags.includes(tag)) &&
        (view !== "repeat" || t.repeat) &&
        (view !== "waiting" || blocked(t)) &&
        (view !== "ready" ||
          (!blocked(t) &&
            (t.meta?.stage ?? "queue") === "queue" &&
            (!workDate(t) || workDate(t) <= today))) &&
        (view !== "scheduled" || t.meta?.block) &&
        (view !== "day" || inMyDay(t, today)) &&
        (!["today", "tomorrow", "upcoming", "late"].includes(view) || dateFor(t)) &&
        [
          t.title,
          t.project,
          t.meta?.checklist.map((step) => step.title).join(" "),
          t.meta?.description,
          t.meta?.tags.join(" "),
          t.external?.kind,
        ]
          .join(" ")
          .toLowerCase()
          .includes(term.trim().toLowerCase()),
    );
    if ((view === "day" || view === "tomorrow") && order === "date") {
      const day = view === "day" ? today : tomorrow;
      matches.sort((a, b) => todaySlot(a, day).localeCompare(todaySlot(b, day)) || byDate(a, b));
      return view === "day" ? prioritiesFirst(matches, picks) : matches;
    }
    if (view === "upcoming" && order === "date") {
      return matches.sort((a, b) => workDate(a, today).localeCompare(workDate(b, today)) || byDate(a, b));
    }
    if (view === "scheduled" && order === "date")
      return matches.sort((a, b) =>
        (a.meta!.block!.day + a.meta!.block!.from).localeCompare(b.meta!.block!.day + b.meta!.block!.from),
      );
    return matches.sort((a, b) =>
      order === "title"
        ? a.title.localeCompare(b.title)
        : order === "priority"
          ? priority(a) - priority(b) || byDate(a, b)
          : view === "done"
            ? b.completedAt!.localeCompare(a.completedAt!)
            : byDate(a, b),
    );
  }, [data, term, order, level, tag, group, view, today, ids, picks]);
  useEffect(() => {
    select(null);
    show(1);
  }, [term, level, tag, group, view]);
  const timeline = view === "timeline" || view === "upcoming";
  const grouped =
    timeline || view === "projects" ? taskGroups(rows, timeline, view === "upcoming" ? today : "") : null;
  // Limit the whole grouped view, even when every task has a different date.
  let remaining = visible;
  const more = (count: number) =>
    count > visible && (
      <button className="st-link" onClick={() => show((n) => n + 1)}>
        Show more · {visible} of {count}
      </button>
    );
  async function move(
    ids: string[],
    patch:
      | { planned: string | null }
      | { stage: TaskMeta["stage"] }
      | { priority: TaskMeta["priority"] }
      | { project: string },
  ) {
    if (ids.length && (await save({ action: "batch", ids, patch }))) select(null);
  }
  const line = (t: Todo) => (
    <TaskLine
      key={t.id}
      task={t}
      rank={view === "day" ? picks.indexOf(t.id) + 1 : 0}
      showTimer={view !== "board"}
      disabled={busy}
      blocked={t.meta?.depends.some((id) => ids.has(id))}
      toggle={async () => {
        const done = !t.completedAt;
        if (await save({ action: "complete", id: t.id, done, timeZone })) confirmTask(done);
      }}
      select={
        selection
          ? {
              active: selection.includes(t.id),
              toggle: () =>
                select(
                  selection.includes(t.id) ? selection.filter((id) => id !== t.id) : [...selection, t.id],
                ),
            }
          : undefined
      }
      edit={() => setDraft({ task: t })}
    />
  );
  return (
    <>
      {files && (
        <TaskTransfer close={() => {transfer(false);if(detail==="files")go("tasks");}} selection={view === "connected" ? undefined : rows} />
      )}
      {importing && <TaskImport close={() => showImport(false)} />}
      <Title
        icon={ListTodo}
        title="Tasks"
        tools={
          <>
            <button
              className="st-icon"
              title="Task files"
              aria-label="Task files"
              disabled={!query.data}
              onClick={() => transfer(true)}
            >
              <FileInput size={17} />
            </button>
            <button
              className="st-icon"
              aria-label="Connected tasks"
              title="Import connected tasks"
              onClick={() => showImport(true)}
            >
              <Link2 size={17} />
            </button>
            <button className="st-icon" title="Calendar" aria-label="Calendar" onClick={() => go("calendar")}>
              <CalendarDays size={17} />
            </button>
            <button className="st-btn primary" disabled={!query.data} onClick={() => setDraft({})}>
              <Plus size={16} />
              New task
            </button>
          </>
        }
      >
        {!confirming && (
          <>
            {todayCount.length ? todayCount.length + " due today" : "Nothing due today"}
            {late > 0 && <span className="st-late"> · {late} overdue</span>}
          </>
        )}
        {feedback}
      </Title>
      <Panel className="task-list-panel">
        <div className="st-between st-task-tabs">
          <div className="st-quick-views" role="group" aria-label="Task views">
            {quickViews.map((key) => (
              <button
                key={key}
                type="button"
                aria-label={views[key]}
                aria-pressed={view === key}
                onClick={() => changeView(key)}
              >
                {key === "board" && <Columns3 size={15} />}
                {views[key]}
                {key === "open" && <span>{open.length}</span>}
                {key === "late" && late > 0 && <span className="st-late">{late}</span>}
              </button>
            ))}
            <select
              aria-label="More task views"
              data-current={!quickViews.includes(view)}
              value={quickViews.includes(view) ? "" : view}
              onChange={(e) => changeView(e.target.value as View)}
            >
              <option disabled value="">
                More views
              </option>
              {Object.entries(views)
                .filter(([k]) => !quickViews.includes(k as View))
                .map(([k, name]) => (
                  <option key={k} value={k}>
                    {name}
                  </option>
                ))}
            </select>
          </div>
          <select
            className="st-task-mobile-view"
            aria-label="Task view"
            value={view}
            onChange={(e) => changeView(e.target.value as View)}
          >
            {Object.entries(views).map(([v, name]) => (
              <option key={v} value={v}>
                {name}
              </option>
            ))}
          </select>
          {view === "day" && !selection && (
            <div className="st-tools">
              <TopThreeButton disabled={busy} />
              <DayReviewButton disabled={busy} />
            </div>
          )}
          {view !== "connected" && (
            <button className="st-link" onClick={() => select(selection ? null : [])}>
              {selection ? "Cancel selection" : "Select tasks"}
            </button>
          )}
        </div>
        {view === "connected" ? (
          <ConnectedList focus={detail.startsWith("connected:") ? detail.slice(10) : ""} />
        ) : (
          <>
            <div className="st-task-tools" data-tags={!!tags.length} data-filters={showFilters}>
              <div className="st-search">
                <Search size={16} />
                <input
                  aria-label="Search tasks"
                  type="search"
                  placeholder="Search tasks"
                  value={term}
                  onChange={(e) => search(e.target.value)}
                />
              </div>
              <button
                className="st-btn st-filter-toggle"
                aria-expanded={showFilters}
                onClick={() => setShowFilters((v) => !v)}
              >
                <SlidersHorizontal size={15} />
                Filters{filterCount ? " · " + filterCount : ""}
              </button>
              {view !== "inbox" && (
                <ProjectField
                  data={data}
                  value={group}
                  change={filter}
                  all="All projects"
                  label="Filter project"
                />
              )}
              <label>
                Priority
                <select value={level} onChange={(e) => setLevel(e.target.value)}>
                  <option value="">All priorities</option>
                  {Object.entries(priorities).map(([v, n]) => (
                    <option key={v} value={v}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              {!!tags.length && (
                <label>
                  Label
                  <select value={tag} onChange={(e) => setTag(e.target.value)}>
                    <option value="">All labels</option>
                    {tags.map((t) => (
                      <option key={t} value={t}>
                        #{t}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Sort by
                <select value={order} onChange={(e) => sort(e.target.value)}>
                  <option value="date">
                    {view === "done"
                      ? "Completed"
                      : view === "scheduled" || view === "day" || view === "tomorrow"
                        ? "Start time"
                        : view === "upcoming"
                          ? "Next date"
                          : "Due date"}
                  </option>
                  <option value="priority">Priority</option>
                  <option value="title">Title</option>
                </select>
              </label>
            </div>
            {filterCount > 0 && (
              <div className="st-between">
                <small>
                  {[
                    group,
                    level ? priorities[level as TaskMeta["priority"]] : "",
                    tag && "#" + tag,
                    order === "date" ? "" : "By " + order,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
                <button
                  className="st-link"
                  onClick={() => {
                    filter("");
                    setLevel("");
                    setTag("");
                    sort("date");
                  }}
                >
                  Clear filters
                </button>
              </div>
            )}
            {selection && (
              <div className="st-tools st-bulk">
                <button className="st-link" onClick={() => select(rows.slice(0, 500).map((t) => t.id))}>
                  Select {rows.length > 500 ? "first 500" : "all"}
                </button>
                <label>
                  Change
                  <select value={bulk} onChange={(e) => setBulk(e.target.value)}>
                    {Object.entries(stages).map(([v, n]) => (
                      <option key={v} value={"stage:" + v}>
                        Move to {n}
                      </option>
                    ))}
                    {Object.entries(priorities).map(([v, n]) => (
                      <option key={v} value={"priority:" + v}>
                        Priority · {n}
                      </option>
                    ))}
                    <option value="project">Assign project</option>
                    <option value="plan:today">Add to My Day</option>
                    <option value="plan:tomorrow">Plan for tomorrow</option>
                    <option value="plan:choose">Plan a date…</option>
                    <option value="plan:clear">Clear planned date</option>
                  </select>
                </label>
                {bulk === "plan:choose" && (
                  <label>
                    Planned date
                    <input
                      type="date"
                      min="2000-01-01"
                      max="2199-12-31"
                      required
                      value={planDate}
                      onChange={(e) => setPlanDate(e.target.value)}
                    />
                  </label>
                )}
                {bulk === "project" && (
                  <ProjectField data={data} value={destination} change={setDestination} free />
                )}
                <button
                  className="st-btn"
                  disabled={
                    !selection.length ||
                    busy ||
                    selection.length > 500 ||
                    (bulk === "plan:choose" &&
                      (!planDate || planDate < "2000-01-01" || planDate > "2199-12-31"))
                  }
                  onClick={() => {
                    const [k, v] = bulk.split(":");
                    void move(
                      selection,
                      k === "plan"
                        ? {
                            planned:
                              v === "today"
                                ? today
                                : v === "tomorrow"
                                  ? shift(today, 1)
                                  : v === "choose"
                                    ? planDate
                                    : null,
                          }
                        : k === "stage"
                          ? { stage: v as TaskMeta["stage"] }
                          : k === "priority"
                            ? { priority: v as TaskMeta["priority"] }
                            : { project: destination },
                    );
                  }}
                >
                  Apply to {selection.length}
                </button>
              </div>
            )}
            <Load query={query} />
            <ErrorLine error={error} />
            {view === "board" ? (
              <div className="st-kanban">
                {(Object.keys(stages) as TaskMeta["stage"][]).map((stage) => {
                  const matches = rows.filter((t) => (t.meta?.stage ?? "queue") === stage);
                  return (
                    <section
                      key={stage}
                      onDragOver={(e) => {
                        if (drag) e.preventDefault();
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (drag) void move([drag], { stage });
                        dragging("");
                      }}
                    >
                      <div className="st-between">
                        <h3>
                          {stages[stage]} · {matches.length}
                        </h3>
                        <button
                          className="st-icon"
                          aria-label={"Add to " + stages[stage]}
                          onClick={() => setDraft({ stage })}
                        >
                          <Plus size={16} />
                        </button>
                      </div>
                      {matches.slice(0, visible).map((t) => (
                        <div
                          className="st-kanban-card"
                          key={t.id}
                          draggable={!busy}
                          onDragStart={(e) => {
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData("text/plain", t.id);
                            dragging(t.id);
                          }}
                          onDragEnd={() => dragging("")}
                        >
                          {line(t)}
                        </div>
                      ))}
                      {more(matches.length)}
                    </section>
                  );
                })}
              </div>
            ) : rows.length ? (
              grouped ? (
                <div className="st-task-groups" data-timeline={timeline}>
                  {grouped.map(([key, items]) => {
                    if (remaining <= 0) return null;
                    const page = items.slice(0, remaining);
                    remaining -= page.length;
                    return (
                      <section key={key}>
                        <div className="st-between">
                          <h3>{timeline ? (key ? dayLabel(key, true) : "Unscheduled") : key || "Inbox"}</h3>
                          <small>
                            {items.length} open · {items.reduce((n, t) => n + (t.meta?.minutes ?? 0), 0)} min
                            estimated
                          </small>
                        </div>
                        {page.map(line)}
                      </section>
                    );
                  })}
                  {more(rows.length)}
                </div>
              ) : (
                <div>
                  {rows.slice(0, visible).map(line)}
                  {more(rows.length)}
                </div>
              )
            ) : (
              query.data && (
                <Empty
                  icon={ListTodo}
                  title={
                    term || group || level || tag
                      ? "No matching tasks"
                      : view === "day"
                        ? "No tasks planned or due today"
                        : "No tasks in this view"
                  }
                  action={
                    <button className="st-link" onClick={() => setDraft({})}>
                      <Plus size={16} />
                      Add a task
                    </button>
                  }
                />
              )
            )}
          </>
        )}
      </Panel>
      {draft && (
        <TaskEdit
          task={draft.task}
          planned={view === "day" ? today : undefined}
          date={
            view === "today"
              ? today
              : view === "upcoming" || view === "tomorrow"
                ? shift(today, 1)
                : undefined
          }
          project={view === "inbox" ? "" : group}
          stage={draft.stage}
          close={() => {
            setDraft(null);
            if (detail) go("tasks");
          }}
        />
      )}
    </>
  );
}
