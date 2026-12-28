import { calendarClock } from "../../lib/zoned";
import { useLayoutEffect, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { workspaceRequest, WorkspaceRequestError } from "../../api/workspace";
import {
  calendarColors,
  calendarFailures,
  calendarLimit,
  calendarsSchema,
  maxCalendarBytes,
  providers,
  refreshMs,
  type Calendar,
  type CalendarCommand,
} from "@shared/calendar";
import { Load, Modal } from "../../studio/ui";
import { useChoices, useWidgetPreview } from "./widget-options";
import "./calendar.css";
import {
  dayLabel,
  go,
  shift,
  useCalendars,
  useDeadlines,
  usePlannerData,
  useStudio,
  useTasks,
} from "../../studio/state";
import { active, useSources, useConnectionAction } from "../../studio/connections";
import { calendarSources, providers as accounts, type Connection } from "@shared/connections";
import { agendaFor, agendaTime, type AgendaRow } from "../../studio/agenda";

const stamp = (time: number) =>
  new Date(time).toLocaleString(undefined, {
    timeZone: calendarClock.zone,
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
// Long-running waits can cross a day, year or clock change.
const recoveryTime = (at: number) =>
  new Date(at).toLocaleString(undefined, {
    timeZone: calendarClock.zone,
    year: "numeric", month: "short", day: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short",
  });
const waiting = (c: Calendar, now: number) => (c.retryAt ?? 0) > now;
const overdue = (c: Calendar, now: number, refresh: string) =>
  c.provider !== "file" &&
  (now - c.refreshed > refreshMs * (refresh === "slow" ? 10 : 2) || c.refreshed > now + 60_000);
const views = { agenda: "Upcoming", today: "Today", tomorrow: "Tomorrow" };
type View = keyof typeof views;
type Provider = Calendar["provider"];
type Action = (command: CalendarCommand) => Promise<boolean>;
const hints: Record<Provider, string> = {
  google:
    "In Google Calendar settings, select your calendar. Under Integrate calendar, copy the secret address in iCal format. Keep it private.",
  outlook:
    "Use an existing Outlook ICS link only if you’re comfortable sharing the calendar with anyone who has it. For private events, import a file or use account sign-in.",
  ics: "Paste a read-only HTTPS or webcal subscription link from your calendar app.",
  file: "Import a local .ics snapshot up to 2 MB. You can update the file later in Edit calendar.",
};

export function useSchedule(items: Calendar[]) {
  const tasks = useTasks(),
    deadlines = useDeadlines(),
    planner = usePlannerData();
  const { prefs } = useStudio();
  const external = prefs.agenda.includes("events") || prefs.agenda.includes("connected");
  const sources = useSources(external);
  return {
    tasks,
    delayed: tasks.query.isError || deadlines.isError || planner.isError || (external && sources.isError),
    hasLocal: !!(
      (prefs.agenda.includes("events") &&
        active(sources.data).some(
          (s) => s.config.calendarVisible !== false && calendarSources.includes(s.config.source),
        )) ||
      (prefs.agenda.includes("connected") &&
        sources.data?.sources.some((s) => s.config.enabled && s.data?.items.some((i) => i.due))) ||
      tasks.data.items.some((t) => (t.dueDate || t.meta?.planned || t.meta?.block) && !t.completedAt) ||
      tasks.data.projects?.some(
        (p) => !p.archived && (p.target || p.milestones.some((m) => m.date && !m.done)),
      ) ||
      deadlines.data?.items.length ||
      planner.data?.events.length ||
      planner.data?.goals.length ||
      planner.data?.routines.length
    ),
    rows: (day: string, after?: number) =>
      agendaFor(
        day,
        prefs.agenda,
        items,
        tasks.data,
        deadlines.data?.items,
        planner.data,
        after,
        sources.data,
      ),
  };
}
// Bound rendered rows only. Scheduling, availability and calendar totals
// always use the complete agenda, including entries on other pages.
const agendaPageSize = 25;
export function AgendaList({
  rows,
  day,
  schedule,
  onOpen,
}: {
  rows: AgendaRow[];
  day: string;
  schedule: ReturnType<typeof useSchedule>;
  onOpen?: (row: AgendaRow) => void;
}) {
  const { now, timeZone } = useStudio();
  const { start, end } = calendarClock.bounds(day);
  const [cursor, setCursor] = useState({ day, page: 0 });
  const picker = useRef<HTMLSelectElement>(null);
  const pages = Math.ceil(rows.length / agendaPageSize);
  const page = cursor.day === day ? Math.max(0, Math.min(cursor.page, pages - 1)) : 0;
  const offset = page * agendaPageSize;
  const hasNext = page + 1 < pages;
  const pick = (n: number) => setCursor({ day, page: n });
  const range = (n: number) => {
    const first = n * agendaPageSize;
    const last = Math.min(rows.length, first + agendaPageSize);
    const at = rows[last - 1].time && (rows[first].time ?? rows.slice(first, last).find((r) => r.time)?.time);
    return first + 1 + "–" + last + (at ? " · " + at : " / " + rows.length);
  };
  return (
    <>
      {pages > 1 && (
        <div className="cal-pages" role="group" aria-label={"Agenda pages for " + dayLabel(day, true)}>
          <button type="button" aria-label="Previous entries" disabled={!page} onClick={() => pick(page - 1)}>
            <ChevronLeft size={16} aria-hidden />
          </button>
          <select
            ref={picker}
            aria-label={"Agenda entries for " + dayLabel(day, true) + " · " + rows.length + " total"}
            value={page}
            onChange={(e) => pick(Number(e.target.value))}
          >
            {Array.from({ length: pages }, (_, n) => (
              <option key={n} value={n}>
                {range(n)}
              </option>
            ))}
          </select>
          <button type="button" aria-label="Next entries" disabled={!hasNext} onClick={() => pick(page + 1)}>
            <ChevronRight size={16} aria-hidden />
          </button>
        </div>
      )}
      {rows.slice(offset, offset + agendaPageSize).map((row) => {
        const e = row.event;
        const live = e
          ? !e.allDay && e.start <= now && e.end > now
          : row.scheduled &&
            day === calendarClock.day(now) &&
            row.time! <= calendarClock.minute(now) &&
            row.end! > calendarClock.minute(now);
        const past = e && !e.allDay && e.end <= now;
        const line = (
          <>
            <time>
              {e
                ? e.allDay
                  ? "All day"
                  : e.start < start
                    ? "Ongoing"
                    : calendarClock.time.format(e.start)
                : agendaTime(row)}
            </time>
            <i />
            <span className="cal-summary">
              <b>{row.title}</b>
              <small>
                {row.label}
                {row.location && !e ? " · " + row.location : ""}
              </small>
            </span>
          </>
        );
        if (e)
          return (
            <details key={row.id} data-color={row.color} data-past={past}>
              <summary>
                {line}
                {live && <span className="cal-now">Now</span>}
                <ChevronDown size={14} aria-hidden />
              </summary>
              <div className="cal-detail">
                <b>{e.title}</b>
                {!e.allDay && (
                  <span>
                    {stamp(e.start)}
                    {e.end > e.start &&
                      " – " +
                        (e.end >= end || e.start < start ? stamp(e.end) : calendarClock.time.format(e.end))}
                  </span>
                )}
                {e.floating && <small>Local clock time · {timeZone}</small>}
                {!e.allDay &&
                  e.end > e.start &&
                  e.end - e.start < 86400000 &&
                  calendarClock.minute(e.end) <= calendarClock.minute(e.start) &&
                  calendarClock.day(e.start) === calendarClock.day(e.end) && (
                    <small>{Math.round((e.end - e.start) / 60000)} minutes · clock change</small>
                  )}
                {e.location && (
                  <span>
                    <MapPin size={14} aria-hidden /> {e.location}
                  </span>
                )}
              </div>
            </details>
          );
        return (
          <div key={row.kind + row.id + (row.scheduled ? row.time : "")} data-color={row.color} className="cal-local">
            <button
              className="cal-open"
              onClick={() =>
                row.kind === "connected"
                  ? go("tasks", "connected:" + row.id)
                  : onOpen
                    ? onOpen(row)
                    : go(
                        row.kind === "events" || row.kind === "deadlines" ? "calendar" : row.kind,
                        row.kind === "deadlines"
                          ? day
                          : row.kind === "events"
                            ? day + "~" + row.id
                            : (row.project ?? row.id),
                      )
              }
            >
              {line}
              {live && <span className="cal-now">Now</span>}
              {row.end && <small>to {row.end}</small>}
            </button>
            {row.task && (
              <button
                className="cal-complete"
                role="checkbox"
                aria-label={"Complete " + row.title}
                aria-checked={false}
                disabled={schedule.tasks.busy}
                onClick={() =>
                  void schedule.tasks.save({ action: "complete", id: row.id, done: true, timeZone })
                }
              >
                <span />
              </button>
            )}
          </div>
        );
      })}
      {pages > 1 && (
        <button
          type="button"
          className="cal-next-page"
          onClick={() => {
            if (hasNext) pick(page + 1);
            picker.current?.focus({ preventScroll: true });
            picker.current?.scrollIntoView({ block: "nearest" });
          }}
        >
          {hasNext ? "Show next entries" : "Back to page selector"}
        </button>
      )}
    </>
  );
}
function useAgendaLength() {
  const choices = useChoices("calendar");
  return choices.includes("agenda:3") ? 3 : choices.includes("agenda:5") ? 5 : 7;
}
function Agenda({ schedule, view, stale }: { schedule: ReturnType<typeof useSchedule>; view: View; stale: boolean }) {
  const { today, now } = useStudio();
  const length = useAgendaLength();
  const offsets = view === "agenda" ? Array.from({ length }, (_, i) => i) : [view === "today" ? 0 : 1];
  const days = offsets
    .map((offset) => {
      const day = shift(today, offset);
      return { offset, day, rows: schedule.rows(day, view === "agenda" ? now : undefined) };
    })
    .filter((day) => day.rows.length);
  if (!days.length)
    return (
      <p className="cal-empty">
        {stale
          ? "No saved items here. Check your calendar before booking."
          : view === "agenda" ? "Nothing upcoming in the next " + length + " days." : "Nothing scheduled."}
      </p>
    );
  return (
    <div className="cal-agenda" key={view}>
      {days.map(({ offset, day, rows }) => (
        <section key={day}>
          <h3>
            {offset === 0
              ? "Today"
              : offset === 1
                ? "Tomorrow"
                : new Date(day + "T12:00:00").toLocaleDateString(undefined, { weekday: "long" })}
            <span>
              {new Date(day + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" })}
            </span>
          </h3>
          <AgendaList rows={rows} day={day} schedule={schedule} />
        </section>
      ))}
    </div>
  );
}

function CalendarSettings({
  items,
  now,
  linked,
  busy: saving,
  run,
  close,
  error,
  clear,
  manage,
  intake,
}: {
  intake?: { initial: Provider; saved: (provider: Provider) => void };
  manage?: (connection?: Connection) => void;
  items: Calendar[];
  now: number;
  linked: Connection[];
  busy: boolean;
  run: Action;
  close: () => void;
  error: string;
  clear: () => void;
}) {
  const action = useConnectionAction();
  const [reading, read] = useState(false);
  const [replace, replacing] = useState(false);
  const busy = saving || action.busy || reading;
  const dialog = useRef<HTMLDialogElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const [editor, setEditor] = useState<"new" | Calendar | null>(
    !intake && (items.length || linked.length) ? null : "new",
  );
  const [remove, setRemove] = useState("");
  const {
    workspace: { preview },
    prefs,
  } = useStudio();
  const [provider, setProvider] = useState<Provider>(preview ? "file" : (intake?.initial ?? "google"));
  const [source, setSource] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const [name, setName] = useState("");
  const [color, setColor] = useState<Calendar["color"]>(calendarColors[items.length % calendarColors.length]);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useLayoutEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  function edit(next: typeof editor, changeLink = false) {
    setEditor(next);
    if (next && next !== "new") setProvider(next.provider);
    replacing(changeLink);
    setRemove("");
    clear();
    setSource("");
    setFile(null);
    setFileError("");
    setName(next && next !== "new" ? next.name : "");
    setColor(next && next !== "new" ? next.color : calendarColors[items.length % calendarColors.length]);
  }
  async function submit() {
    if (!editor || busy || !name.trim()) return;
    if (editor !== "new" && !replace) {
      if (
        await run({
          action: "edit",
          id: editor.id,
          name,
          color,
          visible: editor.visible,
          expectedRevision: editor.revision ?? 0,
        })
      )
        edit(null);
      return;
    }
    let content = source;
    if (provider === "file") {
      if (!file || file.size > maxCalendarBytes || !file.size)
        return setFileError("Choose an ICS file up to 2 MB.");
      read(true);
      try {
        content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      } catch {
        return setFileError("Couldn’t open this file. Choose an ICS file saved as UTF-8.");
      } finally {
        read(false);
      }
    }
    const payload = { name, color, provider, source: content };
    if (
      await run(
        editor === "new"
          ? { action: "add", ...payload }
          : {
              action: "replace",
              id: editor.id,
              expectedRevision: editor.revision ?? 0,
              ...payload,
            },
      )
    ) {
      if (intake) intake.saved(provider);
      else edit(null);
    }
  }
  return createPortal(
    <dialog
      className="cal-dialog"
      ref={dialog}
      aria-labelledby="cal-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <CalendarDays size={20} />
        <h2 id="cal-title">{editor === "new" ? "Add calendar" : editor ? "Edit calendar" : "Calendars"}</h2>
        <button aria-label="Close calendar settings" disabled={busy} onClick={close}>
          <X size={18} />
        </button>
      </header>
      {error && <p role="alert" ref={alert}>{error}</p>}
      {action.error && <p role="alert">{action.error}</p>}
      {!intake && !preview && (!editor || editor === "new") && (
        <button
          type="button"
          className="cal-cloud-link"
          disabled={busy}
          onClick={() => {
            close();
            if (manage) manage();
            else go("integrations", "calendar");
          }}
        >
          Connect or manage a calendar account
        </button>
      )}
      {editor ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <fieldset disabled={busy}>
            {editor !== "new" && (editor.provider === "file" || !preview) && (
              <button
                type="button"
                className="cal-cloud-link"
                aria-expanded={replace}
                onClick={() => {
                  replacing(!replace);
                  setFile(null);
                  setFileError("");
                  setSource("");
                  clear();
                }}
              >
                <RefreshCw size={15} aria-hidden />
                {replace
                  ? "Keep current source"
                  : editor.provider === "file"
                    ? "Update from a new file"
                    : "Change subscription link"}
              </button>
            )}
            {(editor === "new" || replace) && (
              <>
                {editor === "new" && (
                  <div className="cal-providers" role="group" aria-label="Calendar source">
                    {(Object.keys(providers) as Provider[])
                      .filter((id) => !preview || id === "file")
                      .map((id) => (
                        <button
                          type="button"
                          key={id}
                          aria-pressed={id === provider}
                          onClick={() => {
                            setProvider(id);
                            setSource("");
                            setFile(null);
                            setFileError("");
                            clear();
                          }}
                        >
                          {providers[id]}
                        </button>
                      ))}
                  </div>
                )}
                <p>
                  {replace
                    ? "Atlas checks the replacement before changing this calendar. Its visibility stays the same."
                    : preview
                      ? "Import a test file only. Subscription links belong on your local installation."
                      : hints[provider]}
                </p>
                {provider === "file" && (
                  <small>
                    Files don’t sync. Reimport to update. Times without a zone follow your local clock.
                  </small>
                )}
                {provider === "file" ? (
                  <label>
                    Calendar file
                    <input
                      required
                      type="file"
                      accept=".ics,text/calendar"
                      onChange={(e) => {
                        setFile(e.target.files?.[0] ?? null);
                        setFileError("");
                        clear();
                      }}
                    />
                  </label>
                ) : (
                  <label>
                    Subscription link
                    <input
                      type="password"
                      autoFocus={replace}
                      autoComplete="off"
                      spellCheck={false}
                      required
                      maxLength={4096}
                      placeholder="https://…"
                      value={source}
                      onChange={(e) => {
                        setSource(e.target.value);
                        clear();
                      }}
                    />
                  </label>
                )}
                {fileError && <p role="alert">{fileError}</p>}
              </>
            )}
            <label>
              Calendar name
              <input
                required
                autoComplete="off"
                maxLength={44}
                placeholder="Work, Personal, Training…"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <div className="cal-colors" role="group" aria-label="Calendar color">
              {calendarColors.map((c) => (
                <button
                  type="button"
                  key={c}
                  aria-label={c}
                  title={c}
                  data-color={c}
                  aria-pressed={color === c}
                  onClick={() => setColor(c)}
                >
                  <i>{color === c && <Check size={15} />}</i>
                </button>
              ))}
            </div>
            {!preview && (editor === "new" || replace) && (
              <small>
                Read-only. Atlas saves links and calendar data locally, unencrypted, outside layout exports.
              </small>
            )}
            <footer>
              <button type="button" onClick={() => (!intake && items.length ? edit(null) : close())}>
                Cancel
              </button>
              <button
                className="cal-primary"
                disabled={
                  !name.trim() ||
                  ((editor === "new" || replace) && !(provider === "file" ? file : source.trim()))
                }
              >
                {busy
                  ? "Saving…"
                  : replace
                    ? provider === "file"
                      ? "Replace file"
                      : "Replace link"
                    : editor !== "new"
                      ? "Save"
                      : provider === "file"
                        ? "Import"
                        : "Connect"}
              </button>
            </footer>
          </fieldset>
        </form>
      ) : (
        <>
          {!!linked.length && (
            <>
              <p>
                Hidden calendars stay out of Home, Calendar and conflict checks. Account refresh settings stay
                the same.
              </p>
              {linked.map(({ config: c, configRevision, updated, error, auth }) => {
                const visible = c.calendarVisible !== false;
                return (
                  <div
                    key={c.id}
                    className="cal-source"
                    data-color={c.calendarColor ?? (c.source === "outlook" ? "blue" : "mint")}
                  >
                    <div className="cal-name">
                      <i />
                      <b>{c.label}</b>
                    </div>
                    <small>
                      {accounts[c.source]} · {!c.enabled ? "Paused" : visible ? "Visible" : "Hidden"} ·{" "}
                      {auth === "needed"
                        ? "Reconnect"
                        : error
                          ? "Refresh delayed"
                          : updated
                            ? stamp(updated)
                            : "No reading yet"}
                    </small>
                    <div className="cal-tools">
                      {c.enabled && (
                        <button
                          disabled={busy}
                          title={visible ? "Hide" : "Show"}
                          aria-label={(visible ? "Hide " : "Show ") + c.label}
                          onClick={() =>
                            void action.send({
                              action: "calendarVisibility",
                              id: c.id,
                              expectedRevision: configRevision,
                              visible: !visible,
                            })
                          }
                        >
                          {visible ? <Eye size={15} /> : <EyeOff size={15} />}
                        </button>
                      )}
                      <button
                        disabled={busy}
                        title="Manage account"
                        aria-label={"Manage " + c.label}
                        onClick={() => {
                          close();
                          if (manage) manage(linked.find((row) => row.config.id === c.id));
                          else go("integrations", "manage:" + c.id);
                        }}
                      >
                        <Settings size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </>
          )}
          {!!items.length && (
            <p>
              {items.some((c) => c.provider !== "file") &&
                (prefs.refresh === "manual"
                  ? "Refresh subscriptions manually. "
                  : "Visible feeds update about every " +
                    (prefs.refresh === "slow" ? "75" : "15") +
                    " minutes while open. ")}
              {items.some((c) => c.provider === "file") && "Files are snapshots. Use Edit to update a file."}
            </p>
          )}
          {items.map((c) => (
            <div className="cal-source" key={c.id} data-color={c.color}>
              <div className="cal-name">
                <i />
                <b>{c.name}</b>
              </div>
              <small>
                {providers[c.provider]} · {c.visible ? "Visible" : "Hidden"} ·{" "}
                {c.provider === "file"
                  ? c.importedAt == null
                    ? "Import date unknown"
                    : "Imported " + stamp(c.importedAt)
                  : c.failed || overdue(c, now, prefs.refresh)
                    ? "Last success " + recoveryTime(c.refreshed)
                    : "Updated " + stamp(c.refreshed)}
              </small>
              {c.failed ? (
                <div className="cal-recovery" id={"cal-failure-" + c.id} role="alert">
                  <p>
                    <strong>Refresh delayed.</strong>{" "}
                    {c.failure ? calendarFailures[c.failure] : "Check the original calendar."}
                  </p>
                  <small>Last attempt {recoveryTime(c.checked)}. Saved events may be out of date.</small>
                  {c.retryAt && waiting(c, now) && <b>Try again after {recoveryTime(c.retryAt)}.</b>}
                </div>
              ) : c.visible && overdue(c, now, prefs.refresh) ? (
                <p className="cal-recovery">Saved events may be out of date. Refresh before booking.</p>
              ) : null}
              {remove === c.id ? (
                <div className="cal-confirm">
                  Remove this calendar from Atlas?
                  <button disabled={busy} onClick={() => setRemove("")}>
                    Keep
                  </button>
                  <button
                    disabled={busy}
                    className="cal-danger"
                    onClick={async () => {
                      if (await run({ action: "remove", id: c.id, expectedRevision: c.revision ?? 0 }))
                        setRemove("");
                    }}
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <div className="cal-tools">
                  <button
                    disabled={busy}
                    title={c.visible ? "Hide" : "Show"}
                    aria-label={(c.visible ? "Hide " : "Show ") + c.name}
                    onClick={() =>
                      void run({
                        action: "edit",
                        id: c.id,
                        name: c.name,
                        color: c.color,
                        visible: !c.visible,
                        expectedRevision: c.revision ?? 0,
                      })
                    }
                  >
                    {c.visible ? <Eye size={16} /> : <EyeOff size={16} />}
                  </button>
                  <button disabled={busy} title="Edit" aria-label={"Edit " + c.name} onClick={() => edit(c)}>
                    <Pencil size={15} />
                  </button>
                  {c.provider !== "file" && (
                    <button
                      title={waiting(c, now) ? "Try again after " + recoveryTime(c.retryAt!) : "Refresh"}
                      disabled={busy || waiting(c, now)}
                      aria-label={"Refresh " + c.name}
                      aria-describedby={c.failed ? "cal-failure-" + c.id : undefined}
                      onClick={() =>
                        void run({
                          action: "refresh",
                          id: c.id,
                          expectedRevision: c.revision ?? 0,
                          force: true,
                        })
                      }
                    >
                      <RefreshCw size={15} />
                    </button>
                  )}
                  <button
                    title="Remove"
                    disabled={busy}
                    aria-label={"Remove " + c.name}
                    onClick={() => setRemove(c.id)}
                  >
                    <Trash2 size={15} />
                  </button>
                  {!preview && c.provider !== "file" && c.failed &&
                    ["access", "missing", "page", "blocked", "format"].includes(c.failure ?? "") && (
                      <button
                        type="button"
                        className="cal-primary cal-repair"
                        disabled={busy}
                        aria-label={"Change subscription link for " + c.name}
                        onClick={() => edit(c, true)}
                      >
                        Change link
                      </button>
                    )}
                </div>
              )}
            </div>
          ))}
          <footer>
            <button
              className="cal-primary"
              disabled={busy || items.length >= calendarLimit}
              onClick={() => edit("new")}
            >
              <Plus size={16} />
              {items.length >= calendarLimit ? "Six calendars connected" : "Add calendar"}
            </button>
          </footer>
        </>
      )}
    </dialog>,
    document.body,
  );
}

function useCalendarStore() {
  const {
    workspace: { id: companyId },
    now: tick,
    masked,
  } = useStudio();
  const previewing = useWidgetPreview();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const cache = useQueryClient();
  const key = ["atlas-home", "calendars", companyId];
  const endpoint = "/atlas/owner/calendars/" + encodeURIComponent(companyId);
  const query = useCalendars(!previewing);
  const items = query.data ?? [];
  // The shared studio clock ticks every 30 seconds. Wake once for a
  // provider deadline that would otherwise fall between ticks.
  const [wake, setWake] = useState<{ tick: number; at: number }>();
  const now = wake?.tick === tick ? wake.at : tick;
  const next = Math.min(...items.map((c) => (waiting(c, now) ? c.retryAt! : Infinity)));
  useEffect(() => {
    if (masked || previewing || next - tick > 31_000) return;
    const timer = setTimeout(() => setWake({ tick, at: Date.now() }), Math.max(10, next - Date.now() + 10));
    return () => clearTimeout(timer);
  }, [masked, previewing, tick, next]);
  async function run(cmd: CalendarCommand) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const updated = calendarsSchema.parse(await workspaceRequest(endpoint, "POST", cmd, 22000));
      await cache.cancelQueries({ queryKey: key });
      cache.setQueryData(key, updated);
      return true;
    } catch (e) {
      setError(
        e instanceof WorkspaceRequestError
          ? e.message
          : "Calendar update interrupted. Reload to check your changes.",
      );
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { query, items, run, error, setError, busy, now };
}

// The credential-free path shares validation and storage with Calendar
// settings. Opening it does not refresh existing feeds or cloud readers.
export function AddCalendarSource({
  initial,
  cancel,
  saved,
}: {
  initial: Provider;
  cancel: () => void;
  saved: (provider: Provider) => void;
}) {
  const { query, items, run, error, setError, busy, now } = useCalendarStore();
  if (!query.data || items.length >= calendarLimit)
    return (
      <Modal title="Add calendar" close={cancel}>
        <div className="st-stack">
          {items.length >= calendarLimit ? (
            <p>
              You already have six local calendars. Manage them in Calendar settings before adding another.
            </p>
          ) : (
            <Load query={query} />
          )}
          <button type="button" className="st-btn" onClick={cancel}>
            Back
          </button>
        </div>
      </Modal>
    );
  return (
    <CalendarSettings
      items={items}
      now={now}
      linked={[]}
      intake={{ initial, saved }}
      error={error}
      clear={() => setError("")}
      busy={busy}
      run={run}
      close={cancel}
    />
  );
}

export function useCalendarControl(manage?: (connection?: Connection) => void) {
  const previewing = useWidgetPreview();
  const {
    workspace: { preview },
    prefs,
    masked,
  } = useStudio();
  const [settings, setSettings] = useState(false);
  const { query, items, run, error, setError, busy, now } = useCalendarStore();
  const connections = useSources();
  const linked = connections.data?.sources.filter((s) => calendarSources.includes(s.config.source)) ?? [];
  const cloud = linked.filter((s) => s.config.enabled && s.config.calendarVisible !== false);
  const action = useConnectionAction();
  async function refresh(force: boolean) {
    if (force)
      for (const s of cloud)
        if (
          s.auth !== "needed" &&
          !(await action.send({
            action: "refresh",
            force: true,
            id: s.config.id,
            expectedRevision: s.configRevision,
          }))
        )
          break;
    for (const c of items) {
      if (!c.visible || waiting(c, now) || (c.provider === "file" && (force || preview))) continue;
      if (
        !force &&
        now - c.checked < (c.provider === "file" ? 86400000 : refreshMs) * (prefs.refresh === "slow" ? 5 : 1)
      )
        continue;
      if (!(await run({ action: "refresh", id: c.id, expectedRevision: c.revision ?? 0, force }))) break;
    }
  }
  useEffect(() => {
    if (!masked && !previewing && !settings && prefs.refresh !== "manual" && !document.hidden && query.data)
      void refresh(false);
    // Use the clock tick, not cache writes. A fast client clock could otherwise loop on refresh.
  }, [now, settings, query.isSuccess, prefs.refresh, previewing, masked]);
  const feeds = items.filter((c) => c.visible && c.provider !== "file");
  const blocked = cloud.some((s) => s.auth === "needed");
  const canRefresh = cloud.some((s) => s.auth !== "needed") || feeds.some((c) => !waiting(c, now));
  const refreshFailed = items.some((c) => c.visible && c.failed) || cloud.some((s) => s.error);
  const delayed = refreshFailed || blocked || feeds.some((c) => overdue(c, now, prefs.refresh));
  const tools = (
    <div className="cal-tools">
      {(!!feeds.length || cloud.some((s) => s.auth !== "needed")) && (
        <button
          title={canRefresh ? "Refresh calendars" : "See Calendar settings for the next retry time"}
          aria-label="Refresh calendars"
          disabled={busy || action.busy || !canRefresh}
          onClick={() => void refresh(true)}
        >
          <RefreshCw size={16} />
        </button>
      )}
      <button
        aria-label="Calendar settings"
        title="Calendar settings"
        onClick={() => {
          setError("");
          setSettings(true);
        }}
      >
        <Settings size={16} />
      </button>
    </div>
  );
  const dialog = (
    <>
      {action.error && <p role="alert">{action.error}</p>}
      {query.isError && (
        <p role="alert">
          Couldn’t load calendars. <button onClick={() => void query.refetch()}>Retry</button>
        </p>
      )}
      {error && !settings && <p role="alert">{error}</p>}
      {settings && (
        <CalendarSettings
          items={items}
          now={now}
          linked={linked}
          manage={manage}
          error={error}
          clear={() => setError("")}
          busy={busy}
          run={run}
          close={() => {
            setError("");
            setSettings(false);
          }}
        />
      )}
    </>
  );
  const times = [...feeds.map((c) => c.refreshed), ...cloud.flatMap((s) => (s.updated ? [s.updated] : []))];
  const snapshots = items.filter((c) => c.visible && c.provider === "file");
  const imported =
    snapshots.every((c) => c.importedAt != null) && snapshots.length
      ? "Imported " + stamp(Math.min(...snapshots.map((c) => c.importedAt!)))
      : "File snapshot";
  const status =
    busy || action.busy
      ? "Updating…"
      : blocked
        ? "Reconnect in Integrations"
        : refreshFailed
          ? times.length
            ? "Refresh delayed · Last known events"
            : "Check calendar source"
          : delayed || cloud.some((s) => !s.updated)
            ? "Refresh calendar"
            : times.length
              ? "Updated " + stamp(Math.min(...times))
              : snapshots.length
                ? imported
                : "Local calendar";
  return { query, items, tools, dialog, status, delayed, setSettings, cloud, linked };
}
export function HomeCalendar() {
  const [initial] = useChoices("calendar");
  const length = useAgendaLength();
  const preview = useStudio().workspace.preview;
  const [view, setView] = useState<View>(initial as View);
  useEffect(() => setView(initial as View), [initial]);
  const { query, items, tools, dialog, status, delayed, setSettings, cloud } = useCalendarControl();
  const schedule = useSchedule(items);
  return (
    <section className="home-panel cal-panel" aria-label="Calendar">
      <header className="home-panel-heading">
        <h2>
          <button className="cal-page-link" onClick={() => go("calendar")}>
            <CalendarDays size={17} /> Calendar
          </button>
        </h2>
        {tools}
      </header>
      {query.isPending ? (
        <p>Loading calendars…</p>
      ) : !items.length && !schedule.hasLocal ? (
        <div className="cal-empty">
          <CalendarPlus size={26} />
          <button className="cal-primary" onClick={() => setSettings(true)}>
            Add calendar
          </button>
          <small>{preview ? "Test iCalendar files only" : "Google Calendar · Outlook · iCalendar"}</small>
          <button onClick={() => go("calendar", "new")}>New local event</button>
        </div>
      ) : (
        <>
          <div className="cal-views" role="group" aria-label="Calendar view">
            {(["today", "tomorrow", "agenda"] as const).map((v) => (
              <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>
                {v === "agenda" ? "Next " + length + " days" : views[v]}
              </button>
            ))}
          </div>
          <Agenda schedule={schedule} view={view} stale={delayed || schedule.delayed || query.isError} />
          <small className="cal-status" role="status" data-delayed={delayed}>
            {status}
            <span>
              {delayed ? (
                <button onClick={() => setSettings(true)}>Review</button>
              ) : items.length || cloud.length ? (
                items.filter((c) => c.visible).length + cloud.length + " linked"
              ) : (
                <button onClick={() => setSettings(true)}>Add calendar</button>
              )}
            </span>
          </small>
        </>
      )}
      {schedule.tasks.error && <p role="alert">{schedule.tasks.error}</p>}
      {schedule.delayed && <p role="alert">Couldn’t refresh local items.</p>}
      {dialog}
    </section>
  );
}
