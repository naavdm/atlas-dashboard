import * as React from "react";
import { Check, ClipboardPaste, Copy, Eye, Layers, Palette, Plus, Search, Trash2 } from "lucide-react";
import { useStudio } from "../../studio/state";
import { catalog } from "./WidgetLibrary";
import type { Widget } from "./home-layout";
import { builtIns, isStyle, parsePresets, presetLimit, styleOf, type Preset } from "./widget-styles";
import "./widget-styles.css";

export type StylePage = "settings" | "presets" | "targets";
export function StyleTools({
  page,
  open,
  choices,
  choose,
}: {
  page: StylePage;
  open: (page: StylePage) => void;
  choices: string[];
  choose: (style: string[]) => void;
}) {
  const { workspace } = useStudio();
  const key = "atlas.home.style.clip.v1:" + workspace.id;
  const [clip, setClip] = React.useState<string[] | null>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
      return isStyle(saved) ? saved : null;
    } catch {
      return null;
    }
  });
  const [notice, setNotice] = React.useState("");
  React.useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);
  function copy() {
    const value = styleOf(choices);
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
      setClip(value);
      setNotice("Style copied");
    } catch {
      setNotice("Couldn’t copy. Check browser storage.");
    }
  }
  return (
    <>
      <div className="ws-tools" role="group" aria-label="Widget style">
        <button
          type="button"
          aria-pressed={page === "presets"}
          onClick={() => open(page === "presets" ? "settings" : "presets")}
        >
          <Palette />
          Presets
        </button>
        <button type="button" aria-label="Copy style" title="Copy style" onClick={copy}>
          <Copy />
          Copy
        </button>
        <button
          type="button"
          aria-label="Paste style"
          title={clip ? "Paste style" : "Copy a widget style first"}
          disabled={!clip}
          onClick={() => {
            if (clip) {
              choose(clip);
              setNotice("Style pasted");
            }
          }}
        >
          <ClipboardPaste />
          Paste
        </button>
        <button
          type="button"
          aria-label="Apply to widgets"
          aria-pressed={page === "targets"}
          onClick={() => open(page === "targets" ? "settings" : "targets")}
        >
          <Layers />
          Apply to…
        </button>
      </div>
      <div role="status" className="ws-notice">
        {notice}
      </div>
    </>
  );
}

function Sample({ style }: { style: string[] }) {
  return (
    <span aria-hidden className="ws-sample" data-personalize={style.join(" ")}>
      <i />
      <b />
      <span>
        {[32, 53, 42, 76, 62, 94, 80].map((h, i) => (
          <i key={i} style={{ height: h + "%" }} />
        ))}
      </span>
    </span>
  );
}

export function StylePresets({ choices, choose }: { choices: string[]; choose: (style: string[]) => void }) {
  const { workspace, masked } = useStudio();
  const key = "atlas.home.style.presets.v1:" + workspace.id;
  const [saved, save] = React.useState<Preset[] | null>(() => {
    try {
      return parsePresets(localStorage.getItem(key));
    } catch {
      return null;
    }
  });
  const [name, edit] = React.useState("");
  const [error, warn] = React.useState("");
  const [status, announce] = React.useState("");
  const [remove, confirm] = React.useState("");
  const field = React.useRef<HTMLInputElement>(null);
  const style = styleOf(choices);
  function persist(deleting?: Preset) {
    const label = name.trim();
    try {
      const latest = parsePresets(localStorage.getItem(key));
      if (!deleting) {
        const duplicate = [...builtIns, ...latest].some((p) => p.name.toLowerCase() === label.toLowerCase());
        if (!label || duplicate || latest.length >= presetLimit) {
          warn(
            !label
              ? "Enter a preset name."
              : duplicate
                ? "That preset name is already in use."
                : "Remove a preset to save another.",
          );
          field.current?.focus();
          return;
        }
      }
      const next = deleting
        ? latest.filter((p) => p.name !== deleting.name || p.style.join() !== deleting.style.join())
        : [{ name: label, style }, ...latest];
      localStorage.setItem(key, JSON.stringify(next));
      save(next);
      if (!deleting) edit("");
      confirm("");
      warn("");
      announce(deleting ? "Preset removed" : "Preset saved on this device");
      if (deleting) field.current?.focus();
    } catch {
      warn("Couldn’t update presets. Check browser storage.");
    }
  }
  function tile(p: Preset) {
    const active = p.style.join() === style.join();
    return (
      <button
        key={p.name}
        type="button"
        aria-pressed={active}
        className="ws-preset"
        onClick={() => {
          choose(p.style);
          confirm("");
          announce("");
        }}
      >
        <Sample style={p.style} />
        <span>
          {p.name}
          {active && <Check size={15} />}
        </span>
      </button>
    );
  }
  return (
    <div className="ws-presets">
      <h3 tabIndex={-1} className="ws-title">
        Style presets
      </h3>
      <div className="ws-gallery">{builtIns.map(tile)}</div>
      <h3>My presets</h3>
      {masked ? (
        <p>Personal presets are hidden in privacy mode.</p>
      ) : !saved ? (
        <p role="alert">Local presets are unavailable. Existing presets were left intact.</p>
      ) : (
        <>
          <p>Save the current style on this device.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              persist();
            }}
          >
            <input
              aria-label="Preset name"
              placeholder="Preset name"
              name="styleName"
              ref={field}
              autoComplete="off"
              maxLength={32}
              value={name}
              onChange={(e) => {
                edit(e.target.value);
                warn("");
                announce("");
              }}
              aria-invalid={!!error}
              aria-describedby={error ? "ws-error" : undefined}
            />
            <button type="submit">
              <Plus size={16} />
              Save preset
            </button>
          </form>
          <div role="alert" id="ws-error">
            {error}
          </div>
          <div role="status" className="ws-saved">
            {status}
          </div>
          {saved.map((p) => (
            <div key={p.name} className="ws-custom">
              {tile(p)}
              {remove === p.name ? (
                <>
                  <button type="button" onClick={() => confirm("")}>
                    Keep
                  </button>
                  <button type="button" className="ws-remove" onClick={() => persist(p)}>
                    Remove
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  aria-label={"Remove " + p.name + " preset"}
                  onClick={() => confirm(p.name)}
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

export function StyleTargets({
  source,
  list,
  names,
  selected,
  select,
  preview,
  show,
  contentChanged,
}: {
  source: Widget;
  list: Widget[];
  names: Record<Widget, string>;
  selected: Widget[];
  select: (ids: Widget[]) => void;
  preview: Widget;
  show: (id: Widget) => void;
  contentChanged: boolean;
}) {
  const [query, search] = React.useState("");
  const shown = list.filter((id) => names[id].toLowerCase().includes(query.toLowerCase().trim()));
  return (
    <div className="ws-targets">
      <h3 tabIndex={-1} className="ws-title">
        Apply style to
      </h3>
      <p>Only appearance is copied. Hidden widgets and other layouts stay as they are.</p>
      {contentChanged && <p>Your content edits apply only to {names[source]}.</p>}
      <div className="ws-filter">
        {list.length > 6 && (
          <div className="ws-search">
            <Search size={16} />
            <input
              aria-label="Find widgets on Home"
              type="search"
              placeholder="Find widgets on Home"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </div>
        )}
        <div className="ws-count">
          <span role="status">
            {selected.length} of {list.length} selected
          </span>
          <button
            type="button"
            onClick={() => {
              search("");
              select(list);
            }}
          >
            All on Home
          </button>
          <button type="button" onClick={() => select(contentChanged ? [source] : [])}>
            {contentChanged ? "Clear others" : "Clear"}
          </button>
        </div>
      </div>
      {shown.length === 0 && <p>No widgets found.</p>}
      {shown.map((w) => {
        const Icon = catalog[w][0];
        const active = selected.includes(w);
        return (
          <div className="ws-target" key={w}>
            <label
              data-active={active}
              title={w === source && contentChanged ? "This widget has unsaved content edits." : undefined}
            >
              <input
                type="checkbox"
                checked={active}
                disabled={w === source && contentChanged}
                onChange={() => select(active ? selected.filter((s) => s !== w) : [...selected, w])}
              />
              <i>{active && <Check size={14} />}</i>
              <Icon size={17} />
              <span>{names[w]}</span>
              {w === source && <small>Source</small>}
            </label>
            <button
              type="button"
              aria-label={"Preview " + names[w]}
              aria-pressed={preview === w}
              onClick={() => show(w)}
            >
              <Eye size={16} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
