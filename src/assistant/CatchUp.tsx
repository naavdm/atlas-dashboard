import { useEffect, useRef, useState } from "react";
import { ChevronDown, Activity } from "lucide-react";
import { Today } from "./Today";
import type { Snapshot, WorkHours } from "./contracts";
import { catchUp } from "./catch-up";
import { attention, type ReviewItem } from "./attention";

const date = (t: number, timeZone?: string) =>
  new Date(t).toLocaleString([], {
    timeZone,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
type Props = {
  s: Snapshot;
  topic: string;
  request: number;
  attentionRequested: boolean;
  requestedDay?: number;
  sourcesRequested: boolean;
  path: string;
  hours: WorkHours;
  paired: boolean;
  inspect: (item: ReviewItem) => void;
  voice: boolean;
  refresh: () => void;
  review: (project: string, work: boolean) => void;
};
function Outstanding({
  data,
  inspect,
  sourcesFirst,
  zone,
}: {
  sourcesFirst: boolean;
  zone: string;
  data: ReturnType<typeof attention>;
  inspect: Props["inspect"];
}) {
  const { items, sources, totals } = data;
  const [limit, show] = useState(3);
  const [allPriorities, expand] = useState(false);
  const recent = totals.checked - totals.stale;
  const gaps = totals.stale + totals.unavailable + totals.snapshotGaps;
  const approvals = items.filter((item) => item.rank === 1).length;
  const health = (
    <div className="aa-source-health">
      <b>Source checks</b>
      {sources.length ? (
        <>
          <small>
            {recent} checked locally in the past two hours · {totals.stale} older · {totals.unavailable}{" "}
            unavailable
          </small>
          {!!totals.snapshots && (
            <small>
              {totals.snapshots} imported {totals.snapshots === 1 ? "date" : "dates"} · {totals.snapshotGaps}{" "}
              {totals.snapshotGaps === 1 ? "needs" : "need"} checking
            </small>
          )}
          <small>Local records can lag behind. Imported dates only describe a snapshot.</small>
          {sources.map((r) => (
            <details key={r.project} open={sourcesFirst && r.reasons.size > 0 ? true : undefined}>
              <summary>
                {r.name}
                {r.reasons.size > 0 && <span className="aa-gaps"> · Check sources</span>}
              </summary>
              {[...r.reasons].map(([label, n]) => (
                <small className="aa-gaps" key={label}>
                  {label} · {n}
                </small>
              ))}
              {!!r.oldestCheck && <small>Oldest local check · {date(r.oldestCheck, zone)}</small>}
              {!!r.oldestSnapshot && <small>Oldest snapshot · {date(r.oldestSnapshot, zone)}</small>}
            </details>
          ))}
          {gaps > 0 && (
            <small>Review links in Agent work. For an old list, supply a newer snapshot on the host.</small>
          )}
        </>
      ) : (
        <small>No active local chat checks or imported dates included.</small>
      )}
    </div>
  );
  return (
    <div className="aa-attention">
      {sourcesFirst && health}
      <small>Across calls · As of {date(data.now, zone)}</small>
      {items.length > 0 && (
        <small>
          {approvals
            ? approvals + " agent approval " + (approvals === 1 ? "request" : "requests")
            : "No agent approval requests found"}{" "}
          · {items.length} to review
        </small>
      )}
      {data.priorities.length > 0 && (
        <div className="aa-source-health">
          <b>Tracker priorities</b>
          {data.priorities.slice(0, allPriorities ? undefined : 3).map((p, i) => (
            <div key={i}>
              <strong>
                {p.project} · {p.reason}
              </strong>
              {p.due && <small>Deadline · {p.due}</small>}
              {p.reportDate && <small>Approved report · {p.reportDate.slice(0, 10)}</small>}
              <p>{p.next}</p>
            </div>
          ))}
          {data.priorities.length > 3 && (
            <button type="button" onClick={() => expand(!allPriorities)}>
              {allPriorities ? "Show first three" : "Show all tracker priorities"}
            </button>
          )}
        </div>
      )}
      {items.length === 0 ? (
        <p>No pending reviews found here. Other work may still be open.</p>
      ) : (
        <>
          <ol aria-label="Pending reviews">
            {items.slice(0, limit).map((item, i) => (
              <li key={item.kind + item.id}>
                <div className="aa-kicker">
                  {i === 0 ? "Review first · " : ""}
                  {item.reason}
                </div>
                <strong>
                  {item.name} · {item.title}
                </strong>
                {item.at && <small>{date(item.at, zone)}</small>}
                <p>{item.next}</p>
                <button type="button" onClick={() => inspect(item)}>
                  {item.kind === "task"
                    ? "View task draft"
                    : item.kind === "focus"
                      ? "View project change"
                      : item.kind === "job"
                        ? "View work"
                        : item.kind === "chat"
                          ? "View chat record"
                          : "View saved reference"}
                </button>
              </li>
            ))}
          </ol>
          {items.length > limit && (
            <button type="button" onClick={() => show((n) => n + 6)}>
              Show {Math.min(6, items.length - limit)} more
            </button>
          )}
        </>
      )}
      {!sourcesFirst && health}
      <small>These are saved records. Opening this list never sends work or marks a record reviewed.</small>
    </div>
  );
}
export function CatchUp({
  s,
  topic,
  request,
  attentionRequested,
  requestedDay,
  sourcesRequested,
  path,
  hours,
  paired,
  inspect,
  voice,
  refresh,
  review,
}: Props) {
  const panel = useRef<HTMLDetailsElement>(null);
  const c = catchUp(s, topic);
  const data = attention(s, topic);
  const [view, setView] = useState<"changes" | "attention" | "sources" | number>("changes");
  const [dayRequest, openDay] = useState(0);
  const pending = view === "attention" || view === "sources";
  const name = s.brief.projects.find((p) => p.key === topic)?.name || "";
  const time = (stamp: number) => {
    const d = new Date(stamp),
      now = new Date(c.now),
      sameDay = d.toDateString() === now.toDateString();
    return (
      <time dateTime={d.toISOString()} title={date(stamp)}>
        {d.toLocaleString([], {
          ...(!sameDay
            ? {
                day: "numeric",
                month: "short",
                ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" as const } : {}),
              }
            : {}),
          hour: "2-digit",
          minute: "2-digit",
        })}
      </time>
    );
  };
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (!request || !panel.current) return;
    // Change the request and its time window together. Re-keying on the new
    // request before this effect runs would read the previous window again.
    openDay(request);
    setView(requestedDay ?? (sourcesRequested ? "sources" : attentionRequested ? "attention" : "changes"));
    const element = panel.current;
    if (element.open) refresh();
    else element.open = true;
    element.querySelector("summary")?.focus({ preventScroll: true });
    element.scrollIntoView({ block: "start" });
  }, [request]);
  const count = c.changed.length;
  return (
    <details
      className="aa-catch"
      ref={panel}
      onToggle={(e) => {
        if (e.currentTarget.open) refresh();
        else {
          setMore(false);
          setView("changes");
        }
      }}
    >
      <summary>
        <Activity aria-hidden="true" />
        <span>Catch up</span>
        <small>
          {data.items.length
            ? data.items.length + " to review"
            : count === 0
              ? "Review sources"
              : topic
                ? "New activity"
                : count + " " + (count === 1 ? "project" : "projects")}
        </small>
        <ChevronDown aria-hidden="true" />
      </summary>
      <div>
        <div className="aa-catch-mode" role="group" aria-label="Briefing view">
          <button type="button" aria-pressed={view === "changes"} onClick={() => setView("changes")}>
            Changes
          </button>
          <button type="button" aria-pressed={pending} onClick={() => setView("attention")}>
            Needs me{data.items.length ? " · " + data.items.length : ""}
          </button>
          <button type="button" aria-pressed={typeof view === "number"} onClick={() => setView(0)}>
            Today
          </button>
        </div>
        {typeof view === "number" &&
          (paired && !s.settings.shareDay ? (
            <p>To view today’s plan, enable day planning and model access for this device on the host.</p>
          ) : (
            <Today
              key={dayRequest + "-" + view + "-" + name}
              path={path}
              hours={hours}
              topic={topic}
              name={name}
              paired={paired}
              minutes={view}
              fullDay={() => setView(0)}
            />
          ))}
        {pending || typeof view === "number" ? (
          <Outstanding
            zone={hours.zone}
            key={String(view)}
            sourcesFirst={view === "sources"}
            data={data}
            inspect={inspect}
          />
        ) : (
          <>
            <p>
              {c.fromCall
                ? "Since your last saved call"
                : "Past 24 hours · No earlier saved call time available"}
            </p>
            <small>
              {date(c.since)} · {c.active} active {c.active === 1 ? "project" : "projects"}
            </small>
            {!c.active ? (
              <p>{topic ? "Only active projects are included." : "No active projects to review."}</p>
            ) : (
              !count && <p>No dated changes found in these records. Other work may have happened.</p>
            )}
            {c.changed.slice(0, more ? undefined : 3).map((row, i) => {
              const work = row.entries.some((e) => e.work);
              const line = (e: (typeof row.entries)[number], index: number) => (
                <li key={index}>
                  <small>
                    {e.source} · {time(e.at)}
                  </small>
                  <span>{e.text}</span>
                  {e.checked && (
                    <small>
                      {e.source === "Imported ChatGPT timestamp" ? "Snapshot" : "Checked"} {time(e.checked)}
                    </small>
                  )}
                </li>
              );
              return (
                <section key={row.key}>
                  {i === 0 && <div className="aa-kicker">Review first</div>}
                  <h3>{row.name}</h3>
                  {row.reason && <small>{row.reason}</small>}
                  <ul>{row.entries.slice(0, 3).map(line)}</ul>
                  {row.entries.length > 3 && (
                    <details>
                      <summary>{row.entries.length - 3} more updates</summary>
                      <ul>{row.entries.slice(3).map(line)}</ul>
                    </details>
                  )}
                  <p className="aa-suggestion">
                    <b>Suggested next step</b>
                    {row.next}
                  </p>
                  {(!voice || row.key === topic) && (
                    <div className="aa-row">
                      {row.key !== topic && (
                        <button type="button" onClick={() => review(row.key, false)}>
                          Focus on {row.name}
                        </button>
                      )}
                      {work && (
                        <button type="button" onClick={() => review(row.key, true)}>
                          Review agent work
                        </button>
                      )}
                    </div>
                  )}
                </section>
              );
            })}
            {count > 3 && (
              <button type="button" onClick={() => setMore(!more)}>
                {more ? "Show top three" : "Show all " + count + " projects"}
              </button>
            )}
            {c.old + c.unknown > 0 && (
              <p className="aa-gaps">
                Linked chat checks · {c.old} stale · {c.unknown} unavailable or unchecked
              </p>
            )}
            {c.references > 0 && (
              <small>
                Saved ChatGPT references · {c.references}. Snapshot dates only. Current activity is unknown.
                {c.waiting > 0 && " Waiting for desktop matches · " + c.waiting}
              </small>
            )}
            <details className="aa-coverage">
              <summary>Sources &amp; limits</summary>
              <small>
                Through {date(c.now)}. The last saved words across all projects set the start time when
                available. Earlier revisions and undated edits may be missing.
              </small>
              {c.checked > 0 && (
                <small>
                  {c.checked} linked chat {c.checked === 1 ? "record" : "records"} · Oldest check{" "}
                  {date(c.oldest!)}. Saved replies and timestamps cannot confirm live progress.
                </small>
              )}
              {!c.checked && !c.unknown && <small>No linked chat checks included.</small>}
            </details>
          </>
        )}
      </div>
    </details>
  );
}
