import { useLayoutEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Columns2,
  Maximize2,
  Minimize2,
  Palette,
  Redo2,
  RotateCcw,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { renderPreview } from "../components/home/home-preview";
import { useStudio } from "./state";
import { activeDesign, defaults, hex, paintDesign, saveDesign, type Design } from "./appearance";

function Preview({ design }: { design?: Design }) {
  const { prefs } = useStudio();
  const box = useRef<HTMLDivElement>(null);
  const [doc, ready] = useState<Document>();
  const [failed, fail] = useState(false);
  const [size, measure] = useState({ width: 1, height: 1, scale: 1 });
  useLayoutEffect(() => {
    const host = box.current!;
    const shell = host.closest<HTMLElement>(".atlas-local-shell")!;
    function fit() {
      const width = shell.clientWidth,
        height = shell.clientHeight;
      if (!width || !height || !host.clientWidth) return;
      // Keep the real breakpoints. A phone gets a scrollable window at reading size.
      const scale = Math.min(
        1,
        host.clientWidth / width,
        Math.max(width < 720 ? 0.86 : 0.33, host.clientHeight / height),
      );
      measure({ width, height: Math.min(height, Math.floor(host.clientHeight / scale)), scale });
    }
    const observer = new ResizeObserver(fit);
    observer.observe(shell);
    observer.observe(host);
    fit();
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (doc) paintDesign(doc, prefs.theme, design);
  }, [doc, design, prefs.theme]);
  async function load(frame: HTMLIFrameElement) {
    const page = frame.contentDocument,
      shell = frame.closest<HTMLElement>(".atlas-local-shell");
    if (!page || !shell) return fail(true);
    try {
      await renderPreview(page, shell, null, false, true);
      if (!frame.isConnected || frame.contentDocument !== page) return;
      page.querySelector("#main-content")?.scrollTo(0, shell.querySelector("#main-content")?.scrollTop ?? 0);
      ready(page);
    } catch {
      fail(true);
    }
  }
  const { width, height, scale } = size;
  return (
    <div ref={box} className="ap-stage">
      {failed ? (
        <span role="alert">Preview unavailable. Close and reopen the editor to try again.</span>
      ) : (
        <>
          <div
            className="ap-screen"
            style={{ width: width * scale, height: height * scale, visibility: doc ? "visible" : "hidden" }}
          >
            <iframe
              title="Dashboard appearance preview"
              sandbox="allow-same-origin"
              tabIndex={-1}
              srcDoc="<!doctype html><html><head></head><body></body></html>"
              onLoad={(e) => void load(e.currentTarget)}
              style={{ width, height, transform: "scale(" + scale + ")" }}
            />
          </div>
          {!doc && <span role="status">Preparing preview…</span>}
        </>
      )}
    </div>
  );
}

function Choices<T extends string>({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: T;
  options: Record<T, string>;
  change: (v: T) => void;
}) {
  return (
    <fieldset className="ap-choice">
      <legend>{label}</legend>
      <div>
        {(Object.keys(options) as T[]).map((k) => (
          <label key={k}>
            <input type="radio" name={label} value={k} checked={value === k} onChange={() => change(k)} />
            {options[k]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
const palettes = {
  accent: {
    "#49e1f7": "Glacier",
    "#73edbd": "Mint",
    "#9bc3ff": "Sky",
    "#c7b6ff": "Iris",
    "#ffa8c3": "Rose",
    "#ffd18a": "Apricot",
  },
  background: {
    "#030e16": "Ocean",
    "#06181d": "Teal",
    "#0b111e": "Navy",
    "#120e1e": "Plum",
    "#1e101b": "Wine",
    "#07090c": "Graphite",
  },
};
function Colors({
  label,
  value,
  kind,
  change,
}: {
  label: string;
  value: string;
  kind: keyof typeof palettes;
  change: (v: string) => void;
}) {
  return (
    <fieldset className="ap-colors">
      <legend>{label}</legend>
      <div>
        {Object.entries(palettes[kind]).map(([color, name]) => (
          <button
            key={color}
            type="button"
            aria-label={name}
            title={name}
            aria-pressed={color === value}
            style={{ backgroundColor: color }}
            onClick={() => change(color)}
          >
            {color === value && <Check size={16} />}
          </button>
        ))}
        <label title={"Custom " + label}>
          <span>{value.toUpperCase()}</span>
          <ChevronDown size={13} />
          <input
            type="color"
            aria-label={"Custom " + label.toLowerCase()}
            value={value}
            onChange={(e) => {
              if (hex.safeParse(e.target.value).success) change(e.target.value);
            }}
          />
        </label>
      </div>
    </fieldset>
  );
}
export function AppearanceEditor({ page, close }: { page: string; close: () => void }) {
  const { prefs, configure } = useStudio();
  const [start] = useState(prefs);
  const original = activeDesign(start.themes);
  const [editing, edit] = useState(start.themes.active);
  const [name, rename] = useState(editing ?? "");
  const [design, set] = useState(original ?? defaults(start.theme));
  const [past, history] = useState<Design[]>([]);
  const [future, queue] = useState<Design[]>([]);
  const [compare, toggle] = useState(false);
  const [large, expand] = useState(false);
  const [deleting, confirm] = useState(false);
  const [error, warn] = useState("");
  const nameField = useRef<HTMLInputElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const changed =
    JSON.stringify(start.themes) !== JSON.stringify(prefs.themes) || start.theme !== prefs.theme;
  const current = editing !== null && name.trim().toLowerCase() === editing.toLowerCase();
  useLayoutEffect(() => {
    const el = modal.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function resetFeedback() {
    warn("");
    toggle(false);
    confirm(false);
  }
  function adjust(patch: Partial<Design>) {
    resetFeedback();
    const next = { ...design, ...patch };
    if (JSON.stringify(next) === JSON.stringify(design)) return;
    history([...past.slice(-39), design]);
    queue([]);
    set(next);
  }
  function step(redo = false) {
    const target = (redo ? future : past).at(-1);
    if (!target) return;
    resetFeedback();
    history(redo ? [...past, design] : past.slice(0, -1));
    queue(redo ? future.slice(0, -1) : [...future, design]);
    set(target);
  }
  function load(key: string) {
    const next = start.themes.items.find((t) => "saved:" + t.name === key);
    resetFeedback();
    edit(next?.name ?? null);
    rename(next?.name ?? "");
    set(next?.design ?? defaults(key === "ion" ? "ion" : "aurora"));
    history([]);
    queue([]);
  }
  function save() {
    if (changed || deleting) return;
    const themes = saveDesign(start.themes, name, design, editing);
    if (typeof themes === "string") {
      warn(themes);
      nameField.current?.focus();
      return;
    }
    if (configure({ themes, theme: design.base })) close();
    else warn("Couldn’t save. Check browser storage and try again.");
  }
  function remove() {
    if (!editing || changed) return;
    const { items, active } = start.themes;
    if (
      configure({
        themes: {
          items: items.filter((t) => t.name !== editing),
          active: active === editing ? null : active,
        },
      })
    )
      close();
    else warn("Couldn’t remove the theme. Check browser storage.");
  }
  const tools = (
    <div className="ap-actions">
      <button
        type="button"
        aria-label="Undo appearance change"
        title="Undo"
        disabled={!past.length}
        onClick={() => step()}
      >
        <Undo2 />
      </button>
      <button
        type="button"
        aria-label="Redo appearance change"
        title="Redo"
        disabled={!future.length}
        onClick={() => step(true)}
      >
        <Redo2 />
      </button>
      <button
        type="button"
        aria-label="Reset appearance"
        title="Reset to base theme"
        onClick={() => adjust(defaults(design.base))}
      >
        <RotateCcw />
      </button>
    </div>
  );
  return (
    <dialog
      className="ap-editor"
      ref={modal}
      aria-labelledby="ap-heading"
      onCancel={(e) => {
        e.preventDefault();
        if (large) expand(false);
        else if (deleting) confirm(false);
        else close();
      }}
    >
      <div className="ap-layout" data-large={large}>
        <header className="ap-heading">
          <span>
            <Palette />
          </span>
          <h2 id="ap-heading">Appearance</h2>
          {tools}
          <button type="button" aria-label="Close appearance editor" title="Cancel changes" onClick={close}>
            <X />
          </button>
        </header>
        <section className="ap-canvas" aria-label="Live preview">
          <div className="ap-bar">
            <strong aria-live="polite">
              {compare ? "Original" : "Live preview"}
              <small> · {page}</small>
            </strong>
            <button type="button" aria-pressed={compare} onClick={() => toggle(!compare)}>
              <Columns2 />
              Compare
            </button>
            <button
              type="button"
              aria-label={large ? "Show controls" : "Expand preview"}
              onClick={() => expand(!large)}
            >
              {large ? <Minimize2 /> : <Maximize2 />}
            </button>
          </div>
          <Preview design={compare ? original : design} />
        </section>
        <div className="ap-controls" hidden={large}>
          <div className="ap-select">
            <label>
              Starting theme
              <select
                value={editing ? "saved:" + editing : design.base}
                onChange={(e) => load(e.target.value)}
              >
                <option value="aurora">Aurora</option>
                <option value="ion">Ion</option>
                {start.themes.items.length > 0 && (
                  <optgroup label="My themes">
                    {start.themes.items.map((t) => (
                      <option key={t.name} value={"saved:" + t.name}>
                        {t.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            {editing && (
              <button
                type="button"
                aria-label="Delete saved theme"
                title="Delete saved theme"
                onClick={() => confirm(!deleting)}
              >
                <Trash2 />
              </button>
            )}
          </div>
          {deleting && (
            <div className="ap-delete">
              Remove “{editing}” from this device?
              <div>
                <button type="button" onClick={() => confirm(false)}>
                  Keep
                </button>
                <button type="button" onClick={remove} disabled={changed}>
                  Remove theme
                </button>
              </div>
            </div>
          )}
          <h3>Palette</h3>
          <Colors
            kind="accent"
            label="Accent"
            value={design.accent}
            change={(accent) => adjust({ accent })}
          />
          <Colors
            kind="background"
            label="Background"
            value={design.background}
            change={(background) => adjust({ background })}
          />
          <p>Atlas adjusts custom colors to keep text readable on dark backgrounds.</p>
          <Choices
            label="Backdrop"
            value={design.texture}
            options={{ glow: "Glow", plain: "Solid", grid: "Grid" }}
            change={(texture) => adjust({ texture })}
          />
          <h3>Typography</h3>
          <Choices
            label="Typeface"
            value={design.font}
            options={{ inter: "Inter", technical: "Technical", system: "System" }}
            change={(font) => adjust({ font })}
          />
          <Choices
            label="Headings"
            value={design.headings}
            options={{ technical: "Technical", natural: "Natural" }}
            change={(headings) => adjust({ headings })}
          />
          <label className="ap-range">
            Text scale<span>{design.scale}%</span>
            <input
              aria-label="Text scale"
              aria-valuetext={design.scale + " percent"}
              type="range"
              min="90"
              max="120"
              step="5"
              value={design.scale}
              onChange={(e) => adjust({ scale: e.target.valueAsNumber })}
            />
          </label>
          <h3>Layout &amp; widgets</h3>
          <Choices
            label="Spacing"
            value={design.spacing}
            options={{ compact: "Compact", regular: "Regular", roomy: "Roomy" }}
            change={(spacing) => adjust({ spacing })}
          />
          <Choices
            label="Widget surface"
            value={design.surface}
            options={{ soft: "Tinted", flat: "Flat", ink: "Midnight" }}
            change={(surface) => adjust({ surface })}
          />
          <label className="ap-range">
            Corner radius<span>{design.radius} px</span>
            <input
              aria-label="Corner radius"
              aria-valuetext={design.radius + " pixels"}
              type="range"
              min="0"
              max="24"
              value={design.radius}
              onChange={(e) => adjust({ radius: e.target.valueAsNumber })}
            />
          </label>
          <label className="ap-check">
            <input
              type="checkbox"
              checked={design.edges}
              onChange={(e) => adjust({ edges: e.target.checked })}
            />
            Show widget borders
          </label>
          <p>Individual widget styles take priority. Your layout and content stay unchanged.</p>
        </div>
        <form
          hidden={large}
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div role="alert" id="ap-error">
            {changed ? "Your theme changed in another tab. Reopen this editor before saving." : error}
          </div>
          <label>
            Theme name
            <input
              ref={nameField}
              aria-label="Theme name"
              name="themeName"
              autoComplete="off"
              placeholder="Name your theme"
              value={name}
              maxLength={32}
              aria-invalid={!!error}
              aria-describedby="ap-error"
              onChange={(e) => {
                rename(e.target.value);
                warn("");
              }}
            />
          </label>
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="ap-save" disabled={changed || deleting}>
            <Check />
            {current ? "Update theme" : editing ? "Save as new" : "Save theme"}
          </button>
        </form>
      </div>
    </dialog>
  );
}
