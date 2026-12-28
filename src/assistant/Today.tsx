import { useEffect, useState } from "react";
import type { DailyPlan } from "./day";
import type { WorkHours } from "./contracts";
import { workspaceRequest } from "./device-client";

type Props = {
  path: string;
  topic: string;
  name: string;
  paired: boolean;
  hours: WorkHours;
  minutes: number;
  fullDay: () => void;
};
export function Today({ path, topic, name, paired, hours, minutes, fullDay }: Props) {
  const { zone, startHour, endHour, refresh } = hours;
  const [stamp, reload] = useState(0);
  const [plan, show] = useState<DailyPlan>();
  const [error, report] = useState("");
  useEffect(() => {
    let active = true;
    report("");
    show(undefined);
    void workspaceRequest<DailyPlan>(path + "/day", "POST", {
      project: topic,
      name,
      zone,
      startHour,
      endHour,
      refresh,
      minutes: minutes || undefined,
    }).then(
      (data) => {
        if (active) show(data);
      },
      (e) => {
        if (active) report(e.message || "Unable to check your day.");
      },
    );
    return () => {
      active = false;
    };
  }, [path, topic, name, zone, startHour, endHour, refresh, minutes, stamp]);
  const pick = plan?.suggestion;
  const cal = plan?.calendar;
  const t = plan?.tasks;
  const clock = (hour: number) => String(hour).padStart(2, "0") + ":00";
  return (
    <section className="aa-today" aria-label="Today's plan">
      <div className="aa-row">
        <b>
          {minutes ? "Next " + minutes + " min" : "Today"}
          {name ? " · " + name : ""}
        </b>
        <button type="button" disabled={!plan && !error} onClick={() => reload((v) => v + 1)}>
          Check again
        </button>
        {minutes > 0 && (
          <button type="button" onClick={fullDay}>
            Rest of today
          </button>
        )}
      </div>
      {!plan && <p role="status">{error || "Checking your day…"}</p>}
      {plan && cal && t && (
        <>
          <small>
            {plan.day} · Checked {plan.asOf} · {plan.zone}
            <br />
            {paired ? "Device defaults" : "Working hours"} · {clock(plan.startHour)}–{clock(plan.endHour)}
          </small>
          <div className="aa-day-pick" role="status">
            {pick && (
              <>
                <div className="aa-kicker">
                  {pick.from}–{pick.until} · {pick.minutes} min
                </div>
                <strong>{pick.title}</strong>
                <small>
                  {pick.project && pick.project + " · "}
                  {pick.why}
                </small>
              </>
            )}
            <p>{plan.note}</p>
          </div>
          {(!!cal.next.length || !!cal.allDay.length) && (
            <div className="aa-agenda">
              <b>On your calendar</b>
              {cal.allDay.map((title, i) => (
                <div key={i}>
                  <small>All day</small>
                  <span>{title}</span>
                </div>
              ))}
              {cal.next.map((event, i) => (
                <div key={event.from + i}>
                  <small>
                    {event.ongoing ? "Now" : event.from}
                    {event.until && "–" + event.until}
                  </small>
                  <span>
                    {event.title}
                    {event.kind !== "Calendar" && <small> · {event.kind}</small>}
                  </span>
                </div>
              ))}
              {!!cal.more && <small>+ {cal.more} later today</small>}
            </div>
          )}
          <small className={cal.warnings || cal.hidden ? "aa-gaps" : ""}>
            {cal.visible
              ? "Dashboard + " + cal.visible + " visible calendar" + (cal.visible === 1 ? "" : "s")
              : "Dashboard calendar only"}
            {cal.hidden > 0 && " · " + cal.hidden + " hidden and excluded"}
            {cal.warnings > 0 && " · " + cal.warnings + " calendar checks needed"}
          </small>
          <small>
            {t.considered} {t.considered === 1 ? "task" : "tasks"} considered
            {t.blocked > 0 && " · " + t.blocked + " blocked"}
            {t.reserved > 0 && " · " + t.reserved + " already planned"}
            {t.missed > 0 && " · " + t.missed + " overdue"}
            {t.missingEstimate > 0 && " · " + t.missingEstimate + " without a duration"}
          </small>
        </>
      )}
    </section>
  );
}
