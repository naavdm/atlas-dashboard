import { WidgetPreview } from "./WidgetPreview";
import { catalog } from "./WidgetLibrary";
import { cardMap, cards } from "@shared/cards";
import * as React from "react";
import { ArrowLeft, Check, RotateCcw, Columns2 } from "lucide-react";
import {
  defaultSetting,
  settingChoices,
  appearance,
  contentControls,
  widgetControls,
  controlValue,
  type Control,
} from "@shared/atlas-home-preferences";
import { widgets, type Widget, type Layout } from "./home-layout";
import "./widget-settings.css";
import { useStudio, usePlannerData } from "../../studio/state";
import { applyStyle, restyle } from "./widget-styles";
import { StyleTools, StylePresets, StyleTargets, type StylePage } from "./WidgetStyles";

const dial = ["Dial label", "Keep the full description on hover.", "Value and caption", "Value only"];
const fields: Record<Widget, string[]> = {
  ...cardMap((id) => ["Display", cards[id].description, ...Object.values(cards[id].options)]),
  backups: ["Display", "History shows three recovery points by default.", "Latest backup", "History"],
  usage: [
    "Group by",
    "Auto uses 7 days for models and projects, 30 days for other groups.",
    "Models",
    "Projects",
    "Agents",
    "Providers",
    "Automations",
    "Work types",
    "Repositories",
  ],
  calendar: [
    "Starting view",
    "Manage calendars using the gear on the widget.",
    "Upcoming",
    "Today",
    "Tomorrow",
  ],
  twin: [
    "Digital Twin view",
    "Choose readings and a source on the widget. Health data stays on this device.",
    "Figure and readings",
    "Readings only",
    "Figure only",
  ],
  projects: ["Project layout", "Choose how projects appear on Home.", "Cover cards", "Compact list"],
  todos: [
    "Starting view",
    "My Day includes planned and due tasks. Today shows only tasks due today.",
    "Open tasks",
    "Today",
    "Projects",
    "Completed",
    "My Day",
  ],
  custom: ["Workday display", "Uses the local time on your device.", "Time left", "Percent complete"],
  quota: ["Quota display", "Applies to the percentage and chart.", "Remaining", "Used"],
  year: dial,
  deadline: dial,
  clock: ["Time format", "Uses your Atlas time zone on this device.", "Device default", "12-hour", "24-hour"],
  focus: [
    "Timer reset",
    "Used for new timers and when you press Reset. Running and paused sessions are preserved.",
    "Last duration",
    "15 minutes",
    "25 minutes",
    "45 minutes",
  ],
  note: [
    "Text style",
    "Only the style syncs. Your note stays on this device.",
    "Standard",
    "Large",
    "Monospace",
  ],
};

function Picker({
  name,
  options,
  value,
  change,
  colors = false,
  order,
}: {
  name: string;
  options: Record<string, string>;
  value: string;
  change: (key: string) => void;
  colors?: boolean;
  order?: string[];
}) {
  const radio = React.useId();
  const keys = order ?? Object.keys(options).sort((a, b) => (a === "default" ? -1 : b === "default" ? 1 : 0));
  return (
    <fieldset className={colors ? "hw-colors" : "hw-picker"}>
      <legend>
        {name}
        {colors && <span aria-hidden>{options[value]}</span>}
      </legend>
      <div>
        {keys.map((key) => (
          <label key={key} title={options[key]} data-active={key === value}>
            <input
              type="radio"
              name={radio}
              checked={value === key}
              aria-label={options[key]}
              onChange={() => change(key)}
            />
            {colors ? (
              <i data-personalize={"accent:" + key}>{key === value && <Check size={15} strokeWidth={3} />}</i>
            ) : (
              options[key]
            )}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function WidgetSettings({
  id,
  layout,
  back,
  apply,
}: {
  id: Widget;
  layout: Layout;
  back: () => void;
  apply: (next: Layout, count: number) => void;
}) {
  const defaults = defaultSetting(id);
  const initial = layout.settings?.[id] ?? defaults;
  const [draft, set] = React.useState(initial);
  const [compare, toggle] = React.useState(false);
  const [title, hint, ...labels] = fields[id];
  const Icon = catalog[id][0];
  const heading = React.useRef<HTMLHeadingElement>(null);
  React.useLayoutEffect(() => heading.current?.focus({ preventScroll: true }), []);
  function update(choices: string[]) {
    toggle(false);
    set(choices);
  }
  function group(key: Control) {
    if (
      (key === "links" && draft[0] !== "links") ||
      (id === "backups" && key === "rows" && draft[0] !== "history") ||
      (id === "cloudStorage" && key === "progress" && draft[0] === "compact") ||
      (id === "serverMonitor" && key === "rows" && draft[0] === "summary") ||
      (key === "sky" && draft[0] === "metrics") ||
      (key === "measures" && draft[0] === "figure") ||
      (key === "agenda" && draft[0] !== "agenda")
    )
      return null;
    const [label, options] = widgetControls[key];
    return (
      <Picker
        key={key}
        name={label}
        options={options}
        colors={key === "accent"}
        value={controlValue(draft, key)}
        change={(value) => {
          const next = draft.filter((token) => !token.startsWith(key + ":"));
          if (value !== "default") next.push(key + ":" + value);
          update(next);
        }}
      />
    );
  }
  const { masked } = useStudio();
  const planner = usePlannerData(false);
  const names: Record<Widget, string> = { ...widgets };
  if (!masked) for (const { data } of planner.data?.widgets ?? []) names[data.slot] = data.title;
  const [page, setPage] = React.useState<StylePage>("settings");
  const [selected, select] = React.useState<Widget[]>([id]);
  const [preview, show] = React.useState(id);
  const pane = React.useRef<HTMLDivElement>(null);
  const targets = page === "targets";
  const list = Object.values(layout.lanes)
    .flat()
    .filter((w) => !layout.hidden.includes(w));
  const contentChanged = restyle(initial, []).sort().join() !== restyle(draft, []).sort().join();
  function open(next: StylePage) {
    show(id);
    toggle(false);
    if (next === "targets") select([id]);
    const prior = page;
    setPage(next);
    requestAnimationFrame(() => {
      if (!pane.current) return;
      pane.current.scrollTop = 0;
      const focus =
        next === "settings"
          ? pane.current.querySelector<HTMLButtonElement>(
              prior === "targets" ? '[aria-label="Apply to widgets"]' : ".ws-tools button",
            )
          : pane.current.querySelector<HTMLElement>(".ws-title");
      focus?.focus({ preventScroll: true });
    });
  }
  const current = preview === id ? initial : (layout.settings?.[preview] ?? defaultSetting(preview));
  const proposed = preview === id ? draft : restyle(current, draft);
  const changed = proposed.length !== current.length || proposed.some((t) => !current.includes(t));
  function choose(style: string[]) {
    update(restyle(draft, style));
  }
  function commit() {
    const ids = targets ? selected : [id];
    apply(applyStyle(layout, id, draft, ids), ids.length);
  }
  return (
    <div
      className="hw-panel"
      onKeyDown={(e) => {
        if (page !== "settings" && e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          open("settings");
        }
      }}
    >
      <header className="hw-top">
        <button
          type="button"
          onClick={page === "settings" ? back : () => open("settings")}
          aria-label={page === "settings" ? "Back to layout" : "Back to widget settings"}
        >
          <ArrowLeft size={18} />
        </button>
        <div>
          <small>Widget settings</small>
          <h2 tabIndex={-1} ref={heading} id="hw-heading">
            {names[id]}
          </h2>
        </div>
        <Icon size={23} aria-hidden />
      </header>
      <div className="hw-body">
        <section className="hw-stage" aria-label="Widget preview">
          <div className="hw-caption">
            <strong aria-live="polite">
              {compare ? "Original" : "Live preview"}
              {targets && " · " + names[preview]}
            </strong>
            <button type="button" aria-pressed={compare} disabled={!changed} onClick={() => toggle(!compare)}>
              <Columns2 size={15} />
              Compare
            </button>
          </div>
          <WidgetPreview key={preview} id={preview} layout={layout} choices={compare ? current : proposed} />
        </section>
        <div className="hw-content" tabIndex={-1} ref={pane}>
          {!targets && (
            <StyleTools page={page} open={open} choices={compare ? initial : draft} choose={choose} />
          )}
          {targets ? (
            <StyleTargets
              source={id}
              list={list}
              names={names}
              selected={selected}
              select={select}
              preview={preview}
              show={(w) => {
                toggle(false);
                show(w);
              }}
              contentChanged={contentChanged}
            />
          ) : page === "presets" ? (
            <StylePresets choices={compare ? initial : draft} choose={choose} />
          ) : (
            <>
              <Picker
                order={settingChoices[id]}
                name={title}
                options={Object.fromEntries(settingChoices[id].map((k, i) => [k, labels[i]]))}
                value={draft[0]}
                change={(value) => update([value, ...draft.slice(1)])}
              />
              <p>{hint}</p>
              {contentControls(id).map(group)}
              <h3>Appearance</h3>
              {appearance.map(group)}
            </>
          )}
        </div>
      </div>
      <footer>
        {page !== "settings" ? (
          <button type="button" onClick={() => open("settings")}>
            <ArrowLeft size={15} />
            Back
          </button>
        ) : (
          <button type="button" onClick={() => update(defaults)}>
            <RotateCcw size={15} />
            Defaults
          </button>
        )}
        <button type="button" onClick={back}>
          Cancel
        </button>
        <button type="button" className="hw-apply" disabled={targets && !selected.length} onClick={commit}>
          <Check size={16} />
          {targets ? "Apply (" + selected.length + ")" : "Apply"}
        </button>
      </footer>
    </div>
  );
}
