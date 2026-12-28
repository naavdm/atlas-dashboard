import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  Folder,
  Timer,
  CalendarDays,
  LayoutDashboard,
  Upload,
  type LucideIcon,
} from "lucide-react";
import {
  columns,
  grouped,
  isGauge,
  visible,
  widgetIds,
  widgets,
  type Layout,
  type Preferences,
  type Widget,
} from "./home-layout";
import { homeTemplates, exportLayout, importLayout, maxLayoutBytes, sameLayout } from "./home-templates";
import { catalog } from "./WidgetLibrary";

const shortLabels: Record<Widget, string> = {
  ...widgets,
  calendar: "Calendar",
  twin: "Digital Twin",
  projects: "Projects",
  todos: "To-dos",
  custom: "My widget",
  quota: "Quota",
  year: "Year",
  deadline: "Deadline",
  clock: "Clock",
  focus: "Focus",
  note: "Note",
};
function Blueprint({ layout }: { layout: Layout }) {
  const lanes = columns.filter((col) => visible(layout, col).length);
  function card(w: Widget) {
    const Icon = catalog[w][0];
    return (
      <div
        key={w}
        className="ht-block"
        data-kind={w}
        data-gauge={isGauge(w)}
        data-size={layout.sizes[w] || "medium"}
        title={widgets[w]}
        aria-label={widgets[w]}
        role="img"
      >
        <Icon size={17} aria-hidden="true" />
        <span>{shortLabels[w] || widgets[w]}</span>
      </div>
    );
  }
  return (
    <div className="ht-map" data-columns={lanes.length} aria-label="Desktop layout preview" role="group">
      {lanes.map((col) => (
        <div className="ht-lane" key={col} aria-label={col + " column"} role="group">
          {grouped(visible(layout, col)).map((group) =>
            isGauge(group[0]) ? (
              <div className="ht-dials" key={group[0]}>
                {group.map(card)}
              </div>
            ) : (
              card(group[0])
            ),
          )}
        </div>
      ))}
    </div>
  );
}

type Entry = { id: string; name: string; description: string; layout: Layout; icon: LucideIcon };

export function HomeTemplates({
  prefs,
  back,
  apply,
}: {
  prefs: Preferences;
  back: () => void;
  apply: (next: Layout, name: string) => void;
}) {
  const { layout, templates } = prefs;
  const [picked, setPicked] = React.useState<string>();
  const [loaded, setLoaded] = React.useState<Layout | null>(null);
  const [error, setError] = React.useState("");
  const [notice, setNotice] = React.useState("");
  const [reading, setReading] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const defaults = homeTemplates;
  const symbols = [LayoutDashboard, Timer, CalendarDays];
  const entries: Entry[] = defaults.map((entry, i) => ({ ...entry, id: entry.name, icon: symbols[i] }));
  if (
    !entries.some((item) => sameLayout(item.layout, layout)) &&
    !templates.some((item) => sameLayout(item.layout, layout))
  ) {
    entries.push({
      name: "Current layout",
      id: "current",
      layout,
      description: "The layout in use on this device. Export it to use the same arrangement elsewhere.",
      icon: LayoutDashboard,
    });
  }
  for (const item of templates)
    entries.push({
      ...item,
      id: "saved:" + item.name,
      description: "Saved locally for this workspace.",
      icon: Folder,
    });
  if (loaded)
    entries.unshift({
      id: "import",
      name: "Imported layout",
      layout: loaded,
      description: "Review this file before applying it. You can save a named copy in the editor.",
      icon: Upload,
    });
  const selected =
    entries.find((item) => item.id === picked) ||
    entries.find((item) => item.id !== "Atlas standard" && sameLayout(item.layout, layout)) ||
    entries[0];
  const count = widgetIds.length - selected.layout.hidden.length;
  const active = sameLayout(layout, selected.layout);
  React.useEffect(() => {
    list.current?.querySelector("[aria-pressed=true]")?.scrollIntoView?.({ block: "nearest" });
  }, []);
  function pick(id: string) {
    setError("");
    setNotice("");
    setPicked(id);
  }
  async function load(file: File) {
    setError("");
    setNotice("");
    setReading(true);
    try {
      if (file.size > maxLayoutBytes) throw new Error("Layout files must be 16 KB or smaller.");
      const next = importLayout(await file.text());
      setLoaded(next);
      pick("import");
      if (list.current) list.current.scrollTo(0, 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read the file.");
    } finally {
      setReading(false);
    }
  }
  function download() {
    setNotice("");
    setError("");
    try {
      const data = exportLayout(selected.layout);
      const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
      const link = document.createElement("a");
      link.download = "atlas-home-layout.json";
      link.href = url;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      setNotice("Download requested for " + selected.name + ".");
    } catch {
      setError("Could not export this layout. Please try again.");
    }
  }
  return (
    <div className="ht-gallery">
      <header className="hl-header">
        <button
          type="button"
          className="hl-icon"
          autoFocus
          aria-label="Back to layout"
          title="Back to layout"
          onClick={back}
        >
          <ArrowLeft size={18} />
        </button>
        <h2 id="ht-heading">Templates</h2>
        <input
          hidden
          ref={input}
          type="file"
          accept=".json,application/json"
          aria-label="Layout file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void load(file);
          }}
        />
        <button type="button" className="ht-import" onClick={() => input.current?.click()} disabled={reading}>
          <Upload size={15} />
          {reading ? "Reading…" : "Import"}
        </button>
      </header>
      <div className="ht-main">
        <div className="ht-list" ref={list} role="group" aria-label="Layouts">
          {entries.map((item) => {
            const Icon = item.icon;
            const current = sameLayout(layout, item.layout);
            return (
              <button
                type="button"
                key={item.id}
                aria-label={item.name}
                aria-pressed={selected.id === item.id}
                onClick={() => pick(item.id)}
              >
                <Icon size={19} />
                <span>{item.name}</span>
                {current && <Check size={15} aria-label="On Home" />}
              </button>
            );
          })}
        </div>
        <div className="ht-preview">
          <div className="ht-title" aria-live="polite">
            <h2>{selected.name}</h2>
            <span>
              {count} {count === 1 ? "widget" : "widgets"}
            </span>
          </div>
          <p>{selected.description}</p>
          <Blueprint layout={selected.layout} />
          <div className="ht-caption">
            <span>Desktop preview</span>
            <span>{active ? "Currently on Home" : "Adapts to your screen"}</span>
          </div>
        </div>
      </div>
      <footer>
        {error ? (
          <p role="alert">{error}</p>
        ) : (
          <p role="status">{notice || "Exports include widget positions, visibility and sizes only."}</p>
        )}
        <div>
          <button type="button" onClick={download} disabled={reading} title="Export the selected layout">
            <Download size={16} />
            Export
          </button>
          <button
            type="button"
            className="hl-primary"
            disabled={reading}
            onClick={() => (active ? back() : apply(selected.layout, selected.name))}
          >
            {active ? "Back to editor" : "Apply layout"}
            <ArrowRight size={16} />
          </button>
        </div>
      </footer>
    </div>
  );
}
