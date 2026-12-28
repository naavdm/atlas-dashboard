import { counted } from "@shared/wording";
import { useMemo, useState } from "react";
import { Download } from "lucide-react";
import { Modal, ErrorLine } from "./ui";
import { agendaFor, agendaLabels, type Layer, type AgendaRow } from "./agenda";
import { exportCalendar } from "./ical";
import { download } from "./analytics";
import { useDeadlines, useTodoData, usePlannerData, useStudio, shift, dayLabel } from "./state";
import { day } from "@shared/planner";

export function CalendarExport({ first, close }: { first: string; close: () => void }) {
  const [floating, float] = useState(false);
  const { workspace, prefs, timeZone } = useStudio();
  const [start, choose] = useState(first),
    [days, range] = useState(30);
  const [location, locate] = useState(false),
    [layers, set] = useState<Layer[]>(prefs.agenda.filter((k) => k !== "connected"));
  const [error, warn] = useState(""),
    [busy, wait] = useState(false);
  const tasks = useTodoData(),
    dates = useDeadlines(),
    plan = usePlannerData();
  const ready = tasks.data && dates.data && plan.data && day.safeParse(start).success;
  const entries = useMemo(() => {
    const rows: { day: string; row: AgendaRow }[] = [];
    if (!ready) return rows;
    for (let i = 0; i < days && rows.length <= 2000; i++) {
      const d = shift(start, i);
      for (const row of agendaFor(d, layers, [], tasks.data, dates.data?.items, plan.data))
        rows.push({ day: d, row });
    }
    return rows;
  }, [days, start, layers, ready, tasks.data, dates.data, plan.data]);
  async function save() {
    wait(true);
    warn("");
    try {
      const data = await exportCalendar(workspace.id, entries, location, floating);
      if (download("atlas-" + start + ".ics", data, "text/calendar;charset=utf-8")) close();
    } catch (e) {
      warn(e instanceof Error ? e.message : "Unable to create the calendar file.");
    } finally {
      wait(false);
    }
  }
  return (
    <Modal title="Export local schedule" close={close} busy={busy}>
      <div className="st-stack">
        <p>
          Save a one-time iCalendar snapshot.{" "}
          {floating
            ? "A 9 AM event opens at 9 AM in every time zone."
            : "Event times follow " + timeZone + " and convert to the recipient’s time zone."}
        </p>
        <label className="st-check">
          <input type="checkbox" checked={floating} onChange={(e) => float(e.target.checked)} />
          Keep the same local clock times everywhere
        </label>
        <div className="st-fields">
          <label>
            First day
            <input
              type="date"
              min="2000-01-01"
              max="2199-12-31"
              value={start}
              onChange={(e) => choose(e.target.value)}
            />
          </label>
          <label>
            Include
            <select value={days} onChange={(e) => range(+e.target.value)}>
              {[1, 7, 30, 90].map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? "One day" : n + " days"}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="st-fields">
          {(Object.keys(agendaLabels) as Layer[])
            .filter((k) => k !== "connected")
            .map((k) => (
              <label key={k} className="st-check">
                <input
                  type="checkbox"
                  checked={layers.includes(k)}
                  onChange={(e) => set(e.target.checked ? [...layers, k] : layers.filter((v) => v !== k))}
                />
                {agendaLabels[k]}
              </label>
            ))}
        </div>
        <label className="st-check">
          <input type="checkbox" checked={location} onChange={(e) => locate(e.target.checked)} />
          Include event locations
        </label>
        <small>
          Contains titles and project labels. Connected calendars are excluded. Repeating events and routines
          are listed by day. Repeating tasks include the next due date only.
        </small>
        {ready && (
          <p>
            {entries.length > 2000
              ? "Over 2,000 items. Select a shorter range."
              : counted(entries.length, "item") + " through " + dayLabel(shift(start, days - 1), true)}
          </p>
        )}
        <ErrorLine
          error={
            error ||
            ([tasks, plan, dates].some((q) => q.isError)
              ? "Can’t load the latest local records. Refresh Atlas and try again."
              : "")
          }
        />
        <button
          className="st-btn primary"
          disabled={!entries.length || entries.length > 2000 || busy}
          onClick={() => void save()}
        >
          <Download size={16} />
          Download .ics
        </button>
      </div>
    </Modal>
  );
}
