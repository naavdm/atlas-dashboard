import { CheckInButton } from "./ProjectCheckIn";
import type { Project } from "@shared/projects";
import { useId, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Bot,
  CalendarClock,
  CalendarDays,
  CircleAlert,
  CirclePause,
  Clock3,
  Layers3,
  ListChecks,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import type { PortfolioRow } from "@shared/portfolio";
import type { Todos } from "@shared/todos";
import { counted } from "@shared/wording";
import { projectStages } from "@shared/tracking";
import { dayLabel, shift } from "../lib/dates";
import {
  incomingReports,
  lead,
  reviewOrder,
  reviewPortfolio,
  signals,
  type Focus,
  type ProjectReview,
  type ReviewAction,
  type Signal,
} from "../lib/portfolio-review";
import { active, useSources } from "./connections";
import { usePlannerData, useStudio, useTasks } from "./state";
import { Panel, ErrorLine } from "./ui";
import { ProjectWeekDialog } from "./ProjectWeek";
import { useProjectPages } from "./ProjectPages";
import "./portfolio-review.css";

const icons = {
  all: Layers3,
  overdue: CircleAlert,
  blocked: CirclePause,
  soon: CalendarClock,
  reports: Bot,
  quiet: Clock3,
  loss: TrendingDown,
  gain: TrendingUp,
  next: ListChecks,
};
const labels = { all: "All", ...signals, next: "Next step" };
const hints: Record<Focus, string> = {
  all: "Overdue work first, then blockers and reports",
  overdue: "Open tasks, milestones and targets past their dates",
  blocked: "Project blockers, waiting tasks and unfinished prerequisites",
  soon: "Tasks, milestones and targets due today or in the next six days",
  reports: "Incoming files and reports awaiting your decision",
  quiet: "Seven or more days since the last recorded activity",
  loss: "Largest drop in comparable progress over seven days",
  gain: "Largest increase in comparable progress over seven days",
};
const tint = {
  overdue: "st-late",
  blocked: "st-warn",
  reports: "st-accent",
  soon: "st-accent",
  quiet: "",
  loss: "st-warn",
  gain: "st-good",
  next: "st-accent",
  all: "st-accent",
};

function Change({ entry }: { entry: ProjectReview }) {
  const { delta } = entry.change;
  return delta === null ? (
    <span title={entry.change.delta === null ? entry.change.why : undefined}>—</span>
  ) : (
    <span className={delta > 0 ? "st-good" : delta < 0 ? "st-warn" : ""}>
      {delta > 0 ? "+" : ""}
      {delta} {Math.abs(delta) === 1 ? "pt" : "pts"}
    </span>
  );
}

function Progress({ entry, today }: { entry: ProjectReview; today: string }) {
  const id = useId();
  const {
    change,
    row: { tracked },
  } = entry;
  const from = shift(today, -7);
  const x = (i: number) => 8 + i * 68;
  const y = (n: number) => 82 - 0.74 * n;
  const path =
    change.delta === null
      ? ""
      : change.points.map((n, i) => (i ? "H" + x(i) + " V" + y(n) : "M8 " + y(n))).join(" ");
  return (
    <section className="prv-history" aria-label="Progress over seven days">
      <div className="prv-reading">
        <small>Progress</small>
        <strong>{tracked.value === null ? "—" : tracked.value + "%"}</strong>
        <span>
          {change.delta === null ? (
            change.why
          ) : (
            <>
              <Change entry={entry} /> · 7 days
            </>
          )}
        </span>
        <small>{tracked.basis}</small>
      </div>
      {change.delta === null ? (
        <p>
          Atlas compares progress once it has a reading from {dayLabel(from, true)} or earlier, with the same
          scope and tracking method throughout.
        </p>
      ) : (
        <div className="prv-plot">
          <svg
            viewBox="0 0 492 90"
            preserveAspectRatio="none"
            role="img"
            aria-label={
              "Daily closing progress from " +
              dayLabel(from, true) +
              " through today, " +
              change.points.map((n) => n + "%").join(", ")
            }
          >
            <defs>
              <linearGradient id={id} x2="0" y2="1">
                <stop stopColor="currentColor" stopOpacity=".24" />
                <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
              </linearGradient>
            </defs>
            {[8, 45, 82].map((v) => (
              <path
                key={v}
                d={"M8 " + v + "H484"}
                stroke="currentColor"
                opacity=".14"
                strokeDasharray="4 4"
              />
            ))}
            <path d={path + " V90 H8 Z"} fill={"url(#" + id + ")"} />
            <path
              d={path}
              fill="none"
              stroke="currentColor"
              strokeLinejoin="round"
              strokeWidth="2.5"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          {change.points.map((pct, i) => (
            <i
              aria-hidden
              key={i}
              style={{ left: x(i) / 4.92 + "%", top: y(pct) / 0.9 + "%" }}
              title={(i === 7 ? "Today" : dayLabel(shift(from, i))) + " · " + pct + "%"}
            />
          ))}
          <small>
            <span>
              {dayLabel(from)} · {change.points[0]}%
            </span>
            <span>Today · {tracked.value}%</span>
          </small>
        </div>
      )}
    </section>
  );
}

type Act = (action: ReviewAction, item: ProjectReview) => void;
function Detail({
  entry,
  focus,
  act,
  checkIn,
  week,
  today,
}: {
  entry: ProjectReview;
  focus: Focus;
  act: Act;
  checkIn?: () => void;
  week?: () => void;
  today: string;
}) {
  const {
    row: { p, open },
    reasons,
    lastDay,
  } = entry;
  const first = lead(entry, focus);
  const rest = reasons.filter((r) => r !== first);
  const [limit, show] = useState(2);
  const { save, busy, error, query } = useTasks();
  const task = first.action.kind === "task" ? first.action.task : undefined;
  const ready = task && entry.ready.has(task.id);
  const inDay = task?.meta?.planned === today;
  const planning = ready || inDay;

  return (
    <Panel className="prv-detail">
      <div className="st-between">
        <div className="prv-name">
          <h2>{p.name}</h2>
          <small>
            {projectStages[p.tracking?.status ?? "active"]} · {open} open
            {p.target && " · Target " + dayLabel(p.target, true)}
          </small>
        </div>
        <div className="st-tools">
          {checkIn && <CheckInButton open={checkIn} />}
          <button className="st-btn" onClick={() => act({ kind: "open", name: p.name }, entry)}>
            Open project <ArrowUpRight size={15} />
          </button>
        </div>
      </div>
      <Progress entry={entry} today={today} />
      <ErrorLine error={error} />
      <div className="prv-actions">
        {[first, ...rest.slice(0, limit)].map((reason, i) => {
          const Icon = icons[reason.signal];
          return (
            <div key={i} className="prv-action">
              <Icon size={18} className={tint[reason.signal]} aria-hidden />
              <div>
                <strong>{reason.title}</strong>
                <small>
                  <span className={tint[reason.signal]}>
                    {i === 0 ? "Recommended" : labels[reason.signal]}
                  </span>
                  {" · "}
                  {reason.detail}
                </small>
              </div>
              <span className="prv-links">
                <button
                  className={i === 0 && !planning ? "st-btn primary" : "st-link"}
                  onClick={() => act(reason.action, entry)}
                >
                  {reason.label}
                </button>
                {i === 0 &&
                  task &&
                  planning &&
                  (inDay ? (
                    <span className="st-good" role="status">
                      In My Day
                    </span>
                  ) : (
                    <button
                      disabled={busy || query.isError}
                      className="st-btn primary"
                      onClick={() =>
                        void save(
                          { action: "batch", ids: [task.id], patch: { planned: today } },
                          query.data?.revision,
                        )
                      }
                    >
                      Add to My Day
                    </button>
                  ))}
              </span>
            </div>
          );
        })}
        {rest.length > limit && (
          <button className="st-link" onClick={() => show((n) => n + 6)}>
            Show more · {rest.length - limit} remaining
          </button>
        )}
      </div>
      <div className="st-between">
        <small>{lastDay ? "Last activity · " + dayLabel(lastDay, true) : "No activity recorded"}</small>
        {week && (
          <button className="st-link" onClick={week}>
            <CalendarDays size={16} /> Weekly review
          </button>
        )}
      </div>
    </Panel>
  );
}

export function PortfolioReview({
  rows,
  filtered,
  data,
  stale,
  checkIn,
  review,
  focus,
  choose,
  selected,
  pick,
  scope,
  act,
}: {
  rows: PortfolioRow[];
  filtered: PortfolioRow[];
  data: Todos;
  stale: boolean;
  checkIn: (project: Project) => void;
  review: boolean;
  focus: Focus;
  choose: (focus: Focus) => void;
  selected: string;
  pick: (name: string) => void;
  scope: string;
  act: Act;
}) {
  const { today } = useStudio();
  const sources = useSources();
  const planner = usePlannerData();
  const [week, showWeek] = useState<ProjectReview>();
  const entries = useMemo(
    () =>
      reviewPortfolio(
        rows,
        data,
        today,
        planner.isError ? undefined : planner.data,
        incomingReports(active(sources.data), data.reports),
      ),
    [rows, data, today, planner.isError, planner.data, sources.data],
  );
  const matches = filtered.flatMap((row) => entries.get(row.p.name) ?? []);
  const groups = (Object.keys(signals) as Signal[]).map((key) => ({
    key,
    items: matches.filter((entry) => entry.reasons.some((r) => r.signal === key)),
  }));
  const list = focus === "all" ? matches : groups.find((g) => g.key === focus)!.items;
  const ordered = review ? [...list].sort((a, b) => reviewOrder(a, b, focus)) : [];
  const page = useProjectPages(
    ordered,
    scope + focus,
    false,
    ordered.findIndex((entry) => entry.row.p.name === selected),
  );
  const current = page.items.find((r) => r.row.p.name === selected) ?? page.items[0];
  const options = [{ key: "all" as const, items: matches }, ...groups];
  return (
    <>
      <div role="group" aria-label="Review projects by signal" className="prv-filters">
        {options.map(({ key, items }) => {
          const Icon = icons[key];
          const unavailable = key === "quiet" && (!planner.data || planner.isError);
          return (
            <button
              key={key}
              aria-pressed={review && focus === key}
              title={hints[key]}
              onClick={() => choose(focus === key ? "all" : key)}
              disabled={unavailable}
            >
              <Icon aria-hidden size={17} className={items.length ? tint[key] : ""} />
              <span>{labels[key]}</span>
              <strong>{unavailable ? "—" : items.length}</strong>
            </button>
          );
        })}
      </div>
      {(planner.isError || sources.isError) && (
        <small className="st-warn" role="status">
          {planner.isError && "Quiet checks unavailable while planner data is offline. "}
          {sources.isError && "Incoming files could not be refreshed."}
        </small>
      )}
      {review && (
        <>
          {page.controls}
          {current ? (
            <div className="prv-layout">
              <Panel
                className="prv-queue"
                title={focus === "all" ? "Project review" : labels[focus]}
                tools={<small role="status">{counted(list.length, "project")}</small>}
              >
                <small>{hints[focus]}</small>
                <div className="prv-list" key={scope + focus + page.items[0].row.p.name}>
                  {page.items.map((entry) => {
                    const { p, tracked } = entry.row;
                    const reason = lead(entry, focus);
                    const Icon = icons[reason.signal];
                    return (
                      <button key={p.name} aria-pressed={current === entry} onClick={() => pick(p.name)}>
                        <Icon size={18} className={tint[reason.signal]} aria-hidden />
                        <span>
                          <strong>{p.name}</strong>
                          <small>
                            {labels[reason.signal]} · {reason.title}
                          </small>
                        </span>
                        <span className="prv-value">
                          {tracked.value === null ? "—" : tracked.value + "%"}
                          <small>
                            <Change entry={entry} />
                          </small>
                        </span>
                      </button>
                    );
                  })}
                </div>
                <small>7-day change in percentage points · — unavailable</small>
              </Panel>
              <Detail
                key={JSON.stringify([current.row.p.name, focus])}
                today={today}
                entry={current}
                focus={focus}
                act={act}
                checkIn={data.projects?.includes(current.row.p) ? () => checkIn(current.row.p) : undefined}
                week={planner.data ? () => showWeek(current) : undefined}
              />
            </div>
          ) : (
            matches.length > 0 && (
              <Panel>
                <div className="st-between">
                  <span role="status">No projects in this group.</span>
                  <button className="st-link" onClick={() => choose("all")}>
                    Review all matches
                  </button>
                </div>
              </Panel>
            )
          )}
          {page.more}
        </>
      )}
      {week && planner.data && (
        <ProjectWeekDialog
          project={week.row.p.name}
          todos={data}
          records={planner.data.time}
          stale={stale || planner.isError}
          close={() => showWeek(undefined)}
          edit={(task) => act({ kind: "task", task }, week)}
        />
      )}
    </>
  );
}
