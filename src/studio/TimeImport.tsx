import { useMemo, useRef, useState } from "react";
import { calendarClock } from "../lib/zoned";
import {
  columns,
  decodeTime,
  readTimeTable,
  type TimeColumns,
  type TimeTable,
  type TimeUnit,
  type DateOrder,
} from "@shared/time-import";
import { effectiveTime, elapsedMinutes, elapsedMs } from "@shared/time-ledger";
import { counted } from "@shared/wording";
import { dateStamp, usePlanner, useTodoData } from "./state";
import { ErrorLine, Modal } from "./ui";
import { logged } from "./TimeSummary";
import { download } from "./analytics";

type Link = { name: string; id?: string; archived: boolean };
type Review = Awaited<ReturnType<typeof decodeTime>> & {
  revision: number;
  id: string;
  projects: Link[];
};

function labelOf(name: string, projects: Map<string, Link>) {
  if (!name) return "No project";
  const project = projects.get(name);
  if (!project) return name + " · label only";
  return name + (project.archived ? " · archived" : "");
}

function ProjectDestinations({
  groups,
  projects,
  choices,
  choose,
  filter,
  busy,
}: {
  groups: Map<string, number>;
  projects: Map<string, Link>;
  choices: Map<string, string>;
  choose: (next: Map<string, string>) => void;
  filter: string;
  busy: boolean;
}) {
  const [selected, select] = useState<string>();
  const destination = useRef<HTMLSelectElement>(null);
  const names = [...groups.keys()];
  const source =
    selected !== undefined && groups.has(selected)
      ? selected
      : (names.find((name) => !projects.has(name)) ?? names[0]);
  const target = choices.get(source);
  const options = [...projects.values()].filter((p) => !p.archived && p.name !== source);
  const suggested =
    !projects.has(source) &&
    target === undefined &&
    (options.find((p) => p.name.toLowerCase() === source.toLowerCase()) ?? projects.get(filter));
  const count = (name: string) => counted(groups.get(name)!, "entry", "entries");
  function apply(value?: string) {
    const next = new Map(choices);
    if (value === undefined) next.delete(source);
    else next.set(source, value);
    choose(next);
  }
  const unmatched = names.reduce(
    (n, name) => n + (projects.has(choices.get(name) ?? name) ? 0 : groups.get(name)!),
    0,
  );
  return (
    <div className="st-source-note">
      <strong>Project links</strong>
      <small>
        Exact names link automatically. Other labels stay in the time log.
        {filter && (
          <>
            {" "}
            This import can include work outside <strong>{filter}</strong>.
          </>
        )}
      </small>
      <div className="st-split">
        <label>
          CSV project
          <select
            aria-label="CSV project"
            value={source}
            disabled={busy}
            onChange={(e) => select(e.target.value)}
          >
            {names.map((name) => (
              <option key={name} value={name}>
                {name || "No label"} ({groups.get(name)})
              </option>
            ))}
          </select>
        </label>
        <label>
          Atlas project
          <select
            ref={destination}
            aria-label="Atlas project"
            value={target === undefined ? "keep" : "set:" + target}
            disabled={busy}
            onChange={(e) => apply(e.target.value === "keep" ? undefined : e.target.value.slice(4))}
          >
            <option value="keep">
              {source && !projects.has(source) ? "Keep label" : labelOf(source, projects)}
            </option>
            {source && <option value="set:">No project</option>}
            {options.map((p) => (
              <option key={p.name} value={"set:" + p.name}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="st-between">
        <small role="status" aria-atomic="true">
          {target !== undefined && (
            <>
              {source || "No label"} → {target || "No project"} · {count(source)}
              <br />
            </>
          )}
          {unmatched
            ? counted(unmatched, "entry", "entries") + " outside saved projects"
            : "All selected entries linked"}
        </small>
        {suggested && !suggested.archived && (
          <button
            type="button"
            className="st-link"
            disabled={busy}
            onClick={() => {
              apply(suggested.name);
              destination.current?.focus();
            }}
          >
            Use {suggested.name} for {count(source)}
          </button>
        )}
        {choices.size > 0 && (
          <button
            type="button"
            className="st-link"
            disabled={busy}
            onClick={() => {
              choose(new Map());
              destination.current?.focus();
            }}
          >
            Reset choices
          </button>
        )}
      </div>
    </div>
  );
}

export function TimeImport({
  close,
  filter = "",
  linked = false,
}: {
  close: () => void;
  filter?: string;
  linked?: boolean;
}) {
  const { data, busy, error, setError, save } = usePlanner();
  const todos = useTodoData(false);
  const [table, set] = useState<TimeTable>();
  const [preview, review] = useState<Review>();
  const [choices, choose] = useState(new Map<string, string>());
  const [reading, load] = useState(false);
  const [unit, units] = useState<TimeUnit>("minutes");
  const [order, dates] = useState<DateOrder>("iso");
  const [excluded, omit] = useState<Set<string>>(new Set());
  const [limit, more] = useState(10);
  async function parse(file: File) {
    load(true);
    setError("");
    review(undefined);
    set(undefined);
    try {
      if (file.size > 2_000_000) throw Error("Choose a CSV smaller than 2 MB.");
      const next = readTimeTable(await file.text());
      const duration = next.headers[next.mapping.duration] ?? "";
      units(/hours|decimal/i.test(duration) ? "hours" : /seconds/i.test(duration) ? "seconds" : "minutes");
      set(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the file.");
    } finally {
      load(false);
    }
  }
  async function inspect() {
    if (!table) return;
    load(true);
    setError("");
    omit(new Set());
    choose(new Map());
    more(10);
    try {
      const result = await decodeTime(
        table,
        calendarClock,
        new Set(data.time.map((r) => r.data.id)),
        unit,
        order,
      );
      const latest = await todos.refetch();
      if (!latest.data || latest.isError)
        throw Error("Could not check the saved projects. Reconnect to Atlas and review entries again.");
      const projects = (latest.data.projects ?? [])
        .map(({ name, id, archived }) => ({ name, id, archived: !!archived }))
        .sort((a, b) => a.name.localeCompare(b.name));
      review({ ...result, revision: data.revision, id: crypto.randomUUID(), projects });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the selected columns.");
    } finally {
      load(false);
    }
  }
  const projects = useMemo(() => new Map(preview?.projects.map((p) => [p.name, p])), [preview]);
  // Relabelling cannot affect overlap or the source ID used to skip duplicates.
  const { picked, groups, duration, timed, net } = useMemo(() => {
    const picked = preview?.entries.filter((r) => !excluded.has(r.id)) ?? [];
    const groups = new Map<string, number>();
    for (const { project } of picked) groups.set(project, (groups.get(project) ?? 0) + 1);
    const duration = elapsedMinutes(picked);
    const timed = picked.filter((e) => !!e.blocks).length;
    const total = (records: typeof data.time) => elapsedMinutes(effectiveTime(records));
    const net = picked.length
      ? total(data.time.concat(picked.map((data) => ({ created: data.at, modified: data.at, data })))) -
        total(data.time)
      : 0;
    return { picked, groups, duration, timed, net };
  }, [preview, excluded, data.time]);
  async function submit() {
    if (!preview || !picked.length || busy) return;
    const entries = picked.map((row) => ({ ...row, project: choices.get(row.project) ?? row.project }));
    const destinations = new Set(entries.map((r) => r.project));
    const projectChecks = preview.projects.filter((p) => destinations.has(p.name));
    if (await save({ action: "timeImport", id: preview.id, entries, projectChecks }, preview.revision))
      close();
  }
  return (
    <Modal title="Import work time" busy={busy || reading} close={close} wide>
      <div className="st-stack">
        {!preview ? (
          <>
            <label>
              Time CSV
              <input
                type="file"
                accept=".csv,text/csv"
                disabled={reading}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void parse(file);
                }}
              />
            </label>
            <div className="st-between">
              <small>Up to 500 entries. Atlas reads selected columns locally.</small>
              <button
                type="button"
                className="st-link"
                onClick={() =>
                  download(
                    "atlas-time.csv",
                    "Activity,Project,Category,Start date,Start time,Duration\r\n",
                    "text/csv",
                  )
                }
              >
                Download headings
              </button>
            </div>
            {table && (
              <>
                <div className="st-split">
                  {(Object.keys(columns) as (keyof TimeColumns)[]).map((k) => (
                    <label key={k}>
                      {columns[k]}
                      <select
                        aria-label={"Map " + columns[k]}
                        value={table.mapping[k]}
                        disabled={reading}
                        onChange={(e) =>
                          set({ ...table, mapping: { ...table.mapping, [k]: +e.target.value } })
                        }
                      >
                        <option value="-1">Skip</option>
                        {table.headers.map((h, i) => (
                          <option value={i} key={i}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                  <label>
                    Date format
                    <select
                      value={order}
                      disabled={reading}
                      onChange={(e) => dates(e.target.value as DateOrder)}
                    >
                      <option value="iso">YYYY-MM-DD</option>
                      <option value="dmy">DD/MM/YYYY</option>
                      <option value="mdy">MM/DD/YYYY</option>
                    </select>
                  </label>
                  <label>
                    Numeric duration
                    <select
                      value={unit}
                      disabled={reading}
                      onChange={(e) => units(e.target.value as TimeUnit)}
                    >
                      <option value="minutes">Minutes</option>
                      <option value="seconds">Seconds</option>
                      <option value="hours">Hours</option>
                    </select>
                  </label>
                </div>
                <small>
                  Use an activity, start date and duration, or map start and end timestamps. HH:MM:SS
                  durations are recognized. Local times use {calendarClock.zone}.
                </small>
                <button className="st-btn primary" disabled={reading} onClick={() => void inspect()}>
                  {reading ? "Checking…" : "Review entries"}
                </button>
              </>
            )}
          </>
        ) : (
          <>
            <div className="st-between">
              <strong>
                {counted(picked.length, "entry", "entries")} selected · {logged(duration)}
              </strong>
              <button
                type="button"
                className="st-link"
                disabled={busy}
                onClick={() => {
                  review(undefined);
                  setError("");
                }}
              >
                Change columns
              </button>
            </div>
            {preview.duplicates > 0 && (
              <small>{counted(preview.duplicates, "duplicate")} skipped. Identical values count once.</small>
            )}
            {picked.length > 0 && (
              <small>
                Net change · {logged(net)} after overlap checks. {picked.length - timed} duration-only entries
                cannot be checked. Confirm human work only. Your original file stays on this device.
                {linked && " Imports do not inherit task, routine or goal links."}
              </small>
            )}
            {picked.length > 0 && (projects.size > 0 || [...groups.keys()].some(Boolean)) && (
              <ProjectDestinations
                groups={groups}
                projects={projects}
                choices={choices}
                choose={choose}
                filter={filter}
                busy={busy}
              />
            )}
            <div>
              {preview.entries.slice(0, limit).map((r) => (
                <label className="st-row st-check" key={r.id}>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={!excluded.has(r.id)}
                    onChange={(e) => {
                      const next = new Set(excluded);
                      if (e.target.checked) next.delete(r.id);
                      else next.add(r.id);
                      omit(next);
                    }}
                  />
                  <span className="st-source-note grow">
                    <strong>{r.title}</strong>
                    <small>
                      {[
                        choices.has(r.project)
                          ? (r.project || "No label") + " → " + labelOf(choices.get(r.project)!, projects)
                          : labelOf(r.project, projects),
                        r.category,
                        r.blocks ? dateStamp(r.at) : calendarClock.day(r.at) + " · duration only",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </span>
                  <small>{logged(elapsedMs(r) / 60000)}</small>
                </label>
              ))}
              {preview.entries.length > limit && (
                <button className="st-link" onClick={() => more((n) => n + 25)}>
                  Show more · {preview.entries.length - limit} left
                </button>
              )}
            </div>
            <button
              className="st-btn primary"
              disabled={!picked.length || busy}
              onClick={() => void submit()}
            >
              Import selected time
            </button>
          </>
        )}
        <ErrorLine error={error} />
      </div>
    </Modal>
  );
}
