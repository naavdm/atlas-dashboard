
import * as React from "react";
import {
  Folder,
  ListChecks,
  Sun,
  Activity,
  ArrowLeft,
  CalendarDays,
  Check,
  Clock3,
  Plus,
  Search,
  StickyNote,
  Timer,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  columns,
  locationOf,
  widgetIds,
  widgets,
  type Widget,
  type Column,
  type Layout,
} from "./home-layout";

export const catalog: Record<Widget, [LucideIcon, string]> = {
  projects: [Folder, "Track releases and tasks, set milestones and link public GitHub repositories."],
  todos: [ListChecks, "Check off tasks, see upcoming due dates and track progress across projects."],
  custom: [Sun, "Start with a workday tracker. Edit CustomWidget.tsx in the source to make it your own."],
  quota: [Activity, "Track Codex and Claude Code limits and resets. Both providers are optional."],
  focus: [Timer, "Start a 15, 25 or 45 minute focus session. The timer keeps its place through reloads."],
  note: [StickyNote, "Keep a short note handy. It saves automatically in this browser for this workspace."],
  clock: [Clock3, "See the date and time in your device’s time zone, updated every minute."],
  deadline: [CalendarDays, "Choose a deadline and see how much time is left or how late it is."],
  year: [CalendarDays, "See how much of the year has passed and the current day number."],
};
const ordered = Object.keys(catalog) as Widget[];
const dials = { year: ["64%", "Day 234"], deadline: ["8d", "Launch"] };
function Preview({ id }: { id: Widget }) {
  if (id in dials) {
    const [main, label] = dials[id as keyof typeof dials];
    return (
      <div className="wl-dial">
        <strong>{main}</strong>
        {label}
      </div>
    );
  }
  switch (id) {
    case "focus":
      return (
        <>
          <strong>25:00</strong>
          <span className="wl-start">▷ &nbsp; Start</span>
        </>
      );
    case "projects":
      return <><strong>Nova CLI</strong><span>2 of 3 milestones · Example</span></>;
    case "todos":
      return <><strong>3 open</strong><span>Review changes · Today</span></>;
    case "custom":
      return <><strong>3h 25m</strong><span>Workday · Example</span></>;
    case "quota":
      return <><strong>78%</strong><span>Weekly remaining · Example</span></>;
    case "clock":
      return (
        <>
          <strong>10:24</strong>
          <span>Monday, September 7</span>
        </>
      );
    case "note":
      return (
        <div className="wl-paper">
          Ideas for next week
          <br />• Sketch the new layout
          <br />• Plan a weekend hike
        </div>
      );
  }
}

export function WidgetLibrary({
  layout,
  choose,
  back,
}: {
  layout: Layout;
  choose: (id: Widget, column: Column) => void;
  back: () => void;
}) {
  const [query, search] = React.useState("");
  const [filter, setFilter] = React.useState("All");
  const [selected, pick] = React.useState<Widget | null>(null);
  const [destination, setDestination] = React.useState<Column | null>(null);
  function reset() {
    pick(null);
    setDestination(null);
    if (list.current) list.current.scrollTop = 0;
  }
  const list = React.useRef<HTMLDivElement>(null);
  const available = (w: Widget) => layout.hidden.includes(w);
  const library = ordered;
  const matches = library.filter(
    (w) =>
      (filter === "All" || available(w) === (filter === "Available")) &&
      (widgets[w] + " " + catalog[w][1]).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const active = selected && matches.includes(selected) ? selected : matches[0];
  const visible = widgetIds.length - layout.hidden.length;
  const col = active && (destination || locationOf(layout, active));
  const Icon = active && catalog[active][0];
  return (
    <div className="wl-view">
      <header className="hl-header">
        <button
          type="button"
          className="hl-icon"
          autoFocus
          aria-label="Back to layout"
          title="Back to layout"
          onClick={back}
        >
          <ArrowLeft size={19} />
        </button>
        <div>
          <h2 id="wl-heading">Widget library</h2>
          <p>
            {library.length - visible} available · {visible} on Home
          </p>
        </div>
      </header>
      <div className="wl-body">
        <div className="wl-browser">
          <label className="wl-search">
            <Search size={16} />
            <input
              aria-label="Search widgets"
              placeholder="Search widgets"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                reset();
              }}
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  search("");
                  reset();
                }}
              >
                <X size={15} />
              </button>
            )}
          </label>
          <div className="hl-group">
            {["All", "Available", "On Home"].map((f) => (
              <button
                type="button"
                key={f}
                aria-pressed={filter === f}
                onClick={() => {
                  setFilter(f);
                  reset();
                }}
              >
                {f}
              </button>
            ))}
          </div>
          <div className="wl-list" ref={list} role="group" aria-label="Widgets">
            {matches.map((w) => {
              const ItemIcon = catalog[w][0];
              return (
                <button
                  type="button"
                  key={w}
                  aria-label={widgets[w]}
                  aria-pressed={active === w}
                  onClick={() => {
                    pick(w);
                    setDestination(null);
                  }}
                >
                  <ItemIcon size={17} />
                  {widgets[w]}
                  <span>
                    {available(w) ? (
                      "Available"
                    ) : (
                      <>
                        <Check size={13} /> On Home
                      </>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        {active ? (
          <div className="wl-detail">
            <div className="wl-preview" aria-hidden="true">
              <div>
                <h3>
                  <Icon size={15} />
                  {widgets[active]}
                </h3>
                <div className="wl-sample">
                  <Preview id={active} />
                </div>
              </div>
              <small>Sample preview</small>
            </div>
            <div className="wl-copy" aria-live="polite">
              <h2>{widgets[active]}</h2>
              <p>{catalog[active][1]}</p>
            </div>
            {available(active) ? (
              <div className="wl-placement">
                <h3>Column</h3>
                <div className="hl-group">
                  {columns.map((c) => (
                    <button key={c} type="button" aria-pressed={col === c} onClick={() => setDestination(c)}>
                      {c}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <p className="wl-present">
                <Check size={16} /> Already on Home · {col} column
              </p>
            )}
            <button type="button" className="hl-primary" onClick={() => choose(active, col)}>
              {available(active) ? (
                <>
                  <Plus size={17} /> Add to Home
                </>
              ) : (
                "Edit on Home"
              )}
            </button>
          </div>
        ) : (
          <div className="wl-empty" role="status">
            <Search size={26} />
            <h2>{!query && filter === "Available" ? "All widgets are on Home" : "No matching widgets"}</h2>
            <button
              type="button"
              onClick={() => {
                reset();
                search("");
                setFilter("All");
              }}
            >
              Show all widgets
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
