import { focusTarget, selectFocusTarget, resolveFocusTarget, focusTargetKey } from "./focus-project";
import { calendarClock } from "../lib/zoned";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Clock3, Pencil, Plus, Timer } from "lucide-react";
import { completedBlocks, FocusTimer, parseSession } from "../components/home/UtilityWidgets";
import { storageKey } from "../components/home/home-layout";
import { usePlanner, useStudio, useTodoData, dateStamp, dayLabel, shift, go } from "./state";
import { repeatedMinute } from "./time-occurrence";
import { ConnectedTime } from "./ConnectedTime";
import type { Item, Planner, TimeBlock } from "@shared/planner";
import type { Todos } from "@shared/todos";
import { dailyTime, effectiveTime, elapsedMs, timeWasRemoved } from "@shared/time-ledger";
import type { TimeContext } from "./TimeLinks";
import { EditTime } from "./EditTime";
import { TimeSummary, timeSource, logged, type TimeNames } from "./TimeSummary";
import { TimeImport } from "./TimeImport";
import { weekday } from "@shared/recurrence";
import { projectTimeRoute } from "@shared/projects";
import {
  Title,
  Panel,
  Load,
  ErrorLine,
  ProjectField,
  projectNames,
  Meter,
  Fold,
} from "./ui";
import { dateKey } from "./metrics";
import { Stopwatch } from "./Stopwatch";
import { Trend } from "./Charts";

type Entry = Item<"time">;

const loggingKey = (id: string) => "atlas.focus-save:" + id;
function loggingEnabled(id: string) {
  try {
    return localStorage.getItem(loggingKey(id)) !== "off";
  } catch {
    return false;
  }
}
const focusKey = (id: string) => "atlas.focus:" + storageKey(id);
const receiptKey = (id: string) => "atlas.last-focus:" + id;
type Completed = { id: string; duration: number; until: number; blocks?: TimeBlock[] };
function LogFocus({
  id,
  duration,
  until,
  blocks,
  handled,
}: Completed & { handled: (token: string) => void }) {
  const { workspace } = useStudio();
  const { data, query, save, error, busy, lastConflict, setError } = usePlanner();
  const tasks = useTodoData();
  const writing = useRef(false);
  const [picked] = useState(() => focusTarget(workspace.id));

  function consumed(ledger: Planner) {
    return ledger.time.some((r) => r.data.id === id) || timeWasRemoved(ledger, id);
  }
  function active() {
    const current = parseSession(localStorage.getItem(focusKey(workspace.id)) ?? "");
    return (
      current.id === id &&
      current.duration === duration &&
      current.until === until &&
      until <= Date.now() &&
      loggingEnabled(workspace.id) &&
      localStorage.getItem(receiptKey(workspace.id)) !== id
    );
  }
  function log(ledger: Planner, source: Todos) {
    const target = resolveFocusTarget(picked, source);
    return save(
      {
        action: "time",
        createOnly: true,
        projectId: target.id,
        data: {
          id,
          minutes: duration,
          blocks,
          kind: "focus",
          title: "Focus session",
          at: new Date(until).toISOString(),
          project: target.name,
        },
      },
      ledger.revision,
    );
  }
  async function commit() {
    if (!active()) return;
    let ledger = query.data;
    let todos = tasks.data;
    if (!todos || !ledger || tasks.isError || query.isError) {
      const [fresh, source] = await Promise.all([query.refetch(), tasks.refetch()]);
      if (!active() || fresh.isError || source.isError || !fresh.data || !source.data) return;
      ledger = fresh.data;
      todos = source.data;
    }
    if (consumed(ledger) || (await log(ledger, todos))) return handled(id);
    // Never auto-replay an uncertain write. A definitive version conflict
    // permits one rebase after checking the timer, removal and project identity.
    if (!lastConflict.current || !active()) return;
    const [fresh, source] = await Promise.all([query.refetch(), tasks.refetch()]);
    if (!active() || fresh.isError || !fresh.data) return;
    if (consumed(fresh.data)) return handled(id);
    if (
      fresh.data.revision > ledger.revision &&
      source.data &&
      !source.isError &&
      (await log(fresh.data, source.data))
    )
      handled(id);
  }
  async function reply() {
    if (writing.current) return;
    writing.current = true;
    try {
      if (navigator.locks) await navigator.locks.request(focusKey(workspace.id), commit);
      else await commit();
    } catch {
      setError("Check that this device can read the focus timer.");
    } finally {
      writing.current = false;
    }
  }
  useEffect(() => {
    if (!query.data || busy) return;
    if (consumed(data)) return handled(id);
    if (tasks.data && !error && !query.isError && !tasks.isError) void reply();
  }, [query.data, tasks.data, busy, query.isError, tasks.isError]);
  if (!error && !query.isError && !tasks.isError) return null;
  return (
    <div className="st-alert" role="alert">
      Couldn’t log focus time. {error}{" "}
      <button className="st-link" disabled={busy} onClick={() => void reply()}>
        Retry
      </button>
    </div>
  );
}
export function FocusHistory() {
  const {
    workspace: { id },
  } = useStudio();
  const [ended, set] = useState<Completed | null>(null);
  const last = useRef("");
  const client = useQueryClient();
  function handled(token: string) {
    last.current = token;
    set((prev) => (prev?.id === token ? null : prev));
    try {
      // A late response must never replace a newer session's receipt.
      if (
        parseSession(localStorage.getItem(focusKey(id)) ?? "").id === token &&
        localStorage.getItem(receiptKey(id)) !== token
      )
        localStorage.setItem(receiptKey(id), token);
    } catch {
      // The in-memory receipt and the ledger still deduplicate this session.
    }
  }
  useEffect(() => {
    let timer: number;
    function inspect(event?: Event) {
      window.clearTimeout(timer);
      try {
        const session = parseSession(localStorage.getItem(focusKey(id)) ?? "");
        const { id: token, duration, until } = session;
        if (
          token &&
          typeof token === "string" &&
          until &&
          Number.isFinite(+new Date(until)) &&
          last.current !== token &&
          localStorage.getItem(receiptKey(id)) !== token
        ) {
          if (until <= Date.now()) {
            if (loggingEnabled(id)) {
              if (event?.type === "atlas:focus-check") event.preventDefault();
              set({ id: token, duration, until, blocks: completedBlocks(session) });
            } else handled(token);
            return;
          }
          timer = window.setTimeout(inspect, Math.min(until - Date.now() + 30, 3600000));
        }
      } catch {
        /* Timer displays storage failures. */
      }
      set(null);
    }
    const storage = (e: StorageEvent) => {
      if (!e.key || e.key === focusKey(id) || e.key === loggingKey(id) || e.key === receiptKey(id)) inspect();
      // Other tabs share device timers, but not the query cache.
      if ((e.key === receiptKey(id) && e.newValue) || (e.key === "atlas.elapsed:" + id && !e.newValue))
        void client.invalidateQueries({ queryKey: ["atlas-home", "planner", id] });
    };
    window.addEventListener("atlas:focus", inspect);
    window.addEventListener("atlas:focus-check", inspect);
    window.addEventListener("storage", storage);
    document.addEventListener("visibilitychange", inspect);
    inspect();
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("atlas:focus", inspect);
      window.removeEventListener("atlas:focus-check", inspect);
      window.removeEventListener("storage", storage);
      document.removeEventListener("visibilitychange", inspect);
    };
  }, [id, client]);
  return ended ? <LogFocus key={ended.id} {...ended} handled={handled} /> : null;
}
function entryStamp(at: number) {
  const choices = repeatedMinute(calendarClock.input(at), calendarClock, at);
  const which = choices?.find((item) => item.at === at);
  return dateStamp(at) + (which ? " (" + which.offset + ")" : "");
}

export function TimePage({ detail }: { detail: string }) {
  const entry = /^entry:([0-9a-f-]{36})$/i.exec(detail)?.[1];
  return entry ? <TimeRecord id={entry} key={entry} /> : <TimeOverview detail={detail} />;
}

// A review link targets the original record, even when only one part of it
// counts toward the selected day. Never open an editor automatically.
function TimeRecord({ id }: { id: string }) {
  const { query, data } = usePlanner();
  const todos = useTodoData();
  const [editing, edit] = useState<Entry>();
  const row = data.time.find((r) => r.data.id === id)?.data;
  const credit = effectiveTime(data.time).find((r) => r.id === id);
  const parts = dailyTime(data.time, calendarClock).filter((r) => r.id === id);
  const task = row?.taskId && todos.data?.items.find((t) => t.id === row.taskId);
  return (
    <>
      <Title
        icon={Clock3}
        title="Time entry"
        tools={
          <button className="st-btn" onClick={() => go("time")}>
            All time entries
          </button>
        }
      />
      <Load query={query} />
      {query.data && !row && <p role="status">This time entry is no longer available.</p>}
      {row && credit && (
        <>
          <div className="st-split">
            <Panel
              title={row.title || "Time entry"}
              tools={
                <button className="st-btn" disabled={query.isError} onClick={() => edit(row)}>
                  <Pencil size={14} />
                  Edit entry
                </button>
              }
            >
              <div className="st-stack">
                <strong>
                  {logged(elapsedMs(row) / 60000)} recorded · {timeSource(row)}
                </strong>
                <div>
                  {row.project || "No project recorded"}
                  {row.category && " · " + row.category}
                </div>
                {row.taskId && <Load query={todos} />}
                {row.taskId && todos.data && (
                  <div>Task · {task ? task.title : "Linked task unavailable"}</div>
                )}
                {row.blocks ? (
                  row.blocks.map((b) => (
                    <div key={b.from}>
                      {entryStamp(b.from)} – {entryStamp(b.until)}
                    </div>
                  ))
                ) : (
                  <div>{dayLabel(dateKey(row.at), true)} · Duration only</div>
                )}
              </div>
            </Panel>
            <Panel title="Counted by day" icon={Clock3}>
              {credit.future ? (
                <span className="st-warn">Future entry excluded</span>
              ) : (
                <>
                  {!!credit.overlapMs && (
                    <span className="st-warn">{logged(credit.overlapMs / 60000)} excluded for overlap</span>
                  )}
                  {parts.map((part) => (
                    <div key={part.at}>
                      <div className="st-between">
                        <strong>{dayLabel(dateKey(part.at), true)}</strong>
                        <span>{logged(part.creditedMs / 60000)} counted</span>
                      </div>
                      <Meter
                        label={"Share of recorded time on " + dayLabel(dateKey(part.at), true)}
                        value={(100 * part.creditedMs) / elapsedMs(row)}
                      />
                    </div>
                  ))}
                  {!parts.length && <p>No time counted for this entry.</p>}
                </>
              )}
            </Panel>
          </div>
          {editing && (
            <EditTime
              initial={{ title: "", project: row.project }}
              record={editing}
              close={() => edit(undefined)}
            />
          )}
        </>
      )}
    </>
  );
}

function TimeOverview({ detail }: { detail: string }) {
  const { workspace, prefs, configure, today } = useStudio();
  const { data, query } = usePlanner();
  const todos = useTodoData();
  const scope = detail;
  const select = (value: string) => {
    const saved = todos.data?.projects?.find((p) => p.name === value);
    go("time", saved ? projectTimeRoute(saved) : value);
  };
  useEffect(() => {
    more(40);
  }, [detail]);
  const [importing, showImport] = useState(false);
  const [auto, toggle] = useState(() => loggingEnabled(workspace.id));
  const [limit, more] = useState(40);
  const [target, set] = useState(() => focusTarget(workspace.id));
  const project = resolveFocusTarget(target, todos.data).name;
  useEffect(() => {
    function refresh(e: StorageEvent) {
      if (!e.key || e.key === focusTargetKey(workspace.id)) set(focusTarget(workspace.id));
      if (!e.key || e.key === loggingKey(workspace.id)) toggle(loggingEnabled(workspace.id));
    }
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [workspace.id]);
  const [error, warn] = useState("");
  const [draft, edit] = useState<{ record?: Entry } | null>(null);
  const names: TimeNames = {
    taskId: new Map(todos.data?.items.map((t) => [t.id, t.title])),
    routineId: new Map(data.routines.map((r) => [r.data.id, r.data.title])),
    goalId: new Map(data.goals.map((g) => [g.data.id, g.data.title])),
  };
  const route = /^(task|routine|goal):([0-9a-f-]{36})$/i.exec(scope);
  const key = route && ((route[1] + "Id") as keyof TimeNames);
  const ref = route?.[2];
  const task = key === "taskId" && todos.data?.items.find((t) => t.id === ref);
  const goal = key === "goalId" && data.goals.find((g) => g.data.id === ref)?.data;
  const projectId = /^saved-project:([0-9a-f-]{36})$/i.exec(scope)?.[1];
  const requested = projectId ? todos.data?.projects?.find((p) => p.id === projectId)?.name : scope;
  const filterOptions = [
    ...new Set(
      [
        ...projectNames(todos.data ?? { items: [], revision: 0 }),
        ...data.time.map((t) => t.data.project),
      ].filter(Boolean),
    ),
  ].sort((a, b) => a.localeCompare(b));
  const missing = !route && !!scope && (!requested || !filterOptions.includes(requested));
  const filter = task ? task.project : goal ? goal.project : route || missing ? "" : (requested ?? "");
  const initial: TimeContext = { title: "", project: filter };
  if (key && ref && names[key]?.has(ref)) {
    initial[key] = ref;
    initial.title = names[key].get(ref)!.slice(0, 120);
    if (task && task.meta?.goal) initial.goalId = task.meta.goal;
  }
  const include = (r: Entry) => (key ? r[key] === ref : !filter || r.project === filter);
  const entries = data.time
    .map((r) => r.data)
    .filter(include)
    .sort((a, b) => b.at.localeCompare(a.at));
  const daily = dailyTime(data.time, calendarClock).filter(include);
  const counted = new Map(effectiveTime(data.time).map((e) => [e.id, e]));
  const overlap = entries.reduce((sum, e) => sum + (counted.get(e.id)?.overlapMs ?? 0), 0) / 60000;
  const week = shift(today, -((weekday(today) + (prefs.firstDay === "sun" ? 1 : 0)) % 7));
  const map = new Map<string, number>();
  for (const entry of daily) {
    const day = dateKey(entry.at);
    map.set(day, (map.get(day) ?? 0) + entry.creditedMs / 60000);
  }
  const slots = Array.from({ length: 14 }, (_, i) => shift(today, i - 13));
  const minutes = slots.reduce((n, day) => n + (day >= week ? (map.get(day) ?? 0) : 0), 0);
  return (
    <>
      <Title
        help
        icon={Clock3}
        title="Time"
        tools={
          <>
            <button className="st-btn" disabled={!query.data} onClick={() => showImport(true)}>
              Import CSV
            </button>
            <button
              className="st-btn primary"
              disabled={!query.data || (!!scope && !todos.data)}
              onClick={() => edit({})}
            >
              <Plus size={16} />
              Log time
            </button>
          </>
        }
      >
        Includes manual entries, confirmed stopwatch minutes and completed focus timers. AI sessions and
        background jobs never add human work hours.
      </Title>
      <Load query={query} />
      {scope && !todos.data && <Load query={todos} />}
      {missing && query.data && todos.data && (
        <small role="status">
          The selected project is unavailable. Showing all time without a project filter.
        </small>
      )}
      {key && ref && (
        <div className="st-between">
          <strong>
            {route?.[1]} · {names[key]?.get(ref) ?? "Linked item unavailable"}
          </strong>
          <button className="st-link" onClick={() => select("")}>
            Clear linked filter
          </button>
        </div>
      )}
      <div className="st-split asym">
        <div className="st-stack">
          <Panel
            title="Last 14 days"
            tools={
              !key && (
                <label>
                  Filter project
                  <select aria-label="Filter project" value={filter} onChange={(e) => select(e.target.value)}>
                    <option value="">All projects</option>
                    {filterOptions.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
              )
            }
          >
            <Trend
              data={slots.map((day) => ({ label: dayLabel(day), value: map.get(day) ?? 0 }))}
              mode="bar"
              title="Minutes per day"
              format={logged}
            />
            <div className="st-between">
              <strong>
                This week · {logged(minutes)} / {prefs.weekGoal}h
              </strong>
              <label>
                Weekly target
                <select value={prefs.weekGoal} onChange={(e) => configure({ weekGoal: +e.target.value })}>
                  {Array.from({ length: 168 }, (_, i) => (
                    <option key={i} value={i + 1}>
                      {i + 1} h
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <Meter value={(100 * minutes) / (60 * prefs.weekGoal)} label="Weekly time goal" />
            <small>
              Today · {logged(map.get(today) ?? 0)} · Last week ·{" "}
              {logged(
                slots.reduce((sum, d) => sum + (d >= shift(week, -7) && d < week ? (map.get(d) ?? 0) : 0), 0),
              )}
            </small>
          </Panel>
          <TimeSummary
            entries={daily}
            names={names}
            projects={todos.data?.projects ?? []}
            today={today}
            week={week}
          />
        </div>
        <div className="st-stack">
          <Stopwatch initial={initial} />
          <FocusTimer scope={storageKey(workspace.id)} />
          <Panel title="Focus logging" icon={Timer}>
            <label className="st-check">
              <input
                type="checkbox"
                checked={auto}
                onChange={(e) => {
                  try {
                    localStorage.setItem(loggingKey(workspace.id), e.target.checked ? "on" : "off");
                    toggle(e.target.checked);
                    warn("");
                    window.dispatchEvent(new Event("atlas:focus"));
                  } catch {
                    warn("Couldn’t save your preference.");
                  }
                }}
              />
              Save completed focus sessions
            </label>
            {auto && (
              <ProjectField
                data={todos.data ?? { items: [], revision: 0 }}
                value={project}
                change={(v) => {
                  try {
                    const id = todos.data?.projects?.find((p) => p.name === v)?.id;
                    selectFocusTarget(workspace.id, v, id);
                    set({ name: v, id });
                    warn("");
                  } catch {
                    warn("Couldn’t save your selection.");
                  }
                }}
              />
            )}
            <small>
              {auto
                ? target.name && !project
                  ? "The previous project was removed. Choose a project or log without one."
                  : "Use this project when a timer finishes on this device. You can edit completed sessions."
                : "Timers on this device will run without adding time to the ledger."}
            </small>
            <ErrorLine error={error} />
          </Panel>
        </div>
      </div>
      <Fold title="Connect a time tracker">
        <div className="st-between">
          <span className="st-source-note grow">
            <strong>Toggl Track</strong>
            <small>Review recorded intervals and choose which ones to import.</small>
          </span>
          <button className="st-btn" onClick={() => go("integrations", "connect:toggl")}>
            Connect Toggl
          </button>
        </div>
        <div className="st-between">
          <span className="st-source-note grow">
            <strong>Clockify</strong>
            <small>Choose finished entries from your own workspace.</small>
          </span>
          <button className="st-btn" onClick={() => go("integrations", "connect:clockify")}>
            Connect Clockify
          </button>
        </div>
        <div className="st-between">
          <span className="st-source-note grow">
            <strong>WakaTime</strong>
            <small>See coding estimates separately from your logged hours.</small>
          </span>
          <button className="st-btn" onClick={() => go("integrations", "connect:wakatime")}>
            Connect WakaTime
          </button>
        </div>
        <div className="st-between">
          <span className="st-source-note grow">
            <strong>RescueTime</strong>
            <small>Check daily activity and Productivity Pulse without adding work hours.</small>
          </span>
          <button className="st-btn" onClick={() => go("integrations", "connect:rescuetime")}>
            Connect RescueTime
          </button>
        </div>
      </Fold>
      <ConnectedTime />
      <Panel title="Time entries">
        {overlap > 0 && (
          <small className="st-warn">
            {logged(overlap)} excluded from totals. Earlier starts take priority. Exact ties favor manual
            entries, then stopwatch, then focus timers.
          </small>
        )}
        <div>
          {entries.slice(0, limit).map((r) => (
            <button className="st-row" key={r.id} onClick={() => edit({ record: r })}>
              <span className="grow">
                <strong>{r.title}</strong>
                <br />
                <small>
                  {[
                    r.project,
                    r.category,
                    timeSource(r),
                    r.taskId ? names.taskId.get(r.taskId) : "",
                    r.blocks
                      ? entryStamp(r.blocks[0].from)
                      : dayLabel(dateKey(r.at), true) + " · duration only",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  {counted.get(r.id)?.future ? (
                    <span className="st-warn"> · Future entry excluded</span>
                  ) : (
                    !!counted.get(r.id)?.overlapMs && (
                      <span className="st-warn">
                        {" "}
                        · {logged(counted.get(r.id)!.creditedMs / 60000)} counted
                      </span>
                    )
                  )}
                </small>
              </span>
              <span>
                {Number.isInteger(elapsedMs(r) / 60000) ? r.minutes + " min" : logged(elapsedMs(r) / 60000)}
              </span>
              <Pencil size={14} />
            </button>
          ))}
        </div>
        {entries.length > limit && (
          <button className="st-link" onClick={() => more(limit + 40)}>
            Show more
          </button>
        )}
        {!entries.length && <p>No time recorded in this view.</p>}
      </Panel>
      {importing && <TimeImport close={() => showImport(false)} filter={filter} linked={!!key} />}
      {draft && <EditTime initial={initial} record={draft.record} close={() => edit(null)} />}
    </>
  );
}
