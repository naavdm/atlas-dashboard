import { MiniHome } from "./MiniHome";
import { paintGeometry } from "./home-resize";
import { starterHome } from "@shared/atlas-setup";
import { HomePreview } from "./HomePreview";
import { commitDevice } from "./device-drafts";
import { LiveOptions, LiveToolbar, LiveCanvas, type LiveControls } from "./LiveHome";
import { addOrSelect, startDraft, type Draft, type Frame } from "./live-layout";
import { WidgetSettings } from "./WidgetSettings";
import { WidgetOptions } from "./widget-options";

import * as React from "react";
import {
  Move,
  Cloud,
  ChevronDown,
  Redo2,
  LayoutDashboard,
  PanelsTopLeft,
  Monitor,
  Library,
  Plus,
  RotateCcw,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  columns,
  grouped,
  isGauge,
  locationOf,
  standard,
  storageKey,
  visible,
  widgetIds,
  widgets,
  type Layout,
  type Preferences,
  type ScreenRules,
  type Profile,
  type Widget,
} from "./home-layout";
import { WidgetLibrary } from "./WidgetLibrary";
import { LocalClock, QuickNote, FocusTimer } from "./UtilityWidgets";
import "./home-layout.css";
import "./widget-library.css";
import { HomeTemplates } from "./HomeTemplates";
import { homeTemplates, sameLayout } from "./home-templates";
import "./home-templates.css";
import { HomeScreens, useDimensions } from "./HomeScreens";
import {
  activeProfile,
  saveProfile,
  forProfile,
  dimensions,
  profileNames,
  type Dimensions,
} from "./home-screens";
import "./home-screens.css";
import { localStarter, createHomeSync, statusLabels, type HomeSync } from "./home-sync";
import { HomeSyncPanel } from "./HomeSyncPanel";
import "./home-sync.css";

export function useHomeLayout(companyId: string | null | undefined, covered = false) {
  const key = companyId ? storageKey(companyId) : "";
  const sync = React.useMemo(() => createHomeSync(companyId || "", localStarter), [companyId]);
  const state = React.useSyncExternalStore(sync.subscribe, sync.snapshot, sync.snapshot);
  React.useEffect(sync.start, [sync]);
  React.useLayoutEffect(() => sync.cover(covered), [sync, covered]);
  const prefs = state.prefs;
  const [editing, setEditing] = React.useState<{ key: string; size: Dimensions } | null>(null);
  const [session, setSession] = React.useState<{ key: string; profile: Profile | null; draft: Draft } | null>(
    null,
  );
  const [deviceView, setDeviceView] = React.useState<Layout | null>(null);
  const [panel, setPanel] = React.useState<LiveControls["panel"]>(null);
  const opened = !!key && editing?.key === key;
  const size = useDimensions(!opened && prefs.screens?.mode === "auto");
  // Keep the editing target stable during rotation, resizes and software keyboard changes.
  const profile = activeProfile(prefs.screens, opened ? editing.size : size);
  const effective = forProfile(prefs, profile);
  React.useEffect(() => sync.edit(opened), [sync, opened]);
  const save = sync.save;
  const live: LiveControls | null =
    opened && session?.key === key
      ? {
          draft: session.draft,
          profile: session.profile ? profileNames[session.profile] : "Home",
          update: (draft) => setSession({ ...session, draft }),
          panel,
          open: setPanel,
          stale: session.profile !== profile || !sameLayout(session.draft.initial, effective.layout),
          close: (commit) => {
            if (commit) {
              if (session.profile !== profile || !sameLayout(session.draft.initial, effective.layout)) return;
              save(saveProfile(prefs, profile, { ...effective, layout: session.draft.layout }));
              if (sync.snapshot().failed) {
                setSession(null);
                return;
              }
            }
            setSession(null);
            setPanel(null);
            setEditing(null);
            requestAnimationFrame(() =>
              document
                .querySelector<HTMLButtonElement>(".home-layout-trigger")
                ?.focus({ preventScroll: true }),
            );
          },
        }
      : null;
  return {
    profile, sync,
    placeCard: (id: Widget) => {
      const size = dimensions();
      const profile = activeProfile(prefs.screens, size);
      const layout = forProfile(prefs, profile).layout;
      const initial =
        visible(layout, locationOf(layout, id))[0] ?? columns.flatMap((c) => visible(layout, c))[0] ?? id;
      setSession({
        key,
        profile,
        draft: addOrSelect(startDraft(layout, initial), id, locationOf(layout, id)),
      });
      setPanel(null);
      setEditing({ key, size });
    },
    ready: state.status !== "checking" || state.epoch > 0,
    layout: live && panel === "preview" && deviceView ? deviceView : (live?.draft.layout ?? effective.layout),
    live: !!live,
    editing: opened,
    extras: {
      clock: <LocalClock />,
      note: <QuickNote onHome key={key} scope={key} />,
      focus: <FocusTimer onHome key={key} scope={key} />,
    },
    button: live ? (
      <LiveToolbar {...live} />
    ) : (
      <button
        type="button"
        className="home-icon-button home-layout-trigger"
        data-review={state.status === "conflict"}
        disabled={!key}
        title={profile ? "Customize Home · " + profileNames[profile] : "Customize Home"}
        aria-label="Customize Home"
        aria-haspopup="dialog"
        aria-expanded={opened}
        onClick={() => {
          setSession(null);
          setPanel(null);
          setEditing({ key, size: dimensions() });
        }}
      >
        <LayoutDashboard size={16} />
      </button>
    ),
    editor: live ? (
      <>
        {panel === "preview" && (
          <HomePreview
            key={key}
            profile={live.profile}
            prefs={prefs}
            active={session!.profile}
            outer={live.draft}
            display={setDeviceView}
            status={state.failed ? "Browser storage unavailable" : statusLabels[state.status]}
            save={(id, draft) => {
              const next = commitDevice(sync.snapshot().prefs, id, draft);
              if (!next) return false;
              save(next);
              if (session?.profile === id) live.update(startDraft(draft.layout, draft.id));
              return true;
            }}
            back={() => {
              setDeviceView(null);
              setPanel(null);
            }}
          />
        )}
        <LiveCanvas {...live} />
      </>
    ) : opened ? (
      <Editor
        key={key + ":" + (profile ?? "manual") + ":" + state.epoch}
        sync={sync}
        prefs={effective}
        profile={profile}
        manual={prefs}
        launch={(id) => setSession({ key, profile, draft: startDraft(effective.layout, id) })}
        failed={state.failed}
        save={(next) => save(saveProfile(prefs, profile, next))}
        configure={(screens, size) => {
          save({ ...prefs, screens });
          setEditing({ key, size });
        }}
        close={() => setEditing(null)}
      />
    ) : null,
  };
}

type WidgetNodes = Record<Widget, React.ReactNode>;
const developerHome = starterHome("developer").layout;

export function renderHomeGrid(layout: Layout, ready: boolean, nodes: WidgetNodes, live = false) {
  const lanes = columns.filter((c) => visible(layout, c).length);
  // Only compact the unmodified Developer arrangement on short screens.
  // Custom lanes and owner-selected sizes retain their natural height.
  const developer = columns.every((c) => {
    const ids = visible(layout, c);
    const base = developerHome.lanes[c].filter((id) => !developerHome.hidden.includes(id));
    return (
      ids.length === base.length &&
      ids.every(
        (id, i) => id === base[i] && (layout.sizes[id] ?? "medium") === (developerHome.sizes[id] ?? "medium"),
      )
    );
  });
  return (
    <WidgetOptions.Provider value={layout.settings ?? {}}>
      <div
        className="home-grid home-personal-grid"
        ref={(grid) => {
          if (grid) paintGeometry(grid, layout.geometry);
        }}
        data-home-ready={ready}
        inert={!ready || live || undefined}
        aria-hidden={!ready || undefined}
        data-lanes={lanes.length}
        data-developer={developer || undefined}
      >
        {lanes.map((col) => (
          <div className="home-personal-lane" key={col} data-column={col}>
            {grouped(visible(layout, col)).map((group) => {
              const first = group[0];
              function cell(id: Widget) {
                return (
                  <div
                    key={id}
                    className="home-personal-cell"
                    data-widget={id}
                    data-personalize={layout.settings?.[id]?.slice(1).join(" ") || undefined}
                    data-size={layout.sizes[id] || "medium"}
                  >
                    {nodes[id]}
                  </div>
                );
              }
              return isGauge(first) ? (
                <div className="home-personal-dials" key={first} data-count={group.length}>
                  {group.map(cell)}
                </div>
              ) : (
                cell(first)
              );
            })}
          </div>
        ))}
      </div>
    </WidgetOptions.Provider>
  );
}

function Editor({
  launch,
  sync,
  prefs,
  manual,
  profile,
  configure,
  save,
  failed,
  close,
}: {
  sync: HomeSync;
  prefs: Preferences;
  manual: Preferences;
  launch: (id: Widget) => void;
  profile: Profile | null;
  configure: (rules: ScreenRules, size: Dimensions) => void;
  save: (p: Preferences) => void;
  failed: boolean;
  close: () => void;
}) {
  const { layout, templates } = prefs;
  const dialog = React.useRef<HTMLDialogElement>(null);
  const [id, select] = React.useState<Widget>(() => {
    // On a stacked phone layout, the right lane is displayed first.
    const stacked = (document.getElementById("main-content")?.clientWidth ?? window.innerWidth) < 580;
    return (
      (stacked ? visible(layout, "right")[0] : undefined) ??
      visible(layout, "center")[0] ??
      columns.flatMap((c) => visible(layout, c))[0]
    );
  });
  const [history, setHistory] = React.useState<Frame[]>([]);
  const [future, setFuture] = React.useState<Frame[]>([]);
  const [message, setMessage] = React.useState("");
  const [action, setAction] = React.useState<"save" | "reset" | "delete" | null>(null);
  const [view, setView] = React.useState<"settings" | "editor" | "gallery" | "library" | "screens" | "sync">(
    "editor",
  );
  const syncButton = React.useRef<HTMLButtonElement>(null);
  const screensButton = React.useRef<HTMLButtonElement>(null);
  const galleryButton = React.useRef<HTMLButtonElement>(null);
  const library = view === "library";

  const libraryButton = React.useRef<HTMLButtonElement>(null);
  const focusWidget = React.useRef<Widget | undefined>(undefined);
  function backToEditor(focus?: Widget) {
    focusWidget.current = focus;
    setView("editor");
    requestAnimationFrame(() => {
      if (focus) return;
      (view === "settings"
        ? dialog.current?.querySelector<HTMLButtonElement>(".hw-open")
        : view === "sync"
          ? syncButton.current
          : view === "screens"
            ? screensButton.current
            : view === "gallery"
              ? galleryButton.current
              : libraryButton.current
      )?.focus();
    });
  }
  const [name, setName] = React.useState("");
  const current = templates.find((t) => sameLayout(t.layout, layout));
  const baseline = standard;
  const defaultName = "Overview";
  const isDefault = sameLayout(layout, standard);
  const builtIn = homeTemplates.find((t) => sameLayout(t.layout, layout));

  const count = widgetIds.length - layout.hidden.length;
  const exists = templates.some((t) => t.name.toLowerCase() === name.trim().toLowerCase());
  React.useLayoutEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  function update(next: Layout, note: string, focus: Widget = id) {
    if (sameLayout(next, layout)) return;
    setFuture([]);
    setHistory((prev) => [...prev.slice(-29), { layout, id }]);
    save({ ...prefs, layout: next });
    select(next.hidden.includes(focus) ? widgetIds.find((w) => !next.hidden.includes(w))! : focus);
    setMessage(note);
    setAction(null);
  }
  function undo(redo = false) {
    const next = (redo ? future : history).at(-1);
    if (!next) return;
    setHistory(redo ? [...history, { layout, id }] : history.slice(0, -1));
    setFuture(redo ? future.slice(0, -1) : [...future, { layout, id }]);
    save({ ...prefs, layout: next.layout });
    select(next.id);
    setMessage(redo ? "Change redone" : "Change undone");
    return next.id;
  }
  const controls: LiveControls = {
    draft: startDraft(layout, id),
    profile: "Home",
    stale: false,
    update(next) {
      if (sameLayout(layout, next.layout)) select(next.id);
      else update(next.layout, widgets[next.id] + " updated", next.id);
    },
    close,
    undoCompact: undo,
    panel: null,
    open(panel) {
      if (panel === "settings" || panel === "library") setView(panel);
    },
  };
  return (
    <dialog
      className="hl-editor"
      data-mini={view === "editor"}
      ref={dialog}
      aria-labelledby={
        view === "settings"
          ? "hw-heading"
          : view === "sync"
            ? "hy-heading"
            : view === "screens"
              ? "hs-heading"
              : library
                ? "wl-heading"
                : view === "gallery"
                  ? "ht-heading"
                  : "hl-heading"
      }
      onKeyDown={(e) => {
        if (
          view === "editor" &&
          !action &&
          (e.ctrlKey || e.metaKey) &&
          e.key.toLowerCase() === "z" &&
          !e.defaultPrevented
        ) {
          e.preventDefault();
          undo(e.shiftKey);
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (view !== "editor") backToEditor();
        else if (action) setAction(null);
        else close();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      {library && (
        <WidgetLibrary
          layout={layout}
          back={() => backToEditor()}
          choose={(w, c, index) => {
            const next = addOrSelect(controls.draft, w, c, index);
            if (next.layout !== layout) update(next.layout, widgets[w] + " added", w);
            else select(w);
            backToEditor(w);
          }}
        />
      )}
      {view === "settings" && (
        <WidgetSettings
          key={id}
          id={id}
          layout={layout}
          back={() => backToEditor()}
          apply={(next, count) => {
            update(next, count > 1 ? "Style applied to " + count + " widgets" : "Widget settings saved");
            backToEditor();
          }}
        />
      )}
      {view === "sync" && <HomeSyncPanel sync={sync} back={() => backToEditor()} />}
      {view === "screens" && (
        <HomeScreens
          prefs={manual}
          back={() => backToEditor()}
          apply={(rules, screen) => {
            const nextId = activeProfile(rules, screen);
            const next = nextId ? rules.layouts[nextId] : manual.layout;
            if (!sameLayout(layout, next) || profile !== nextId) {
              setHistory([]);
              setFuture([]);
            }
            if (next.hidden.includes(id)) select(widgetIds.find((w) => !next.hidden.includes(w))!);
            configure(rules, screen);
            backToEditor();
          }}
        />
      )}
      {view === "gallery" && (
        <HomeTemplates
          prefs={prefs}
          back={() => backToEditor()}
          apply={(next, name) => {
            update(next, "Applied " + name);
            backToEditor();
          }}
        />
      )}
      <div className="hl-surface" style={view !== "editor" ? { display: "none" } : undefined}>
        <div className="hl-content" inert={!!action || undefined}>
          <header className="hl-header">
            <div className="hl-logo">
              <LayoutDashboard size={22} />
            </div>
            <div>
              <h2 id="hl-heading">Customize Home</h2>
              <p>
                {profile
                  ? (prefs.screens?.mode === "pin" ? "Pinned · " : "Auto · ") + profileNames[profile]
                  : count + " of " + widgetIds.length + " widgets visible"}
              </p>
            </div>
            <button
              type="button"
              className="live-launch"
              aria-label="Edit on Home"
              title="Edit on Home"
              onClick={() => launch(id)}
            >
              <Move size={16} />
              <span>Edit on Home</span>
            </button>
            <button
              type="button"
              ref={libraryButton}
              className="wl-open"
              aria-label="Widget library"
              onClick={() => setView("library")}
            >
              <Library size={17} />
              <span>Widget </span>library
            </button>
            <button
              className="hl-icon"
              type="button"
              title="Close"
              aria-label="Close customization"
              onClick={close}
            >
              <X size={18} />
            </button>
          </header>
          <details className="mini-presets">
            <summary>Layouts &amp; templates</summary>
            <div className="hl-presets">
              <div className="hl-select">
                <select
                  aria-label="Choose layout"
                  value={isDefault ? "standard" : current?.name ? "preset-" + current.name : "custom"}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value === "standard") setAction("reset");
                    else {
                      const preset = templates.find((t) => "preset-" + t.name === value);
                      if (preset) update(preset.layout, "Applied " + preset.name);
                    }
                  }}
                >
                  <option value="standard">{defaultName}</option>
                  {!isDefault && !current && (
                    <option value="custom">{builtIn?.name || "Custom layout"}</option>
                  )}
                  {templates.map((t) => (
                    <option key={t.name} value={"preset-" + t.name}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <ChevronDown size={16} />
              </div>
              <button
                type="button"
                disabled={isDefault || !!current}
                onClick={() => {
                  setAction("save");
                  setName("");
                }}
              >
                <Plus size={16} /> Save as
              </button>
              {current && (
                <button
                  type="button"
                  className="hl-icon"
                  title="Delete saved layout"
                  aria-label="Delete saved layout"
                  onClick={() => setAction("delete")}
                >
                  <Trash2 size={16} />
                </button>
              )}
              <button
                type="button"
                className="hs-open"
                aria-label="Screen layouts"
                ref={screensButton}
                data-active={!!profile}
                onClick={() => setView("screens")}
              >
                <Monitor size={16} />
                Screen layouts
              </button>
              <button
                type="button"
                className="ht-open"
                ref={galleryButton}
                onClick={() => setView("gallery")}
              >
                <PanelsTopLeft size={16} />
                Templates
              </button>
            </div>
          </details>
          <div className="mini-help">
            <span>Drag the top grip to move · Pull an edge to resize</span>
            <span>Arrows to move · Shift to resize</span>
          </div>
          {view === "editor" && <MiniHome controls={controls} focusWidget={focusWidget.current} />}
          <div className="mini-tools live-toolbar">
            <strong>{widgets[id]}</strong>
            <LiveOptions draft={controls.draft} open={controls.open} show={controls.update} />
          </div>
          <footer className="hl-actions">
            <button type="button" disabled={isDefault} onClick={() => setAction("reset")}>
              <RotateCcw size={15} />
              Reset<span> to {defaultName}</span>
            </button>
            <button
              type="button"
              aria-label="Undo"
              title="Undo"
              disabled={!history.length}
              onClick={() => undo()}
            >
              <Undo2 size={16} />
            </button>
            <button
              type="button"
              aria-label="Redo"
              title="Redo"
              disabled={!future.length}
              onClick={() => undo(true)}
            >
              <Redo2 size={16} />
            </button>
            <div
              className="hl-status"
              role="status"
              data-error={failed || sync.snapshot().status === "conflict"}
            >
              <button
                type="button"
                ref={syncButton}
                className="hy-toggle"
                aria-label="Layout sync"
                title="Layout sync"
                onClick={() => setView("sync")}
              >
                <Cloud size={16} />
                {failed ? "Storage unavailable" : statusLabels[sync.snapshot().status]}
              </button>
              <span className="sr-only">{message}</span>
            </div>
            <button className="hl-primary" type="button" onClick={close}>
              Done
            </button>
          </footer>
        </div>
        {action && (
          <div
            className="hl-confirm"
            role="group"
            aria-label="Confirm layout change"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setAction(null);
              }
            }}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (action === "save") {
                  if (!name.trim() || exists) return;
                  save({ ...prefs, templates: [...templates, { name: name.trim(), layout }] });
                } else if (action === "reset") update(baseline, defaultName + " restored");
                else save({ ...prefs, templates: templates.filter((t) => t !== current) });
                setAction(null);
              }}
            >
              <h2>
                {action === "save"
                  ? "Save layout"
                  : action === "reset"
                    ? "Restore " + defaultName + "?"
                    : "Delete saved layout?"}
              </h2>
              {action === "save" ? (
                <>
                  <label>
                    Layout name
                    <input
                      autoFocus
                      maxLength={40}
                      placeholder="Evening, work, weekend…"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  {exists && <p>Choose another name.</p>}
                </>
              ) : (
                <p>
                  {action === "reset"
                    ? "Restore the original widgets, positions, sizes and settings. Saved layouts and data stay intact."
                    : "Remove “" +
                      current?.name +
                      "” from this browser? Home will keep its current arrangement."}
                </p>
              )}
              <div>
                <button autoFocus={action !== "save"} type="button" onClick={() => setAction(null)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="hl-primary"
                  disabled={action === "save" && (!name.trim() || exists)}
                >
                  {action === "reset" ? "Restore " + defaultName : action === "save" ? "Save" : "Delete"}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </dialog>
  );
}
