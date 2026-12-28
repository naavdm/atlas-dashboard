import * as React from "react";
import {
  PersonStanding,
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
  LayoutGrid,
  Code2,
  BrainCircuit,
  HeartPulse,
  PanelsTopLeft,
  Monitor,
  ChevronRight,
  ArrowUpRight,
  type LucideIcon,
} from "lucide-react";
import { columns, locationOf, visible, widgets, type Widget, type Column, type Layout } from "./home-layout";

import { categories, directory, searchLibrary, type Visual } from "./library-index";
import { WidgetArt } from "./WidgetArt";
import { usePlannerData, useStudio } from "../../studio/state";
import { charts, signals, type Design } from "@shared/designer";
import { cardMap, cards } from "@shared/cards";
import { cardIcons } from "../../studio/icons";
export const catalog: Record<Widget, [LucideIcon, string]> = {
  ...cardMap((id) => [cardIcons[id], cards[id].description] as [LucideIcon, string]),
  calendar: [CalendarDays, "See upcoming events from Google Calendar, Outlook and iCalendar links or files."],
  twin: [PersonStanding, "Pair a holographic figure with your own sleep, recovery and activity metrics."],
  projects: [Folder, "Track releases and tasks, set milestones and link public GitHub repositories."],
  todos: [ListChecks, "Check off tasks, see upcoming due dates and track progress across projects."],
  custom: [Sun, "Start with a workday tracker. Edit CustomWidget.tsx in the source to make it your own."],
  quota: [Activity, "Track Codex and Claude Code limits and resets. Both providers are optional."],
  focus: [Timer, "Start a 15, 25 or 45 minute focus session. The timer keeps its place through reloads."],
  note: [StickyNote, "Keep a short note handy. It saves automatically locally for this workspace."],
  clock: [Clock3, "See the date and time in your chosen time zone, updated every minute."],
  deadline: [CalendarDays, "Choose a deadline and see how much time is left or how late it is."],
  year: [CalendarDays, "See how much of the year has passed and the current day number."],
};
const groups = ["All widgets", ...categories] as const;
type Group = (typeof groups)[number];
const groupIcon: Record<Group, LucideIcon> = {
  "All widgets": LayoutGrid,
  Planning: ListChecks,
  "Focus & time": Timer,
  "Projects & code": Code2,
  "AI & agents": BrainCircuit,
  "System & cloud": Monitor,
  Personal: HeartPulse,
  Custom: PanelsTopLeft,
};
const filters = ["All", "Available", "On Home"] as const;
type Filter = (typeof filters)[number];
const chartVisual: Record<Design["chart"], Visual> = {
  bar: "bars",
  line: "line",
  ring: "ring",
  heat: "heat",
  table: "timeline",
  meter: "meters",
  signal: "status",
  number: "meters",
};

type Props = {
  layout: Layout;
  choose: (id: Widget, column: Column, index?: number) => void;
  back: () => void;
};

export function WidgetLibrary({ layout, choose, back }: Props) {
  const { masked, timeZone, now } = useStudio();
  const planner = usePlannerData(!masked);
  const [query, search] = React.useState("");
  const [filter, setFilter] = React.useState<Filter>("All");
  const [group, setGroup] = React.useState<Group>("All widgets");
  const [active, pick] = React.useState<Widget | null>(null);
  const input = React.useRef<HTMLInputElement>(null);
  const gallery = React.useRef<HTMLDivElement>(null);
  const lastScroll = React.useRef({ top: 0, width: 0 });
  const returnTo = React.useRef<HTMLElement | null>(null);
  const clock = React.useMemo(
    () => new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" }).format(now),
    [timeZone, now],
  );
  const { names, designs } = React.useMemo(() => {
    const names: Record<Widget, string> = { ...widgets };
    const designs: Partial<Record<Widget, Design>> = {};
    if (!masked)
      for (const { data } of planner.data?.widgets ?? []) {
        names[data.slot] = data.title;
        designs[data.slot] = data;
      }
    return { names, designs };
  }, [masked, planner.data?.widgets]);
  const description = (w: Widget) => {
    const design = designs[w];
    return design ? [widgets[w], signals[design.source], charts[design.chart]].join(" · ") : catalog[w][1];
  };
  const available = (w: Widget) => layout.hidden.includes(w);
  const results = searchLibrary(query, names, description);
  const byGroup = (w: Widget, name: Group) => name === "All widgets" || directory[w][0] === name;
  const byFilter = (w: Widget, f: Filter) => f === "All" || available(w) === (f === "Available");
  const matches = results.filter((w) => byGroup(w, group) && byFilter(w, filter));
  const count = (name: Group, f: Filter) => results.filter((w) => byGroup(w, name) && byFilter(w, f)).length;
  function art(w: Widget) {
    const design = designs[w];
    const visual = design
      ? design.source === "checklist"
        ? "tasks"
        : design.source === "countdown"
          ? "ring"
          : chartVisual[design.chart]
      : directory[w][1];
    return <WidgetArt id={w} visual={visual} icon={catalog[w][0]} clock={visual === "clock" ? clock : ""} />;
  }
  React.useEffect(() => {
    // Don't open a software keyboard just to browse on a phone.
    if (window.matchMedia("(pointer:fine)").matches) input.current?.focus({ preventScroll: true });
  }, []);
  function top() {
    if (gallery.current) gallery.current.scrollTop = 0;
  }
  function show(w: Widget, trigger: HTMLElement) {
    const grid = gallery.current;
    if (grid) lastScroll.current = { top: grid.scrollTop, width: grid.clientWidth };
    returnTo.current = trigger;
    pick(w);
  }
  function leave() {
    if (!active) return back();
    pick(null);
    requestAnimationFrame(() => {
      // WebKit can lose part of the scroll offset when unhiding a grid.
      const grid = gallery.current;
      const target = returnTo.current?.isConnected ? returnTo.current : input.current;
      if (!grid || !target) return;
      const reflowed = grid.clientWidth !== lastScroll.current.width;
      if (!reflowed) grid.scrollTop = lastScroll.current.top;
      target.focus({ preventScroll: true });
      if (reflowed && grid.contains(target))
        target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    });
  }
  function clear() {
    search("");
    top();
    input.current?.focus();
  }
  return (
    <div
      className="wl-view"
      onKeyDown={(e) => {
        if (e.key === "Escape" && (active || query)) {
          e.preventDefault();
          e.stopPropagation();
          if (active) leave();
          else clear();
        } else if (!active && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
          e.preventDefault();
          input.current?.select();
        }
      }}
    >
      <header className="wl-head">
        <button
          type="button"
          className="wl-back"
          title={active ? "Back to widgets" : "Back to layout"}
          aria-label={active ? "Back to widgets" : "Back to layout"}
          onClick={leave}
        >
          <ArrowLeft size={18} />
        </button>
        <h2 id="wl-heading">Widget library</h2>
        {!active && (
          <>
            <div className="wl-search">
              <Search size={17} aria-hidden />
              <input
                ref={input}
                type="text"
                inputMode="search"
                autoComplete="off"
                spellCheck={false}
                aria-label="Search widgets"
                placeholder="Search widgets"
                value={query}
                onChange={(e) => {
                  search(e.target.value);
                  top();
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || !matches.length) return;
                  if (e.key === "Enter") {
                    e.preventDefault();
                    show(matches[0], e.currentTarget);
                  }
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    gallery.current?.querySelector<HTMLButtonElement>(".wl-tile")?.focus();
                  }
                }}
              />
              {query && (
                <button type="button" aria-label="Clear search" onClick={clear}>
                  <X size={15} />
                </button>
              )}
            </div>
            <div className="wl-filters" role="group" aria-label="Widget availability">
              {filters.map((f) => (
                <button
                  type="button"
                  key={f}
                  aria-pressed={filter === f}
                  onClick={() => {
                    setFilter(f);
                    top();
                  }}
                >
                  {f}
                </button>
              ))}
            </div>
          </>
        )}
      </header>
      <div className="wl-browser" hidden={!!active}>
        <div className="wl-categories" role="group" aria-label="Categories">
          {groups.map((name) => {
            const Icon = groupIcon[name];
            return (
              <button
                type="button"
                key={name}
                aria-label={name}
                aria-pressed={group === name}
                onClick={() => {
                  setGroup(name);
                  top();
                }}
              >
                <Icon size={17} aria-hidden />
                {name}
                <span aria-hidden>{count(name, filter)}</span>
              </button>
            );
          })}
        </div>
        <div className="wl-content">
          <div className="wl-caption">
            <strong role="status" aria-atomic="true">
              {matches.length} {matches.length === 1 ? "widget" : "widgets"}
            </strong>
            <span>Layout previews</span>
            <select
              aria-label="Widget category"
              value={group}
              onChange={(e) => {
                setGroup(e.target.value as Group);
                top();
              }}
            >
              {groups.map((name) => (
                <option key={name} value={name}>
                  {name} ({count(name, filter)})
                </option>
              ))}
            </select>
          </div>
          <div className="wl-gallery" ref={gallery} role="group" aria-label="Widgets">
            {matches.map((w) => {
              const Icon = catalog[w][0];
              const onHome = !available(w);
              const col = locationOf(layout, w);
              const action = onHome ? "Go to " + names[w] : "Add " + names[w] + " to Home";
              return (
                <div key={w} className="wl-card" data-group={directory[w][0]} data-widget-key={w}>
                  <button
                    className="wl-tile"
                    type="button"
                    aria-label={names[w]}
                    aria-description={description(w)}
                    onClick={(e) => show(w, e.currentTarget)}
                  >
                    <span className="wl-picture">{art(w)}</span>
                    <span className="wl-name">
                      <Icon size={16} aria-hidden />
                      <strong>{names[w]}</strong>
                    </span>
                    <span className="wl-meta">
                      {onHome ? (
                        <>
                          <Check size={13} />
                          On Home
                        </>
                      ) : (
                        directory[w][0]
                      )}
                    </span>
                  </button>
                  <button
                    className="wl-quick"
                    type="button"
                    data-present={onHome}
                    aria-label={action}
                    title={action + " · " + col + " column"}
                    onClick={() => choose(w, col)}
                  >
                    {onHome ? <ArrowUpRight size={17} /> : <Plus size={19} />}
                  </button>
                </div>
              );
            })}
            {!matches.length && (
              <div className="wl-empty">
                <Search size={26} aria-hidden />
                <strong>
                  {!query && filter === "Available" && !layout.hidden.length
                    ? "All widgets are on Home"
                    : "No matching widgets"}
                </strong>
                <button
                  type="button"
                  onClick={() => {
                    setFilter("All");
                    setGroup("All widgets");
                    clear();
                  }}
                >
                  Show all widgets
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      {active && (
        <Details id={active} layout={layout} choose={choose} names={names} description={description(active)}>
          {art(active)}
        </Details>
      )}
    </div>
  );
}

function Details({
  id,
  layout,
  choose,
  names,
  description,
  children,
}: Pick<Props, "layout" | "choose"> & {
  id: Widget;
  names: Record<Widget, string>;
  description: string;
  children: React.ReactNode;
}) {
  const title = names[id];
  const home = locationOf(layout, id);
  const [column, select] = React.useState(home);
  const [index, position] = React.useState<number>();
  const onHome = !layout.hidden.includes(id);
  const lane = visible(layout, column);
  const saved = layout.lanes[home]
    .slice(0, layout.lanes[home].indexOf(id))
    .filter((w) => !layout.hidden.includes(w)).length;
  const target = index ?? (column === home ? saved : lane.length);
  const heading = React.useRef<HTMLHeadingElement>(null);
  React.useLayoutEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const Icon = catalog[id][0];
  return (
    <section className="wl-detail" data-group={directory[id][0]}>
      <div className="wl-stage">
        <div className="wl-model">
          <strong>
            <Icon size={17} />
            {title}
          </strong>
          {children}
        </div>
        <span>Layout preview</span>
      </div>
      <div className="wl-info">
        <span className="wl-kicker">{directory[id][0]}</span>
        <h2 tabIndex={-1} ref={heading}>
          {title}
        </h2>
        <p>{description}</p>
        {onHome ? (
          <p className="wl-present">
            <Check size={16} />
            On Home · {home} column
          </p>
        ) : (
          <>
            <h3>Column</h3>
            <div className="wl-placement" role="group" aria-label="Column">
              {columns.map((c) => (
                <button
                  type="button"
                  key={c}
                  aria-pressed={column === c}
                  onClick={() => {
                    select(c);
                    position(undefined);
                  }}
                >
                  <span aria-hidden>
                    {columns.map((other) => (
                      <i key={other} data-fill={c === other} />
                    ))}
                  </span>
                  {c}
                </button>
              ))}
            </div>
            <label className="wl-position">
              Position
              <select value={target} onChange={(e) => position(Number(e.target.value))}>
                <option value={0}>Top of column</option>
                {lane.map((w, i) => (
                  <option key={w} value={i + 1}>
                    After {names[w]}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <button type="button" className="wl-choose hl-primary" onClick={() => choose(id, column, index)}>
          {onHome ? (
            <>
              Edit on Home
              <ChevronRight size={17} />
            </>
          ) : (
            <>
              <Plus size={17} />
              Add to Home
            </>
          )}
        </button>
      </div>
    </section>
  );
}
