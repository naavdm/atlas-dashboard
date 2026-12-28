import { useState } from "react";
import {
  ArrowUpRight,
  CalendarDays,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Cpu,
  History,
  Lightbulb,
  Repeat,
  RotateCcw,
  X,
} from "lucide-react";
import { BriefingButton } from "./Briefing";
import { WeeklyReview } from "./WeeklyReview";
import { Review } from "./Review";
import { InsightEvidence } from "./InsightEvidence";
import { Modal, Title, Load, Empty, Panel, Segments, Stat } from "./ui";
import { Trend } from "./Charts";
import { type Insight, useInsights } from "./insights";
import { workTopics, type Period } from "../lib/insight-data";
import { compact } from "./analytics";
import { fmt, dayLabel, go, shift, useStudio } from "./state";
import { counted } from "@shared/wording";

const choices = { minutes: "Minutes", tasks: "Tasks", checks: "Check-ins", tokens: "Tokens" };
type Key = keyof typeof choices;
const options = Object.keys(workTopics) as (keyof typeof workTopics)[];
function Today({ row, topics }: { row: Period; topics: (keyof typeof workTopics)[] }) {
  const tasks = topics.includes("tasks") && row.tasks > 0,
    time = topics.includes("time") && row.minutes > 0,
    checks = topics.includes("routines") && row.checks > 0,
    tokens = topics.includes("usage") && row.records > 0;
  if (!(tasks || time || checks || tokens)) return null;
  return (
    <div className="ix-summary-today">
      <strong>Today so far</strong>
      {tasks && <span>You checked off {counted(row.tasks, "task")}</span>}
      {time && <span>{fmt(row.minutes)} min logged</span>}
      {checks && <span>{counted(row.checks, "check-in")}</span>}
      {tokens && (
        <span>
          {row.partial ? "≥ " : ""}
          {compact(row.tokens)} recorded tokens{row.partial ? " · Partial" : ""}
        </span>
      )}
    </div>
  );
}
function EvidenceDate({
  last,
  days,
  close,
  pick,
}: {
  last: string;
  days: number;
  close: () => void;
  pick: (day: string) => void;
}) {
  const { today } = useStudio();
  const max = shift(today, -1);
  const [end, set] = useState(last);
  return (
    <Modal title="Insight history" close={close}>
      <form
        className="st-stack"
        onSubmit={(e) => {
          e.preventDefault();
          pick(end);
        }}
      >
        <p>
          Review {days} complete days ending on the date you choose. Atlas recalculates from the records still
          available. Current goals and upcoming work only appear in the latest view.
        </p>
        <label>
          Period ending
          <input
            type="date"
            data-focus
            required
            min="2000-01-01"
            max={max}
            value={end}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <button className="st-btn primary" type="submit" disabled={!end || end < "2000-01-01" || end > max}>
          View period
        </button>
      </form>
      <div className="st-stack">
        {[0, 1, 2, 3].map((n) => {
          const to = shift(max, -days * n);
          return (
            <button key={to} className="st-row ix-row" onClick={() => pick(to)}>
              <span>
                {n ? (n === 1 ? "Previous period" : n + " periods ago") : "Latest"}
                <small>
                  {dayLabel(shift(to, 1 - days), true)} – {dayLabel(to, true)}
                </small>
              </span>
              <ChevronRight size={16} />
            </button>
          );
        })}
      </div>
    </Modal>
  );
}
function InsightTile({
  fact,
  explain,
  dismiss,
}: {
  fact: Insight;
  explain: () => void;
  dismiss: () => void;
}) {
  return (
    <Panel
      className="ix-card"
      title={fact.topic}
      icon={Lightbulb}
      tools={fact.current ? <small>Now</small> : undefined}
    >
      <strong className="ix-message">{fact.message}</strong>
      <small>{fact.area === "personal" ? "Matched daily averages · Personal" : fact.detail}</small>
      <div className="ix-action">
        <button
          className="st-link"
          aria-haspopup="dialog"
          aria-label={"How Atlas calculated " + fact.topic}
          onClick={explain}
        >
          See breakdown <ArrowUpRight size={14} />
        </button>
        <button
          className="st-icon"
          aria-label={"Dismiss " + fact.topic}
          title="Dismiss this insight"
          onClick={dismiss}
        >
          <X size={14} />
        </button>
      </div>
    </Panel>
  );
}

export function InsightsPage() {
  const [overlay, open] = useState<"weekly" | "topics" | "review" | "history" | "dismissed">();
  const {
    prefs: { insightTopics: topics, personalInsights, hiddenInsights },
    masked,
    inDisplay,
    configure,
    today,
  } = useStudio();
  const [period, choose] = useState<"7" | "28" | "90">("7");
  const [through, pick] = useState<string>();
  const [choice, select] = useState<Key>();
  const [explaining, explain] = useState<string>();
  const [notice, describe] = useState("");
  const days = Number(period);
  const {
    summary: s,
    facts,
    planner,
    tasks,
    sources,
    feeds,
    showCalendar,
    personalCount,
    personalError,
    last,
    latest,
    dismissed,
    dismiss,
    restore,
  } = useInsights(days, "page", through);
  const active = facts.find((f) => f.id === explaining);
  function selectDate(day?: string) {
    describe("");
    pick(day && day < shift(today, -1) ? day : undefined);
    open(undefined);
    explain(undefined);
  }
  function hide(fact: Insight) {
    dismiss(fact);
    explain(undefined);
    describe("Insight dismissed. Restore it from Dismissed.");
  }
  const first = shift(last, 1 - days);
  const key: Key =
    choice ??
    (s?.taskCount
      ? "tasks"
      : s?.minutes
        ? "minutes"
        : s?.checks
          ? "checks"
          : s?.tokenRecords
            ? "tokens"
            : "tasks");
  const chart =
    s?.recent
      .filter((d) => key !== "tokens" || d.records)
      .map((d) => ({ label: dayLabel(d.day), value: d[key] })) ?? [];
  const choiceChanged = !options.every((k) => topics.includes(k));
  return (
    <>
      <Title
        icon={Lightbulb}
        title="Insights"
        tools={
          <>
            <BriefingButton />
            <button className="st-btn primary" onClick={() => open("review")}>
              Review and export
            </button>
            <button className="st-btn" onClick={() => open("topics")}>
              Topics
            </button>
            <Segments
              values={{ 7: "7 days", 28: "28 days", 90: "90 days" }}
              label="Insight period"
              value={period}
              select={(value) => {
                choose(value);
                describe("");
              }}
            />
          </>
        }
      >
        Compare complete days and see what changed.
      </Title>
      <div className="ix-timebar">
        <div className="ix-switch">
          <button
            className="st-icon"
            title="Previous period"
            aria-label="Previous insight period"
            disabled={shift(last, -days) < "2000-01-01"}
            onClick={() => selectDate(shift(last, -days))}
          >
            <ChevronLeft size={17} />
          </button>
          <button
            className="st-link"
            aria-haspopup="dialog"
            aria-label="Insight history"
            onClick={() => open("history")}
          >
            <CalendarDays size={16} />
            {dayLabel(first, first.slice(0, 4) !== last.slice(0, 4))} – {dayLabel(last, true)}
          </button>
          <button
            className="st-icon"
            title="Next period"
            aria-label="Next insight period"
            disabled={latest}
            onClick={() => selectDate(shift(last, days))}
          >
            <ChevronRight size={17} />
          </button>
        </div>
        <div className="st-tools">
          {latest ? (
            <small>{days} complete days</small>
          ) : (
            <button className="st-link" onClick={() => selectDate()}>
              <History size={15} /> Back to latest
            </button>
          )}
          {!masked && !inDisplay && (
            <button
              className="st-link"
              aria-haspopup="dialog"
              disabled={!planner.data || !tasks.data}
              onClick={() => open("weekly")}
            >
              <Clock3 size={15} /> Weekly review
            </button>
          )}
          {!!dismissed.length && (
            <button className="st-link" aria-haspopup="dialog" onClick={() => open("dismissed")}>
              Dismissed · {dismissed.length}
            </button>
          )}
        </div>
      </div>
      {overlay === "weekly" && !masked && !inDisplay && tasks.data && planner.data && (
        <WeeklyReview
          todos={tasks.data}
          records={planner.data.time}
          stale={tasks.isError || planner.isError}
          last={last}
          close={() => open(undefined)}
        />
      )}
      {overlay === "topics" && (
        <Modal title="Insight topics" close={() => open(undefined)}>
          <div className="st-stack">
            <p>
              Choose what appears on Home, in Today so far and in the insight cards. Period totals and work
              reviews still include all work topics.
            </p>
            <div className="st-fields">
              {options.map((k) => (
                <label key={k} className="st-check">
                  <input
                    type="checkbox"
                    checked={topics.includes(k)}
                    onChange={(e) =>
                      configure({
                        insightTopics: e.target.checked ? [...topics, k] : topics.filter((i) => i !== k),
                      })
                    }
                  />
                  {workTopics[k]}
                </label>
              ))}
            </div>
            <label className="st-check">
              <input
                type="checkbox"
                checked={personalInsights}
                onChange={(e) =>
                  configure({
                    personalInsights: e.target.checked,
                    ...(!e.target.checked && {
                      hiddenInsights: hiddenInsights.filter((k) => !k.includes(":personal-")),
                    }),
                  })
                }
              />
              Include personal trends on this device
            </label>
            <small>
              Personal trends use pairs of matching days in the active log. They require at least 70% coverage
              and stay out of display mode and work reviews.
            </small>
            {personalInsights && !personalCount && (
              <small>
                {personalError || "No change to show yet. Keep recording daily readings in Personal."}
              </small>
            )}
            {hiddenInsights.length > 0 && (
              <button
                className="st-link"
                onClick={() => {
                  configure({ hiddenInsights: [] });
                  describe("Dismissals cleared.");
                }}
              >
                Clear all dismissals on this device
              </button>
            )}
            <div className="st-between">
              <button className="st-link" onClick={() => configure({ insightTopics: options })}>
                Select all work topics
              </button>
              <button className="st-btn primary" onClick={() => open(undefined)}>
                Done
              </button>
            </div>
          </div>
        </Modal>
      )}
      {overlay === "history" && (
        <EvidenceDate days={days} last={last} close={() => open(undefined)} pick={selectDate} />
      )}
      {overlay === "dismissed" && (
        <Modal title="Dismissed insights" close={() => open(undefined)}>
          <div className="st-stack">
            <p>
              These insights stay hidden for this edition on this device. Atlas keeps the last 120 dismissal
              choices. The underlying data stays in place.
            </p>
            {dismissed.map((f) => (
              <div key={f.id} className="ix-row">
                <span>
                  <b>{f.topic}</b>
                  <small>{f.message}</small>
                </span>
                <button
                  type="button"
                  className="st-link"
                  aria-label={"Restore " + f.topic}
                  onClick={() => {
                    restore(f);
                    describe("Insight restored.");
                    if (dismissed.length < 2) open(undefined);
                  }}
                >
                  <RotateCcw size={15} />
                  Restore
                </button>
              </div>
            ))}
            {!dismissed.length && <small>All insights for this period are visible.</small>}
          </div>
        </Modal>
      )}
      {overlay === "review" && <Review close={() => open(undefined)} />}
      {active && (
        <InsightEvidence
          key={active.id}
          fact={active}
          first={first}
          last={last}
          dismiss={() => hide(active)}
          close={() => explain(undefined)}
        />
      )}
      <Load query={planner} />
      <Load query={tasks} />
      <Load query={sources} />
      {showCalendar && <Load query={feeds} />}
      {s && (
        <>
          {latest && <Today row={s.today} topics={topics} />}
          <div className="st-metrics">
            <Stat icon={CheckCircle} name="Tasks completed" value={s.taskCount} />
            <Stat
              icon={Clock3}
              name="Hours logged"
              value={s.minutes > 0 && s.minutes < 0.36 ? "<0.01" : fmt(s.minutes / 60)}
            />
            <Stat icon={Repeat} name="Check-ins" value={s.checks} />
            <Stat
              icon={Cpu}
              name="Tokens recorded"
              value={s.tokenRecords ? (s.partial ? "≥ " : "") + compact(s.tokens) : "—"}
              detail={s.partial ? "Partial totals" : undefined}
            />
          </div>
          {notice && <small role="status">{notice}</small>}
          {!!facts.length ? (
            <div className="st-tiles">
              {facts.map((f) => (
                <InsightTile key={f.id} fact={f} explain={() => explain(f.id)} dismiss={() => hide(f)} />
              ))}
            </div>
          ) : (
            <Panel>
              <Empty
                icon={Lightbulb}
                title={
                  dismissed.length
                    ? "All insights for this period are dismissed"
                    : choiceChanged
                      ? "No trends for these topics yet"
                      : "No trends to show yet"
                }
                action={
                  dismissed.length ? (
                    <button className="st-btn" onClick={() => open("dismissed")}>
                      Review dismissed
                    </button>
                  ) : !latest ? (
                    <button className="st-btn" onClick={() => open("history")}>
                      Choose a period
                    </button>
                  ) : choiceChanged ? (
                    <button className="st-btn" onClick={() => open("topics")}>
                      Choose topics
                    </button>
                  ) : (
                    <button className="st-btn" onClick={() => go("tasks")}>
                      Open Tasks
                    </button>
                  )
                }
              >
                {dismissed.length
                  ? "Restore an insight or explore another period."
                  : "Record tasks, time or routines on multiple days. Atlas waits for enough evidence before making a comparison."}
              </Empty>
            </Panel>
          )}
          {!!(s.taskCount || s.minutes || s.checks || s.tokenRecords) && (
            <Panel
              title="Daily totals"
              tools={<Segments label="Daily totals" values={choices} value={key} select={select} />}
            >
              {!!chart.length && <Trend data={chart} mode="bar" title={choices[key] + " recorded"} />}
              <small>
                {key === "tokens"
                  ? chart.length
                    ? "Only days with counters appear. Session totals follow the most recent activity."
                    : "No token readings in this period."
                  : "Dates without entries count as zero recorded. Today is excluded."}
              </small>
            </Panel>
          )}
          <small>
            Uses records currently available on this device. Deleted records, incomplete history and
            disconnected sources can change the results.
          </small>
        </>
      )}
    </>
  );
}
