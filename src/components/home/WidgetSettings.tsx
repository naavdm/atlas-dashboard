import * as React from "react";
import { ArrowLeft, Check, RotateCcw, Settings2 } from "lucide-react";
import { defaultSetting, settingChoices, settingLimit } from "@shared/atlas-home-preferences";
import { widgets, type Widget } from "./home-layout";
import "./widget-settings.css";

const dial = ["Dial label", "Keep the full description on hover.", "Value and caption", "Value only"];
const fields: Record<Widget, string[]> = {
  projects: ["Project layout", "Choose how projects appear on Home.", "Cover cards", "Compact list"],
  todos: ["Starting view", "Choose what to see when Home opens.", "Open tasks", "Projects"],
  custom: ["Workday display", "Uses the local time on your device.", "Time left", "Percent complete"],
  quota: ["Quota display", "Applies to the percentage and chart.", "Remaining", "Used"],
  year: dial,
  deadline: dial,
  clock: ["Time format", "Uses the time zone of this device.", "Device default", "12-hour", "24-hour"],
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
export function WidgetSettings({
  id,
  initial,
  back,
  apply,
}: {
  id: Widget;
  initial?: string[];
  back: () => void;
  apply: (choices: string[]) => void;
}) {
  const [title, hint, ...labels] = fields[id];
  const limit = settingLimit(id),
    multi = limit > 1;
  const defaults = defaultSetting(id);
  const [selected, set] = React.useState(initial ?? defaults);
  const heading = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => heading.current?.focus(), []);
  return (
    <div className="hw-panel">
      <header className="hl-header">
        <button type="button" onClick={back} aria-label="Back to layout">
          <ArrowLeft size={17} />
        </button>
        <div>
          <small>Widget settings</small>
          <h2 id="hw-heading" tabIndex={-1} ref={heading}>
            {widgets[id]}
          </h2>
        </div>
        <Settings2 size={22} aria-hidden />
      </header>
      <div className="hw-content">
        <fieldset aria-describedby="hw-hint">
          <legend>
            {title}
            {multi && (
              <span aria-live="polite">
                {selected.length} / {limit}
              </span>
            )}
          </legend>
          <p id="hw-hint">{hint}</p>
          <div className="hw-choices">
            {settingChoices[id].map((key, i) => {
              const on = selected.includes(key);
              const disabled = multi && (on ? selected.length === 1 : selected.length === limit);
              return (
                <label key={key} data-active={on}>
                  <input
                    name="widget-choice"
                    type={multi ? "checkbox" : "radio"}
                    checked={on}
                    disabled={disabled}
                    onChange={() =>
                      set(!multi ? [key] : on ? selected.filter((s) => s !== key) : [...selected, key])
                    }
                  />
                  <span aria-hidden>{on && <Check size={14} />}</span>
                  {labels[i]}
                </label>
              );
            })}
          </div>
          {multi && (
            <small>
              {selected.length === 1
                ? "Keep at least one selected."
                : selected.length === limit
                  ? "Deselect an item to change your selection."
                  : "Choose one or more."}
            </small>
          )}
        </fieldset>
      </div>
      <footer className="hl-actions">
        <button type="button" onClick={() => set(defaults)}>
          <RotateCcw size={14} />
          Defaults
        </button>
        <button type="button" onClick={back}>
          Cancel
        </button>
        <button type="button" className="hl-primary" onClick={() => apply(selected)}>
          Apply
        </button>
      </footer>
    </div>
  );
}
