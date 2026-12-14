
import * as React from "react";
import { ArrowLeft, Check, Monitor, Pin, Smartphone, Tablet, Tv, Scan } from "lucide-react";
import { profileIds, type Profile, type Layout, type Preferences, type ScreenRules } from "./home-layout";
import { homeTemplates, sameLayout } from "./home-templates";
import {
  activeProfile,
  defaultRules,
  identifyScreen,
  profileNames,
  dimensions,
  type Dimensions,
} from "./home-screens";

const icons = {
  phonePortrait: Smartphone,
  phoneLandscape: Smartphone,
  tabletPortrait: Tablet,
  tabletLandscape: Tablet,
  monitor: Monitor,
  tv: Tv,
};

// Resize fires repeatedly while dragging a window. Only change profiles once it settles.
export function useDimensions(enabled: boolean) {
  const [size, setSize] = React.useState(dimensions);
  React.useLayoutEffect(() => {
    if (!enabled) return;
    let timer: number;
    function measure() {
      // A software keyboard can resize the viewport while a note is being edited.
      if (document.activeElement?.matches("textarea, input, [contenteditable=true]")) return;
      const next = dimensions();
      setSize((old) =>
        old.width === next.width && old.height === next.height && old.display === next.display ? old : next,
      );
    }
    function queue() {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, 180);
    }
    measure();
    const events = ["resize", "orientationchange", "focus", "focusout", "pageshow"];
    for (const event of events) window.addEventListener(event, queue);
    window.screen?.orientation?.addEventListener?.("change", queue);
    return () => {
      window.clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, queue);
      window.screen?.orientation?.removeEventListener?.("change", queue);
    };
  }, [enabled]);
  return size;
}

function choices(prefs: Preferences) {
  const options = homeTemplates.map((item) => ({ name: item.name, layout: item.layout }));
  if (!options.some((o) => sameLayout(o.layout, prefs.layout)))
    options.push({ name: "Original layout", layout: prefs.layout });
  for (const item of prefs.templates) options.push({ name: "Saved · " + item.name, layout: item.layout });
  return options;
}

export function HomeScreens({
  prefs,
  back,
  apply,
}: {
  prefs: Preferences;
  back: () => void;
  apply: (settings: ScreenRules, size: Dimensions) => void;
}) {
  const size = useDimensions(true);
  const [initial] = React.useState(() => prefs.screens ?? defaultRules(prefs.layout));
  const [draft, setDraft] = React.useState(initial);
  const active = activeProfile(draft, size);
  const detected = identifyScreen(size, draft.displays);
  const options = choices(prefs );
  const Icon = active ? icons[active] : Monitor;
  function changeLayout(id: Profile, layout: Layout) {
    setDraft({ ...draft, layouts: { ...draft.layouts, [id]: layout } });
  }
  function setDisplay(value: string) {
    const displays = { ...draft.displays };
    if (value === "monitor" || value === "tv") displays[size.display] = value;
    else delete displays[size.display];
    setDraft({ ...draft, displays });
  }
  const desktop = detected === "tv" || detected === "monitor";
  return (
    <div className="hs-surface">
      <header className="hl-header">
        <button type="button" className="hl-icon" autoFocus aria-label="Back to layout" onClick={back}>
          <ArrowLeft size={18} />
        </button>
        <h2 id="hs-heading">Screen layouts</h2>
      </header>
      <div className="hs-scroll">
        <div className="hs-summary">
          <div className="hs-now" aria-live="polite">
            <Icon size={24} className={active?.endsWith("Landscape") ? "hs-rotate" : undefined} />
            <div>
              <h3>
                {size.width} × {size.height} ·{" "}
                {draft.mode === "auto" ? "Detected" : draft.mode === "pin" ? "Pinned" : "Manual"}
              </h3>
              <strong>{active ? profileNames[active] : "Original layout"}</strong>
            </div>
          </div>
          <div role="group" aria-label="Switching mode" className="hl-group">
            {(["off", "auto", "pin"] as const).map((mode) => (
              <button
                type="button"
                key={mode}
                aria-pressed={draft.mode === mode}
                onClick={() =>
                  setDraft({
                    ...draft,
                    mode,
                    pin: mode === "pin" && draft.mode !== "pin" ? detected : draft.pin,
                  })
                }
              >
                {mode === "off" ? (
                  "Off"
                ) : mode === "auto" ? (
                  <>
                    <Scan size={15} />
                    Automatic
                  </>
                ) : (
                  <>
                    <Pin size={14} />
                    Pin
                  </>
                )}
              </button>
            ))}
          </div>
        </div>
        <p className="hs-help">
          {draft.mode === "off"
            ? "Use your original Home at every size. Your screen layouts stay saved."
            : draft.mode === "pin"
              ? "Keep one profile active at every size until you change this setting."
              : "Home switches with window size and orientation. Changes in the editor affect the active profile only."}
        </p>
        {draft.mode === "pin" && (
          <label className="hs-override">
            Pinned profile
            <select
              value={draft.pin}
              onChange={(e) => setDraft({ ...draft, pin: e.target.value as Profile })}
            >
              {profileIds.map((id) => (
                <option key={id} value={id}>
                  {profileNames[id]}
                </option>
              ))}
            </select>
          </label>
        )}
        {draft.mode === "auto" && desktop && size.display && (
          <label className="hs-override">
            Displays at {size.display.replace("x", " × ")}
            <select
              aria-label="Display type"
              value={draft.displays[size.display] || "detect"}
              onChange={(e) => setDisplay(e.target.value)}
            >
              <option value="detect">Detect by window size</option>
              <option value="monitor">Treat as monitor</option>
              <option value="tv">Treat as TV</option>
            </select>
          </label>
        )}
        <div className="hs-grid">
          {profileIds.map((id) => {
            const ProfileIcon = icons[id];
            const choicesForProfile = [...options];
            if (!options.some((option) => sameLayout(option.layout, initial.layouts[id])))
              choicesForProfile.unshift({ name: "Custom layout", layout: initial.layouts[id] });
            const current = choicesForProfile.findIndex((option) =>
              sameLayout(option.layout, draft.layouts[id]),
            );
            return (
              <label key={id} className="hs-card" data-active={active === id}>
                <span>
                  <ProfileIcon size={17} className={id.endsWith("Landscape") ? "hs-rotate" : undefined} />
                  {profileNames[id]}
                  {active === id && <Check size={16} />}
                </span>
                <select
                  aria-label={profileNames[id]}
                  value={current}
                  onChange={(e) => changeLayout(id, choicesForProfile[Number(e.target.value)].layout)}
                >
                  {choicesForProfile.map(({ name }, i) => (
                    <option key={i} value={i}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
        </div>
        <p>Save a named copy before replacing a custom layout.</p>
      </div>
      <footer className="hl-actions">
        <button type="button" onClick={back}>
          Cancel
        </button>
        <p>Applies to this browser and workspace</p>
        <button type="button" className="hl-primary" onClick={() => apply(draft, size)}>
          Save settings
        </button>
      </footer>
    </div>
  );
}
