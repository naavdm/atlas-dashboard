import { PasteTasks } from "./PasteTasks";
import { jumpToSetting } from "./sections";
import { searchIndex, searchEntries, scopes, type SearchScope, type ActionId, type Capture } from "./search";
import { useSources } from "./connections";
import { GoalCapture } from "./GoalCapture";
import { useMemo, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Command,
  Home,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings2,
  X,
  Sparkles,
  Sunrise,
  ArchiveRestore,
  ListPlus,
  NotebookPen,
  FileInput,
  ClipboardList,
  GitBranch,
  CalendarPlus,
  type LucideIcon,
} from "lucide-react";
import { go, useDeadlines, usePlannerData, useStudio, useTodoData } from "./state";
import { Briefing } from "./Briefing";
import { Modal } from "./ui";
import { FocusTimer } from "../components/home/UtilityWidgets";
import { storageKey } from "../components/home/home-layout";
import { TaskEdit } from "./TaskEdit";
import { RecordEdit } from "./NotesPage";
import { TasksPage } from "./TasksPage";
import { ListTodo } from "lucide-react";
import { CalendarPage } from "./CalendarPage";
import { CalendarDays } from "lucide-react";
import { ProjectsPage } from "./ProjectsPage";
import { Folder } from "lucide-react";
import { RoutinesPage } from "./RoutinesPage";
import { Repeat2 } from "lucide-react";
import { GoalsPage } from "./GoalsPage";
import { Target } from "lucide-react";
import { NotesPage } from "./NotesPage";
import { FileText } from "lucide-react";
import { TimePage } from "./TimePage";
import { Clock3 } from "lucide-react";
import { IntegrationPage } from "./IntegrationPage";
import { PlugZap } from "lucide-react";
import { UsagePage } from "./UsagePage";
import { ChartNoAxesCombined } from "lucide-react";
import { AgentsPage } from "./AgentsPage";
import { Bot } from "lucide-react";
import { AutomationsPage } from "./AutomationsPage";
import { Cpu } from "lucide-react";
import { ActivityPage } from "./ActivityPage";
import { Activity } from "lucide-react";
import { InsightsPage } from "./InsightsPage";
import { Lightbulb } from "lucide-react";
import { PersonalPage } from "./PersonalPage";
import { HeartPulse } from "lucide-react";
import { BuilderPage } from "./Builder";
import { PanelsTopLeft } from "lucide-react";
import { SettingsPage } from "./SettingsPage";

export type RouteProps = { detail: string };
type Entry = {
  id: string;
  title: string;
  icon: LucideIcon;
  screen?: ComponentType<RouteProps>;
  group?: string;
};
export const pages: Entry[] = [
  { id: "home", title: "Home", icon: Home },
  { id: "tasks", title: "Tasks", icon: ListTodo, screen: TasksPage, group: "Workspace" },
  { id: "routines", title: "Routines", icon: Repeat2, screen: RoutinesPage, group: "Workspace" },
  { id: "calendar", title: "Calendar", icon: CalendarDays, screen: CalendarPage, group: "Workspace" },
  { id: "projects", title: "Projects", icon: Folder, screen: ProjectsPage, group: "Workspace" },
  { id: "goals", title: "Goals", icon: Target, screen: GoalsPage, group: "Workspace" },
  { id: "notes", title: "Notes", icon: FileText, screen: NotesPage, group: "Workspace" },
  { id: "time", title: "Time", icon: Clock3, screen: TimePage, group: "Workspace" },
  { id: "personal", title: "Personal", icon: HeartPulse, screen: PersonalPage, group: "Workspace" },
  { id: "usage", title: "AI Usage", icon: ChartNoAxesCombined, screen: UsagePage, group: "Intelligence" },
  { id: "agents", title: "Agents", icon: Bot, screen: AgentsPage, group: "Intelligence" },
  { id: "automations", title: "Automations", icon: Cpu, screen: AutomationsPage, group: "Intelligence" },
  { id: "activity", title: "Activity", icon: Activity, screen: ActivityPage, group: "Intelligence" },
  { id: "insights", title: "Insights", icon: Lightbulb, screen: InsightsPage, group: "Intelligence" },
  { id: "widgets", title: "Widget builder", icon: PanelsTopLeft, screen: BuilderPage, group: "System" },
  { id: "integrations", title: "Integrations", icon: PlugZap, screen: IntegrationPage, group: "System" },
  { id: "settings", title: "Settings", icon: Settings2, screen: SettingsPage, group: "System" },
];
function ordered(order: string[]) {
  const rank = (e: Entry) => (order.includes(e.id) ? order.indexOf(e.id) : pages.length);
  return pages
    .map((p) => p.group ?? "")
    .filter((g, i, all) => all.indexOf(g) === i)
    .flatMap((group) => pages.filter((p) => (p.group ?? "") === group).sort((a, b) => rank(a) - rank(b)));
}
export function Organize() {
  const { prefs, configure } = useStudio();
  const list = ordered(prefs.order);
  const [notice, announce] = useState("");
  const moving = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const arrow = moving.current;
    if (!arrow) return;
    moving.current = null;
    // At a group boundary the arrow just used is now disabled. Keep
    // keyboard focus on the same row instead of losing it to the page.
    const target = arrow.disabled ? arrow.parentElement?.querySelector("button:enabled") : arrow;
    if (target instanceof HTMLButtonElement) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest" });
    }
  }, [prefs.order]);
  const move = (i: number, d: number, trigger?: HTMLButtonElement) => {
    const order = list.map((p) => p.id);
    [order[i], order[i + d]] = [order[i + d], order[i]];
    moving.current = trigger ?? null;
    announce(list[i].title + (d < 0 ? " moved before " : " moved after ") + list[i + d].title + ".");
    configure({ order });
  };
  return (
    <div>
      <span className="sr-only" role="status">
        {notice}
      </span>
      {list.map(
        (p, i) =>
          !["settings", "home"].includes(p.id) && (
            <div key={p.id} className="st-row">
              <label className="st-check grow">
                <input
                  type="checkbox"
                  checked={!prefs.hidden.includes(p.id)}
                  onChange={(e) =>
                    configure({
                      hidden: e.target.checked
                        ? prefs.hidden.filter((id) => id !== p.id)
                        : [...prefs.hidden, p.id],
                    })
                  }
                />
                <p.icon size={16} />
                {p.title}
              </label>
              <button
                className="st-icon"
                aria-label={"Move " + p.title + " up"}
                disabled={list[i - 1]?.group !== p.group}
                onClick={(e) => move(i, -1, e.detail === 0 ? e.currentTarget : undefined)}
              >
                <ArrowUp size={16} />
              </button>
              <button
                className="st-icon"
                aria-label={"Move " + p.title + " down"}
                disabled={list[i + 1]?.group !== p.group || list[i + 1]?.id === "settings"}
                onClick={(e) => move(i, 1, e.detail === 0 ? e.currentTarget : undefined)}
              >
                <ArrowDown size={16} />
              </button>
            </div>
          ),
      )}
    </div>
  );
}

export function Sidebar({
  current,
  drawer,
  expanded,
  close,
  toggle,
}: {
  current: string;
  drawer: boolean;
  expanded: boolean;
  close: () => void;
  toggle: () => void;
}) {
  const { prefs } = useStudio();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!drawer || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [drawer]);
  const list = ordered(prefs.order).filter(
    (p) => ["home", "settings"].includes(p.id) || !prefs.hidden.includes(p.id),
  );
  const content = (
    <nav className="st-nav" aria-label="Workspace" data-expanded={expanded || drawer}>
      <div className="st-navlinks">
        {list.map(({ id, title, icon: Icon, group }, i) => (
          <div
            key={id}
            className="st-navitem"
            data-bottom={group === "System" && list[i - 1]?.group !== group}
          >
            {!!group && list[i - 1]?.group !== group && (
              <div className="st-section">
                <span>{group}</span>
              </div>
            )}
            <a
              href={"#" + id}
              aria-label={title}
              aria-current={current === id ? "page" : undefined}
              onClick={close}
              title={title}
            >
              <Icon size={18} strokeWidth={1.7} />
              <span>{title}</span>
            </a>
          </div>
        ))}
      </div>
      {!drawer && (
        <button
          className="st-collapse"
          onClick={toggle}
          title={expanded ? "Collapse sidebar" : "Expand sidebar"}
          aria-label={expanded ? "Collapse sidebar" : "Expand sidebar"}
        >
          {expanded ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
          <span>Collapse</span>
        </button>
      )}
    </nav>
  );
  return drawer ? (
    <dialog
      ref={ref}
      className="st-drawer"
      aria-label="Navigation"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <header role="presentation">
        <img src="/atlas/brand/atlas-wordmark.svg" alt="Atlas" width="100" />
        <button className="st-icon" aria-label="Close navigation" onClick={close}>
          <X size={18} />
        </button>
      </header>
      {content}
    </dialog>
  ) : (
    content
  );
}
const actionIcons: Record<ActionId, LucideIcon> = {
  day: Sunrise,
  task: ListPlus,
  note: NotebookPen,
  event: CalendarPlus,
  progress: Target,
  focus: Clock3,
  briefing: Lightbulb,
  assistant: Sparkles,
  guided: Settings2,
  quota: ChartNoAxesCombined,
  calendar: CalendarDays,
  project: GitBranch,
  paste: ClipboardList,
  files: FileInput,
  recovery: ArchiveRestore,
};
const pageSize = 40;
const routes = {
  files: ["tasks", "files"],
  event: ["calendar", "new"],
  calendar: ["integrations", "calendar"],
  quota: ["integrations", "quota"],
  project: ["projects", "import/repository"],
  recovery: ["settings", "backups"],
} as const;
export function Palette({
  close,
  initial,
  planDay,
}: {
  close: () => void;
  initial?: "task" | "note";
  planDay: () => void;
}) {
  const [q, set] = useState("");
  const [scope, choose] = useState<SearchScope>("all");
  const [active, select] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const { workspace, openSetup } = useStudio();
  const [capture, enter] = useState<Capture | undefined>(initial);
  const todos = useTodoData();
  const planner = usePlannerData();
  const sources = useSources();
  const deadlines = useDeadlines();
  const unavailable = [todos, planner, sources, deadlines].filter((r) => r.isError);
  const loading = [todos, planner, sources, deadlines].some((r) => r.isPending);
  const index = useMemo(
    () => searchIndex(pages, todos.data, planner.data, sources.data, deadlines.data),
    [todos.data, planner.data, sources.data, deadlines.data],
  );
  const { rows, scope: shown, draft } = useMemo(() => searchEntries(index, q, scope), [index, q, scope]);
  const position = Math.min(active, rows.length - 1);
  const offset = Math.max(0, Math.floor(position / pageSize) * pageSize);
  const cursor = position - offset;
  const results = rows.slice(offset, offset + pageSize);
  const blocked = (action: string) =>
    action === "task" ? !todos.data : ["note", "progress"].includes(action) && !planner.data;
  const navigate = (id: string, detail: string) => {
    close();
    go(id, detail);
    if (id === "settings" && detail) requestAnimationFrame(() => jumpToSetting(detail));
  };
  const run = (action: ActionId) => {
    if (blocked(action)) return;
    if (
      action === "task" ||
      action === "paste" ||
      action === "note" ||
      action === "focus" ||
      action === "briefing" ||
      action === "progress"
    )
      return enter(action);
    if (action === "day") {
      close();
      planDay();
      return;
    }
    if (action === "assistant" || action === "guided") {
      close();
      openSetup(action === "assistant" ? "ai" : "guided");
      return;
    }
    const [page, detail] = routes[action];
    navigate(page, detail);
  };
  const jump = (n: number) => {
    const entry = results[n];
    if (entry?.id === "action") run(entry.detail as ActionId);
    else if (entry) navigate(entry.id, entry.detail);
  };
  const move = (next: number) => {
    select(next);
    field.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    // Scroll the list, never the outer dialog or dashboard behind it.
    const element = document.getElementById("st-result-" + cursor);
    if (!element || !element.parentElement) return;
    const viewport = element.parentElement;
    if (!cursor) {
      viewport.scrollTop = 0;
      return;
    }
    const item = element.getBoundingClientRect(),
      box = viewport.getBoundingClientRect();
    if (item.bottom > box.bottom) viewport.scrollTop += item.bottom - box.bottom;
    else if (item.top < box.top) viewport.scrollTop -= box.top - item.top;
  }, [cursor, offset, rows]);
  if (capture === "paste") return <PasteTasks close={close} />;
  if (capture === "progress") return <GoalCapture close={close} />;
  if (capture === "briefing") return <Briefing close={close} />;
  if (capture === "focus")
    return (
      <Modal title="Focus session" close={close}>
        <div className="st-stack">
          <FocusTimer scope={storageKey(workspace.id)} />
          <small>Close the window to keep the timer running. Manage sessions in Time.</small>
          <button
            className="st-link"
            onClick={() => {
              close();
              go("time");
            }}
          >
            Open Time
          </button>
        </div>
      </Modal>
    );
  if (capture === "task") return <TaskEdit initialTitle={draft.slice(0, 160)} close={close} />;
  if (capture === "note")
    return <RecordEdit draft={{ kind: "notes", title: draft.slice(0, 100) }} close={close} />;
  return (
    <Modal title="Search Atlas" close={close}>
      <div className="st-stack">
        <div className="st-search-row">
          <div className="st-search">
            <Search size={17} />
            <input
              ref={field}
              autoComplete="off"
              type="search"
              data-focus
              aria-label="Search Atlas"
              value={q}
              maxLength={240}
              aria-controls="st-search-results"
              aria-activedescendant={cursor >= 0 ? "st-result-" + cursor : undefined}
              aria-autocomplete="list"
              onChange={(e) => {
                set(e.target.value);
                select(0);
              }}
              placeholder={
                shown === "all" ? "Find anything…" : shown === "action" ? "Find an action…" : "Search…"
              }
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  close();
                  return;
                }
                if (e.key === "Enter") {
                  // Capture may focus a new form during keydown. Suppress the
                  // native submit so Enter only opens the draft.
                  e.preventDefault();
                  jump(cursor);
                  return;
                }
                if (["ArrowDown", "ArrowUp"].includes(e.key) && rows.length) {
                  e.preventDefault();
                  move((position + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
                }
                if (["PageDown", "PageUp"].includes(e.key) && rows.length) {
                  e.preventDefault();
                  move(
                    Math.max(
                      0,
                      Math.min(rows.length - 1, position + (e.key === "PageDown" ? pageSize : -pageSize)),
                    ),
                  );
                }
              }}
            />
          </div>
          <select
            aria-label="Search scope"
            value={shown}
            onChange={(e) => {
              set(q.trimStart().replace(/^>\s*/, ""));
              choose(e.target.value as SearchScope);
              move(0);
            }}
          >
            {Object.entries(scopes).map(([id, title]) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        </div>
        {unavailable.length > 0 && (
          <div className="st-tools" role="status">
            <small>Some results may be missing.</small>
            <button
              className="st-link"
              disabled={unavailable.some((r) => r.isFetching)}
              onClick={() => unavailable.forEach((r) => void r.refetch())}
            >
              Try again
            </button>
          </div>
        )}
        {shown === "all" && (
          <div className="st-tools st-palette-actions">
            <button className="st-btn" disabled={!todos.data} onClick={() => enter("task")}>
              <ListTodo size={15} />
              New task
            </button>
            <button className="st-btn" disabled={!planner.data} onClick={() => enter("note")}>
              <FileText size={15} />
              New note
            </button>
            <button
              className="st-btn"
              onClick={() => {
                close();
                go("calendar", "new");
              }}
            >
              <CalendarDays size={15} />
              New event
            </button>
            <button className="st-btn" disabled={!planner.data} onClick={() => enter("progress")}>
              <Target size={15} />
              Goal progress
            </button>
            <button className="st-btn" onClick={() => enter("briefing")}>
              <Lightbulb size={15} />
              Daily briefing
            </button>
            <button className="st-btn" onClick={() => enter("focus")}>
              <Clock3 size={15} />
              Focus
            </button>
          </div>
        )}
        <div className="st-results" id="st-search-results" role="listbox" aria-label="Search results">
          {results.map((r, i) => {
            const Icon =
              r.id === "action"
                ? actionIcons[r.detail as ActionId]
                : (pages.find((p) => p.id === r.id)?.icon ?? ArrowUpRight);
            return (
              <div
                id={"st-result-" + i}
                className="st-row"
                role="option"
                aria-selected={cursor === i}
                aria-disabled={(r.id === "action" && blocked(r.detail)) || undefined}
                aria-posinset={offset + i + 1}
                aria-setsize={rows.length}
                key={r.id + "/" + r.detail + "/" + (offset + i)}
                data-active={cursor === i}
                onClick={() => jump(i)}
              >
                <Icon size={16} />
                <div className="grow">
                  {r.title}
                  {r.hint && <small>{r.hint}</small>}
                </div>
                {r.id === "action" ? <ArrowUpRight size={14} aria-hidden="true" /> : <small>{r.kind}</small>}
              </div>
            );
          })}
          {!results.length && (
            <div role="option" aria-selected={false} aria-disabled="true">
              {loading ? "Looking for matches…" : "No matches"}
            </div>
          )}
        </div>
        {rows.length > pageSize && (
          <div className="st-tools st-search-paging">
            <button className="st-btn" disabled={!offset} onClick={() => move(offset - pageSize)}>
              Previous
            </button>
            <small role="status">
              {offset + 1}–{offset + results.length} of {rows.length}
            </small>
            <button
              className="st-btn"
              disabled={offset + pageSize >= rows.length}
              onClick={() => move(offset + pageSize)}
            >
              Next
            </button>
          </div>
        )}
        <small className="st-tools st-shortcut-hint">
          <Command size={14} /> Type &gt; for actions · ↑ ↓ to select · Enter to open
        </small>
      </div>
    </Modal>
  );
}
