import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown, Search } from "lucide-react";
import { workspaceRequest } from "./device-client";
import {
  groupName,
  taskGroups,
  type TaskGroup,
  type TaskPage,
  type TaskPanelRequest,
  type TaskFilter,
  type TaskRow,
} from "./project-tasks";

type Props = {
  project: string;
  name: string;
  zone: string;
  path: string;
  request?: TaskPanelRequest;
  openTask?: () => void;
};
type Search = { filter: TaskFilter; data?: TaskPage; revision?: number };
const initial: TaskFilter = { query: "", group: "open", page: 1 };
function taskNote(t: TaskRow) {
  if (t.completed) return "Completed " + t.completed.slice(0, 10) + " UTC";
  return [
    t.priority !== "normal" && t.priority + " priority",
    t.due && (t.late ? "Overdue · " : "Due ") + t.due,
    t.planned && "Planned " + t.planned,
    t.minutes && t.minutes + " min",
  ]
    .filter(Boolean)
    .join(" · ");
}
function Row({ row: t, openTask, caution }: { row: TaskRow; openTask?: () => void; caution: boolean }) {
  const first = t.first;
  return (
    <article>
      <div className="aa-task-head">
        <strong>{t.title}</strong>
        <small data-wait={t.waiting || t.late || t.unresolved > 0}>{t.state}</small>
      </div>
      {!!taskNote(t) && <small>{taskNote(t)}</small>}
      {t.waiting && <p>Marked waiting. Confirm the hold before proceeding.</p>}
      {!!t.unresolved && (
        <div className="aa-task-path">
          {!!t.path.length && (
            <p>
              Depends on <b>{t.path.join(" → ")}</b>
            </p>
          )}
          {t.unresolved > 1 && (
            <p>
              {t.unresolved} unfinished or unverified links
              {t.direct.length ? " · " + t.direct.join(", ") : ""}
            </p>
          )}
          {!!t.outside && <p>Another project has an unfinished prerequisite.</p>}
          {!!t.missing && <p>A task link is missing. Review it in the tracker.</p>}
          {t.uncertain && <p>No available first step confirmed in this project.</p>}
          {first && (
            <p>
              {caution || first.planned ? "Check first" : "Start with"} <b>{first.title}</b>
              {first.planned && " · Planned " + first.planned}
            </p>
          )}
        </div>
      )}
      {openTask && (
        <div className="aa-row">
          {first && (
            <a href={"#tasks/" + first.id} onClick={openTask} aria-label={"Open first step · " + first.title}>
              First step <ArrowUpRight />
            </a>
          )}
          <a href={"#tasks/" + t.id} onClick={openTask} aria-label={"Open task · " + t.title}>
            Open task <ArrowUpRight />
          </a>
        </div>
      )}
    </article>
  );
}
export function TaskSearchPanel({ project, name, zone, path, request, openTask }: Props) {
  const panel = useRef<HTMLDetailsElement>(null);
  const requestedOpen = useRef(false);
  const [query, type] = useState(""),
    [group, select] = useState<TaskGroup>("open");
  const [search, show] = useState<Search>();
  const [error, warn] = useState("");
  const [data, set] = useState<TaskPage>();
  function start(next?: Search) {
    show(next);
    set(next?.data);
    warn("");
  }
  useEffect(() => {
    if (!request || request.project !== project || request.name !== name || !panel.current) return;
    const element = panel.current;
    // A native toggle can arrive before React has committed the selected
    // filter. Never replace a spoken result with a second, unfiltered read.
    if (!element.open) {
      requestedOpen.current = true;
      element.open = true;
    }
    if (!request.data) element.querySelector("summary")?.focus({ preventScroll: true });
    type(request.filter.query);
    select(request.filter.group);
    start({ filter: request.filter, data: request.data });
    const frame = requestAnimationFrame(() => element.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [request, project, name]);
  useEffect(() => {
    if (!search || search.data) return;
    let active = true;
    workspaceRequest<TaskPage>(path + "/project-tasks", "POST", {
      ...search.filter,
      project,
      name,
      zone,
      revision: search.revision,
    })
      .then((d) => {
        if (active) set(d);
      })
      .catch((e) => {
        if (active) warn(e instanceof Error ? e.message : "Check the tracker and try again.");
      });
    return () => {
      active = false;
    };
  }, [search, project, name, zone, path]);
  useEffect(() => {
    if (!data || !panel.current?.open || window.innerHeight > 720) return;
    const element = panel.current.querySelector("article");
    if (!element) return;
    const frame = requestAnimationFrame(() => element.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [data]);
  const view = search?.filter;
  function page(number: number) {
    if (!data || !view) return;
    start({ filter: { ...view, page: number }, revision: data.revision });
    panel.current?.scrollIntoView({ block: "start" });
  }
  return (
    <details
      ref={panel}
      className="aa-project-tasks"
      onToggle={(e) => {
        const requested = requestedOpen.current;
        requestedOpen.current = false;
        if (!e.currentTarget.open) {
          start();
          type("");
          select("open");
        } else if (!requested && !search) start({ filter: initial });
      }}
    >
      <summary>
        <Search />
        Project tasks
        <ChevronDown />
      </summary>
      <div className="aa-task-list">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            start({ filter: { query: query.trim(), group, page: 1 } });
          }}
        >
          <input
            type="search"
            aria-label="Task title keywords"
            value={query}
            placeholder="Search task titles"
            maxLength={160}
            onChange={(e) => type(e.target.value)}
          />
          <div className="aa-row">
            <select
              aria-label="Task status"
              value={group}
              onChange={(e) => select(e.target.value as TaskGroup)}
            >
              {taskGroups.map((k) => (
                <option key={k} value={k}>
                  {groupName[k]}
                  {data ? " · " + data.counts[k] : ""}
                </option>
              ))}
            </select>
            <button type="submit">{error ? "Search again" : "Search tasks"}</button>
          </div>
        </form>
        {error ? (
          <p role="alert">{error}</p>
        ) : !data ? (
          <p role="status">Checking tasks…</p>
        ) : (
          <>
            <div role="status">
              <b>
                {data.total} {data.total === 1 ? "match" : "matches"} · {groupName[data.group]}
                {view?.query ? " · “" + view.query + "”" : ""}
              </b>
              <small>
                {data.name} · Checked{" "}
                {new Date(data.at).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZone: data.zone,
                })}{" "}
                · {data.zone}
              </small>
            </div>
            {data.caution && <p className="aa-task-caution">{data.caution}</p>}
            {!data.total && <p>Try fewer words or choose All to include completed tasks.</p>}
            {data.rows.map((t) => (
              <Row key={t.id} row={t} openTask={openTask} caution={!!data.caution} />
            ))}
            {(data.more || data.page > 1) && (
              <div className="aa-row">
                <button type="button" disabled={data.page === 1} onClick={() => page(data.page - 1)}>
                  Previous
                </button>
                <small>Page {data.page}</small>
                <button type="button" disabled={!data.more} onClick={() => page(data.page + 1)}>
                  Next page
                </button>
              </div>
            )}
            <small>From local Tasks. Search again to check for changes.</small>
          </>
        )}
      </div>
    </details>
  );
}
