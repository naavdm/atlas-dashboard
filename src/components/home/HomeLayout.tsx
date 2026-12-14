
import { HomePreview } from "./HomePreview";
import { commitDevice } from "./device-drafts";
import { LiveToolbar, LiveCanvas, type LiveControls } from "./LiveHome";
import { startDraft, type Draft } from "./live-layout";
import { WidgetSettings } from "./WidgetSettings";
import { WidgetOptions } from "./widget-options";

import * as React from "react";
import {
  Move,
  Settings2,
  ArrowDown,
  ArrowUp,
  Cloud,
  ChevronDown,
  EyeOff,
  GripVertical,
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
  setWidgetChoices,
  locationOf,
  moveWidget,
  resizeWidget,
  sizes,
  standard,
  storageKey,
  toggleWidget,
  visible,
  widgetIds,
  widgets,
  type Column,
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

export function useHomeLayout(companyId: string | null | undefined) {
  const key = companyId ? storageKey(companyId) : "";
  const sync = React.useMemo(() => createHomeSync(companyId || "", localStarter), [companyId]);
  const state = React.useSyncExternalStore(sync.subscribe, sync.snapshot, sync.snapshot);
  React.useEffect(sync.start, [sync]);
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
    ready: state.status !== "checking" || state.epoch > 0,
    layout: live && panel === "preview" && deviceView ? deviceView : (live?.draft.layout ?? effective.layout),
    live: !!live,
    extras: {
      clock: <LocalClock />,
      note: <QuickNote key={key} scope={key} />,
      focus: <FocusTimer key={key} scope={key} />,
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

export function renderHomeGrid(layout: Layout, ready: boolean, nodes: WidgetNodes, live = false) {
  const lanes = columns.filter((c) => visible(layout, c).length);
  return (
    <WidgetOptions.Provider value={layout.settings ?? {}}>
      <div
        className="home-grid home-personal-grid"
        data-home-ready={ready}
        inert={!ready || live || undefined}
        aria-hidden={!ready || undefined}
        data-lanes={lanes.length}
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

type Drop = { col: Column; target?: Widget; after?: boolean };
type Drag = { id: Widget; x: number; y: number; pointer: number };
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
  const [id, select] = React.useState<Widget>(
    () => visible(layout, "center")[0] || widgetIds.find((w) => !layout.hidden.includes(w))!,
  );
  const [history, setHistory] = React.useState<Layout[]>([]);
  const [message, setMessage] = React.useState("");
  const [action, setAction] = React.useState<"save" | "reset" | "delete" | null>(null);
  const [view, setView] = React.useState<"settings" | "editor" | "gallery" | "library" | "screens" | "sync">(
    "editor",
  );
  const syncButton = React.useRef<HTMLButtonElement>(null);
  const screensButton = React.useRef<HTMLButtonElement>(null);
  const galleryButton = React.useRef<HTMLButtonElement>(null);
  const library = view === "library";
  const settingsButton = React.useRef<HTMLButtonElement>(null);
  const libraryButton = React.useRef<HTMLButtonElement>(null);
  function backToEditor(focus?: Widget) {
    setView("editor");
    requestAnimationFrame(() => {
      const tile = focus && dialog.current?.querySelector<HTMLButtonElement>('[data-tile="' + focus + '"]');
      (
        tile ||
        (view === "settings"
          ? settingsButton.current
          : view === "sync"
            ? syncButton.current
            : view === "screens"
              ? screensButton.current
              : view === "gallery"
                ? galleryButton.current
                : libraryButton.current)
      )?.focus();
    });
  }
  const [name, setName] = React.useState("");
  const [drop, setDrop] = React.useState<Drop | null>(null);
  const drag = React.useRef<Drag | null>(null);
  const preview = React.useRef<HTMLDivElement>(null);
  const col = locationOf(layout, id);
  const list = visible(layout, col),
    index = list.indexOf(id);
  const size = layout.sizes[id] || "medium";
  const current = templates.find((t) => sameLayout(t.layout, layout));
  const baseline = standard;
  const defaultName = "Overview";
  const isDefault = sameLayout(layout, standard);
  const builtIn = homeTemplates.find((t) => sameLayout(t.layout, layout));
  const hidden = layout.hidden.includes(id);
  const count = widgetIds.length - layout.hidden.length;
  const exists = templates.some((t) => t.name.toLowerCase() === name.trim().toLowerCase());
  React.useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  function update(next: Layout, note: string, focus: Widget = id) {
    if (sameLayout(next, layout)) return;
    setHistory((prev) => [...prev.slice(-29), layout]);
    save({ ...prefs, layout: next });
    select(next.hidden.includes(focus) ? widgetIds.find((w) => !next.hidden.includes(w))! : focus);
    setMessage(note);
    setAction(null);
  }
  function move(w: Widget, d: Drop) {
    update(moveWidget(layout, w, d.col, d.target, d.after), widgets[w] + " moved to " + d.col, w);
  }
  function dropAt(e: React.PointerEvent): Drop | null {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const lane = el?.closest<HTMLElement>("[data-drop-lane]");
    if (!lane || !dialog.current?.contains(lane)) return null;
    const target = el?.closest<HTMLElement>("[data-tile]");
    return {
      col: lane.dataset.dropLane as Column,
      target: target?.dataset.tile as Widget | undefined,
      after: !!target && e.clientY > target.getBoundingClientRect().top + target.offsetHeight / 2,
    };
  }
  function cancelDrag() {
    drag.current = null;
    setDrop(null);
    if (preview.current) preview.current.hidden = true;
  }
  function pointerMove(e: React.PointerEvent) {
    const from = drag.current;
    if (!from || from.pointer !== e.pointerId) return;
    const ghost = preview.current!;
    if (ghost.hidden && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 5) return;
    ghost.hidden = false;
    ghost.textContent = widgets[from.id];
    ghost.style.transform =
      "translate(" + Math.min(e.clientX + 10, window.innerWidth - 176) + "px," + (e.clientY + 10) + "px)";
    setDrop(dropAt(e));
  }
  function pointerUp(e: React.PointerEvent) {
    const from = drag.current;
    if (!from || from.pointer !== e.pointerId) return;
    const target = dropAt(e);
    if (!preview.current?.hidden && target) move(from.id, target);
    cancelDrag();
  }
  const tile = (w: Widget) => {
    const hint = drop?.target === w && drag.current?.id !== w ? (drop.after ? "after" : "before") : undefined;
    return (
      <button
        type="button"
        className="hl-tile"
        key={w}
        data-tile={w}
        aria-pressed={id === w}
        aria-label={widgets[w]}
        data-drop={hint}
        data-size={layout.sizes[w] || "medium"}
        onClick={() => select(w)}
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return;
          if (e.pointerType === "touch" && !(e.target as Element).closest(".hl-grip")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { id: w, x: e.clientX, y: e.clientY, pointer: e.pointerId };
          select(w);
        }}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
        onPointerCancel={cancelDrag}
        onLostPointerCapture={cancelDrag}
      >
        <span className="hl-grip">
          <GripVertical size={16} />
        </span>
        <span>{widgets[w]}</span>
        <small>{(layout.sizes[w] || "medium")[0].toUpperCase()}</small>
      </button>
    );
  };
  const hiddenStandard = layout.hidden.filter((w) => !baseline.hidden.includes(w));
  return (
    <dialog
      className="hl-editor"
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
          choose={(w, c) => {
            if (layout.hidden.includes(w)) {
              const next = toggleWidget(layout, w);
              update(locationOf(next, w) === c ? next : moveWidget(next, w, c), widgets[w] + " added", w);
            } else select(w);
            backToEditor(w);
          }}
        />
      )}
      {view === "settings" && (
        <WidgetSettings
          key={id}
          id={id}
          initial={layout.settings?.[id]}
          back={() => backToEditor()}
          apply={(choices) => {
            update(setWidgetChoices(layout, id, choices), widgets[id] + " settings saved");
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
            if (!sameLayout(layout, next) || profile !== nextId) setHistory([]);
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
          <div className="hl-scroll">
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
            <div className="hl-board">
              {columns.map((c) => (
                <section
                  key={c}
                  className="hl-lane"
                  data-drop-lane={c}
                  data-over={drop?.col === c && !drop.target}
                >
                  <h3>{c}</h3>
                  {visible(layout, c).map(tile)}
                  {!visible(layout, c).length && <p>Drop here</p>}
                </section>
              ))}
            </div>
            {hiddenStandard.length > 0 && (
              <div className="hl-library">
                <h3>Hidden</h3>
                {hiddenStandard.map((w) => (
                  <button
                    type="button"
                    key={w}
                    aria-label={"Show " + widgets[w]}
                    onClick={() => update(toggleWidget(layout, w), widgets[w] + " shown", w)}
                  >
                    <Plus size={14} />
                    {widgets[w]}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="hl-tools">
            <div className="hl-selection">
              <strong>{widgets[id]}</strong>
              <button
                type="button"
                className="hw-open"
                ref={settingsButton}
                onClick={() => setView("settings")}
              >
                <Settings2 size={15} />
                Settings
              </button>
              <button
                type="button"
                disabled={count === 1 && !hidden}
                title={count === 1 ? "Keep one widget visible" : undefined}
                onClick={() =>
                  update(toggleWidget(layout, id), widgets[id] + (hidden ? " shown" : " hidden"))
                }
              >
                {hidden ? <Plus size={15} /> : <EyeOff size={15} />}
                {hidden ? "Show" : "Hide"}
              </button>
            </div>
            <div className="hl-options">
              <div>
                <h3>Size</h3>
                <div className="hl-group">
                  {sizes.map((s) => (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={s === size}
                      onClick={() => update(resizeWidget(layout, id, s), widgets[id] + " set to " + s)}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <h3>Column</h3>
                <div className="hl-group">
                  {columns.map((c) => (
                    <button
                      type="button"
                      key={c}
                      aria-pressed={c === col}
                      onClick={() => {
                        if (c !== col) move(id, { col: c });
                      }}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <h3>Move</h3>
                <div className="hl-group">
                  <button
                    type="button"
                    disabled={index <= 0}
                    aria-label="Move up"
                    onClick={() => move(id, { col, target: list[index - 1] })}
                  >
                    <ArrowUp size={16} />
                  </button>
                  <button
                    type="button"
                    aria-label="Move down"
                    disabled={index < 0 || index >= list.length - 1}
                    onClick={() => move(id, { col, target: list[index + 1], after: true })}
                  >
                    <ArrowDown size={16} />
                  </button>
                </div>
              </div>
            </div>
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
              onClick={() => {
                const last = history[history.length - 1];
                setHistory(history.slice(0, -1));
                save({ ...prefs, layout: last });
                if (last.hidden.includes(id)) select(widgetIds.find((w) => !last.hidden.includes(w))!);
                setMessage("Change undone");
              }}
            >
              <Undo2 size={16} />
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
                  {action === "reset" ? "Restore " + (defaultName) : action === "save" ? "Save" : "Delete"}
                </button>
              </div>
            </form>
          </div>
        )}
        <div className="hl-ghost" ref={preview} hidden />
      </div>
    </dialog>
  );
}
