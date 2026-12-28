import { CalendarDays, LockKeyhole, Square } from "lucide-react";
import { checklistFilters, clocks, countdownText, selectTasks, type Design } from "@shared/designer";
import { go, dayLabel, useDeadlines, usePlannerData, useTasks, useTodoData, useStudio } from "./state";
import { palette, ErrorLine } from "./ui";
import "./actions.css";

type Fields = { w: Design; patch: (change: Partial<Design>) => void };
type Kind = keyof typeof clocks;
type ActionProps = { w: Design; simple?: boolean; preview?: boolean };
function useTargets(w: Design) {
  const spec = w.countdown;
  const kind = spec?.kind;
  const deadlines = useDeadlines(kind === "deadline");
  const goals = usePlannerData(kind === "goal");
  const projects = useTodoData(kind === "project");
  const options =
    kind === "deadline"
      ? deadlines.data?.items.map((d) => ({ label: d.title, date: d.dueDate, id: d.id }))
      : kind === "goal"
        ? goals.data?.goals
            .map((r) => r.data)
            .filter((g) => g.due && !g.archived)
            .map((g) => ({ label: g.title, date: g.due!, id: g.id }))
        : kind === "project"
          ? projects.data?.projects
              ?.filter((p) => p.target)
              .map((p) => ({ label: p.name, date: p.target!, id: p.name }))
          : [];
  const query =
    kind === "deadline" ? deadlines : kind === "goal" ? goals : kind === "project" ? projects : undefined;
  const value = spec?.kind === "project" ? w.project : spec && "id" in spec ? spec.id : "";
  return { options: options ?? [], query, value, target: options?.find((o) => o.id === value) };
}
function Connection({ query }: { query: ReturnType<typeof useTargets>["query"] }) {
  return query?.isError ? (
    <button className="st-link" type="button" onClick={() => void query.refetch()}>
      Data unavailable · Retry
    </button>
  ) : (
    <small>Loading dates…</small>
  );
}
export function CountdownFields({ w, patch }: Fields) {
  const { options, query, value, target } = useTargets(w);
  const spec = w.countdown;
  const kind = spec?.kind ?? "date";
  function select(k: Kind, v = "") {
    patch({
      project: k === "project" ? v : "",
      countdown: k === "project" ? { kind: k } : k === "date" ? { kind: k, date: v } : { kind: k, id: v },
    });
  }
  return (
    <>
      <label>
        Count down to
        <select value={kind} onChange={(e) => select(e.target.value as Kind)}>
          {Object.entries(clocks).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
      </label>
      {kind === "date" ? (
        <label>
          Target date
          <input
            type="date"
            min="2000-01-01"
            max="2199-12-31"
            required
            value={spec?.kind === "date" ? spec.date : ""}
            onChange={(e) => select("date", e.target.value)}
          />
        </label>
      ) : (
        <>
          <label>
            {clocks[kind]}
            <select required value={target ? value : ""} onChange={(e) => select(kind, e.target.value)}>
              <option value="">Select a target</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label} · {dayLabel(o.date, true)}
                </option>
              ))}
            </select>
          </label>
          {query?.isError || query?.isPending ? (
            <Connection query={query} />
          ) : !options.length ? (
            <small>No matching dates. Add a dated item first or choose a date manually.</small>
          ) : null}
        </>
      )}
    </>
  );
}
export function Countdown({ w, simple, preview }: ActionProps) {
  const { today } = useStudio();
  const { query, target } = useTargets(w);
  const spec = w.countdown;
  const date = spec?.kind === "date" ? spec.date : target?.date;
  if (query?.isPending || query?.isError) return <Connection query={query} />;
  if (!date)
    return (
      <small>
        {preview
          ? "Select a date or linked item."
          : "This date is unavailable. Edit the widget to select a new target."}
      </small>
    );
  const contents = (
    <>
      <span>
        <CalendarDays size={18} aria-hidden="true" />
        {dayLabel(date, true)}
      </span>
      <strong style={{ color: palette[w.color] }}>{countdownText(date, today)}</strong>
      {!simple && target && <span>{target.label}</span>}
    </>
  );
  return preview ? (
    <div className="st-countdown">{contents}</div>
  ) : (
    <button
      type="button"
      className="st-countdown"
      onClick={() =>
        spec?.kind === "project"
          ? go("projects", w.project)
          : spec?.kind === "goal"
            ? go("goals", spec.id)
            : go("calendar", date)
      }
    >
      {contents}
    </button>
  );
}
export function Checklist({ w, simple, preview }: ActionProps) {
  const { today, timeZone } = useStudio();
  const { data, save, query, error, busy } = useTasks();
  if (query.isError)
    return (
      <button type="button" className="st-link" onClick={() => void query.refetch()}>
        Tasks unavailable · Retry
      </button>
    );
  if (query.isPending) return <small>Loading tasks…</small>;
  const list = selectTasks(w, data.items, today);
  const open = new Set(data.items.filter((t) => !t.completedAt).map((t) => t.id));
  return (
    <div className="st-custom-list">
      <div aria-live="polite">
        <small style={{ color: palette[w.color] }}>
          {checklistFilters[w.filter ?? "open"]} · {list.length}
        </small>
      </div>
      {list.slice(0, simple ? 1 : 4).map((t) => {
        const locked = t.meta?.depends.some((id) => open.has(id));
        const icon = locked ? <LockKeyhole size={15} /> : <Square size={18} />;
        const meta = locked
          ? "Blocked"
          : t.dueDate
            ? t.dueDate === today
              ? "Today"
              : dayLabel(t.dueDate)
            : "";
        return (
          <div className="st-list-item" key={t.id}>
            {preview ? (
              <span aria-hidden="true">{icon}</span>
            ) : (
              <button
                type="button"
                role="checkbox"
                aria-label={(locked ? "Waiting on another task · " : "Complete ") + t.title}
                aria-checked={false}
                title={locked ? "Complete the required tasks first" : "Complete task"}
                disabled={locked || busy}
                onClick={() => void save({ action: "complete", id: t.id, done: true, timeZone })}
                style={{ color: palette[w.color] }}
              >
                {icon}
              </button>
            )}
            {preview ? (
              <span title={t.title}>{t.title}</span>
            ) : (
              <button type="button" title={t.title} onClick={() => go("tasks", t.id)}>
                {t.title}
              </button>
            )}
            {!!meta && (
              <small className={t.dueDate && t.dueDate < today ? "ac-warning" : undefined}>{meta}</small>
            )}
          </div>
        );
      })}
      {!list.length && <small>No matching open tasks.</small>}
      <ErrorLine error={error} />
      {!preview && (
        <button
          type="button"
          className="st-link"
          onClick={() => go("tasks", w.project ? "project:" + w.project : "")}
        >
          {w.project ? "Project tasks" : "View tasks"}
        </button>
      )}
    </div>
  );
}
