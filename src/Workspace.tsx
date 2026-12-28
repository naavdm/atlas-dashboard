import { hosted, HostConnection, useHostLink } from "./studio/HostConnection";
import { Assistant } from "./assistant/Assistant";
import { useQuotaArchive } from "./components/home/useQuotaHistory";
import { useDesktopQuota } from "./studio/quota-access";
import { useQueryClient } from "@tanstack/react-query";
import { PreviewNodes } from "./components/home/widget-options";
import { ExportWarning } from "./studio/ExportWarning";
import { GuideHost } from "./studio/Guide";
import { HomeTwin } from "./components/home/HomeTwin";
import { useEffect, useLayoutEffect, useState } from "react";
import { HomeProjects } from "./components/home/HomeProjects";
import { HomeSuggestions } from "./studio/setup/HomeSuggestions";
import { SetupWizard } from "./studio/setup/SetupWizard";
import { DayLauncher } from "./studio/DayPlan";
import { HomeTodos, type PlanJump } from "./components/home/HomeTodos";
import { HomeCalendar } from "./components/home/HomeCalendar";
import { CustomWidget } from "./components/home/CustomWidget";
import { AiQuota } from "./components/home/AiQuota";
import { Circle, Menu, Monitor, Minimize2, EyeOff, Search, RefreshCw } from "lucide-react";
import { useHomeLayout, renderHomeGrid } from "./components/home/HomeLayout";
import { Dial } from "./studio/Card";
import { additions } from "./studio/HomeCards";
import { HomeDeadlines } from "./components/home/HomeDeadlines";
import { yearProgress } from "./lib/atlas-home";
import { useAtlasLaunchReady } from "./lib/atlas-launch";

import { Availability } from "./studio/Availability";
import { Alerts } from "./studio/Alerts";
import { ScreenCover, useAutoCover } from "./studio/Privacy";
import { ConnectionSync } from "./studio/connections";
import { columns, visible } from "./components/home/home-layout";
import { Studio, storedPreferences, useDevice, useMedia, useRoute, type Workspace } from "./studio/state";
import { Sidebar, Palette, pages } from "./studio/Navigation";
import { FocusHistory } from "./studio/TimePage";
import "./studio/studio.css";
import "./studio/overview.css";
import "./aurora.css";
import { Palette as Paint } from "lucide-react";
import { activeDesign, paintDesign } from "./studio/appearance";
import { AppearanceEditor } from "./studio/AppearanceEditor";
import "./studio/appearance.css";
import "./studio/dialogs.css";
import "./studio/top-three.css";

export function Home({ workspace }: { workspace: Workspace }) {
  useDesktopQuota(workspace);
  // At first launch there's no draft to keep alive. Wait before mounting
  // any widgets, their readers, or a page linked in the address bar.
  const [cover, setCover] = useState(() => {
    const prefs = storedPreferences(workspace.id);
    return prefs.coverAtStartup || (prefs.maskHidden && document.hidden) ? prefs : null;
  });
  const reveal = () => {
    document.dispatchEvent(new Event("atlas:launch-start"));
    setCover(null);
  };
  useAtlasLaunchReady(!!cover);
  useLayoutEffect(() => {
    if (!cover) return;
    document.title = "Private · Atlas";
    paintDesign(document, cover.theme, activeDesign(cover.themes));
    function shortcut(e: KeyboardEvent) {
      if (
        !e.repeat &&
        !e.defaultPrevented &&
        e.shiftKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        e.key.toLowerCase() === "p"
      ) {
        e.preventDefault();
        reveal();
      }
    }
    if (cover.keyboard) window.addEventListener("keydown", shortcut);
    return () => {
      window.removeEventListener("keydown", shortcut);
      paintDesign(document, "ion");
    };
  }, [cover]);
  return cover ? (
    <div
      className="atlas-home-shell atlas-local-shell"
      data-private="true"
      data-contrast={cover.contrast}
      data-density={cover.density}
    >
      <ScreenCover reveal={reveal} />
    </div>
  ) : (
    <Dashboard workspace={workspace} />
  );
}

function Dashboard({ workspace }: { workspace: Workspace }) {
  const client = useQueryClient();
  // Later covers preserve in-progress forms and timer receipts.
  const [masked, setMask] = useState(false);
  const link = useHostLink(workspace.id, masked);
  const layout = useHomeLayout(workspace.id, masked);
  const [display, setDisplay] = useState(() => {
    const saved = storedPreferences(workspace.id);
    return saved.displayAtStartup && (location.hash ? location.hash === "#home" : saved.startup === "home");
  });
  const [plan, showPlan] = useState<PlanJump>();
  const [setup, openSetup] = useState<"guided" | "ai" | undefined>(() =>
    location.hash === "#home/start-guided" ? "guided" : location.hash === "#home/start-ai" ? "ai" : undefined,
  );
  const [planning, planNext] = useState(false);
  const [appearance, editAppearance] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [search, setSearch] = useState<boolean | "task" | "note">(false);
  const [refreshing, refresh] = useState(false);
  const device = useDevice(workspace, masked);
  const { prefs, configure, now, timeZone, canAnimate } = device;
  useQuotaArchive(workspace.id, prefs.keepQuota && prefs.quotaArchive && !masked && !workspace.preview);
  // Include portals and the cloned Home editor in the device theme before first paint.
  useLayoutEffect(() => {
    paintDesign(document, prefs.theme, activeDesign(prefs.themes));
    return () => paintDesign(document, "ion");
  }, [prefs.theme, prefs.themes]);
  useAutoCover(prefs, masked, setMask);
  const route = useRoute(prefs.startup);
  const active = pages.find((p) => p.id === route.key) ?? pages[0];
  const Page = active.screen;
  const mobile = useMedia("(max-width: 1000px)");
  const wide = useMedia("(min-width: 1610px)");
  const overlay = mobile || prefs.sidebar === "hidden";
  const expanded = prefs.sidebar === "open" || (prefs.sidebar === "auto" && wide);
  const [loaded, setLoaded] = useState(false);
  const allowed = display ? prefs.displayAllowed : null;
  const presentation = allowed !== null;
  const shown = allowed
    ? {
        ...layout.layout,
        hidden: [
          ...layout.layout.hidden,
          ...columns.flatMap((c) => visible(layout.layout, c)).filter((w) => !allowed.includes(w)),
        ],
      }
    : layout.layout;
  const empty = presentation && !columns.some((c) => visible(shown, c).length);
  const ready = layout.ready && (loaded || !!Page || empty || shown.hidden.includes("deadline"));
  // A sync check or a newly added Deadline can briefly unset ready. Once
  // open, the wizard owns its review until the owner closes it.
  const [launched, markLaunched] = useState(false);
  useEffect(() => {
    if (ready && !masked) markLaunched(true);
  }, [ready, masked]);
  useAtlasLaunchReady(ready);
  useEffect(() => {
    document.title = (masked ? "Private" : active.title) + " · Atlas";
  }, [active, masked]);
  useLayoutEffect(() => {
    document.getElementById("main-content")?.scrollTo(0, 0);
    document.querySelector<HTMLElement>("#main-content h1")?.focus({ preventScroll: true });
    showPlan(undefined);
    editAppearance(false);
    setDrawer(false);
    setSearch(false);
    if (Page) setDisplay(false);
  }, [active]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (masked && prefs.keyboard && e.shiftKey && e.key.toLowerCase() === "p" && !e.repeat) {
        setMask(false);
        return;
      }
      if (e.defaultPrevented || layout.live || document.querySelector("dialog[open]") || e.repeat) return;
      if (e.key === "Escape" && display) {
        setDisplay(false);
        return;
      }
      if (
        prefs.keyboard &&
        e.shiftKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        !(e.target as HTMLElement)?.closest("input,textarea,select,[contenteditable=true]")
      ) {
        if (e.key.toLowerCase() === "p") setMask((v) => !v);
        if (!masked && !presentation && !e.isComposing && ["t", "n"].includes(e.key.toLowerCase())) {
          e.preventDefault();
          setSearch(e.key.toLowerCase() === "t" ? "task" : "note");
        }
        if (e.key.toLowerCase() === "d" && !Page && !masked) setDisplay((v) => !v);
      }
      if (
        prefs.keyboard &&
        !masked &&
        !presentation &&
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "k"
      ) {
        e.preventDefault();
        setSearch(true);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [Page, display, masked, layout.live, prefs.keyboard, presentation]);
  const progress = yearProgress(now, timeZone);
  const nodes = {
    ...layout.extras,
    ...additions,
    twin: (
      <HomeTwin
        companyId={workspace.id}
        canAnimate={canAnimate && !layout.editing && !appearance && !setup}
        balanced={device.lightweight}
      />
    ),
    projects: <HomeProjects companyId={workspace.id} now={now} />,
    todos: <HomeTodos companyId={workspace.id} now={now} jump={layout.editing ? undefined : plan} />,
    calendar: <HomeCalendar />,
    custom: <CustomWidget now={now} start={prefs.startHour} finish={prefs.endHour} />,
    quota: <AiQuota onHome sources={workspace.quotaSources} companyId={workspace.id} now={now} />,
    year: (
      <Dial
        widget="year"
        value={progress.percent + "%"}
        detail={"Day " + progress.elapsed}
        percent={progress.percent}
      />
    ),
    deadline: (
      <HomeDeadlines
        companyId={workspace.id}
        now={now}
        onReady={setLoaded}
        renderGauge={(props) => <Dial widget="deadline" {...props} />}
      />
    ),
  };
  return (
    <Studio.Provider
      value={{
        ...device,
        openSetup,
        homeSuggestions:
          ((ready && !masked) || launched) && !layout.editing ? (
            <HomeSuggestions home={layout} nodes={nodes} />
          ) : null,
        editAppearance: () => editAppearance(true),
        inDisplay: display,
        placeCard: (id) => {
          location.hash = "home";
          layout.placeCard(id);
        },
      }}
    >
      <div
        className="atlas-home-shell atlas-local-shell"
        onClickCapture={(event) => {
          // Some engines leave clicked buttons unfocused. Set the trigger
          // before showModal() stores the element to restore on Escape.
          if (event.detail === 0 || !(event.target instanceof Element)) return;
          const trigger = event.target.closest("button");
          if (trigger && !trigger.disabled && document.activeElement !== trigger)
            trigger.focus({ preventScroll: true });
        }}
        data-density={prefs.density}
        data-display={display}
        data-contrast={prefs.contrast}
        data-private={masked}
        data-motion={prefs.motion}
        data-side={prefs.side}
      >
        {!masked && <ExportWarning />}
        <GuideHost disabled={masked || presentation || layout.live} keys={prefs.keyboard} />
        {masked && <ScreenCover reveal={() => setMask(false)} />}
        {!masked && <ConnectionSync />}
        {((ready && !masked) || launched) && !layout.editing && setup && (
          <SetupWizard
            mode={setup}
            switchMode={openSetup}
            home={layout}
            nodes={nodes}
            close={(next) => {
              openSetup(undefined);
              if (location.hash.startsWith("#home/start-")) history.replaceState(null, "", "#home");
              if (next === "plan") planNext(true);
              if (next) setDisplay(false);
              if (next) location.hash = next === "plan" ? "home" : next;
            }}
          />
        )}
        <button className="st-skip" onClick={() => document.getElementById("main-content")?.focus()}>
          Skip to content
        </button>
        {display ? (
          <button
            className="st-display-exit home-icon-button"
            aria-label="Exit display mode"
            title="Exit display mode (Esc)"
            onClick={() => setDisplay(false)}
          >
            <Minimize2 size={18} />
          </button>
        ) : (
          <header className="home-switcher atlas-local-header">
            <div className="atlas-local-brand">
              {overlay && (
                <button
                  className="home-icon-button st-menu"
                  aria-label="Open navigation"
                  onClick={() => setDrawer(true)}
                >
                  <Menu size={18} />
                </button>
              )}
              <div className="st-wordmark">
                <img src="/atlas/brand/atlas-wordmark.svg" alt="Atlas" width="124" height="26" />
                {workspace.preview && <small>Preview</small>}
              </div>
              {workspace.preview ? (
                <span title="Isolated private preview · Use test data only">
                  Preview{!prefs.hideName && " · " + workspace.name}
                </span>
              ) : (
                !prefs.hideName && <span title={workspace.name}>{workspace.name}</span>
              )}
            </div>
            <div id="home-toolbar-slot">
              <div className="home-toolbar">
                {!Page && !layout.editing && ready && (
                  <DayLauncher
                    requestOpen={planning}
                    opened={() => planNext(false)}
                    hasWidget={columns.some((c) => visible(shown, c).includes("todos"))}
                    showPlan={showPlan}
                  />
                )}
                {hosted && !masked && <HostConnection link={link} />}
                <time className="home-toolbar-date" title={timeZone}>
                  {new Date(now).toLocaleDateString([], {
                    timeZone,
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                  })}
                  <span>
                    {new Date(now).toLocaleTimeString([], {
                      timeZone,
                      hour: "2-digit",
                      minute: "2-digit",
                      hourCycle: prefs.clock === "12" ? "h12" : prefs.clock === "24" ? "h23" : undefined,
                    })}
                  </span>
                </time>
                <button
                  className="home-icon-button st-secondary"
                  title="Refresh workspace"
                  aria-label="Refresh workspace"
                  aria-busy={refreshing}
                  disabled={refreshing}
                  onClick={async () => {
                    refresh(true);
                    try {
                      await client.invalidateQueries({ queryKey: ["atlas-home"] });
                    } finally {
                      refresh(false);
                    }
                  }}
                >
                  <RefreshCw size={17} />
                </button>
                <button
                  className="home-icon-button"
                  aria-label="Search Atlas"
                  title="Search Atlas (Ctrl + K)"
                  onClick={() => setSearch(true)}
                >
                  <Search size={17} />
                </button>
                {!masked && (ready || launched) && !layout.live && !presentation && (
                  <Assistant key={workspace.id} workspace={workspace.id} hours={{zone:timeZone,startHour:prefs.startHour,endHour:prefs.endHour,refresh:prefs.refresh}} home={!Page} detail={route.key === "projects" ? route.detail : ""} />
                )}
                {prefs.reminders && <Alerts display={display} />}
                <button
                  className="home-icon-button st-privacy"
                  aria-label="Privacy mode"
                  title="Privacy mode (Shift + P)"
                  onClick={() => setMask(true)}
                >
                  <EyeOff size={17} />
                </button>
                {!Page && (
                  <button
                    className="home-icon-button st-secondary"
                    aria-label="Display mode"
                    title="Display mode (Shift + D)"
                    onClick={() => setDisplay(true)}
                  >
                    <Monitor size={17} />
                  </button>
                )}
                {!layout.live && (
                  <button
                    type="button"
                    className="home-icon-button st-appearance"
                    aria-haspopup="dialog"
                    aria-label="Edit appearance"
                    title="Edit appearance"
                    onClick={() => editAppearance(true)}
                  >
                    <Paint size={17} />
                  </button>
                )}
                {!Page && layout.button}
              </div>
            </div>
          </header>
        )}
        {appearance && <AppearanceEditor page={active.title} close={() => editAppearance(false)} />}
        <Availability />
        <FocusHistory />
        {device.failed && <p role="alert">Preferences couldn’t be saved to this device.</p>}
        <div className="st-shell">
          {!display && !layout.live && (!overlay || drawer) && (
            <Sidebar
              current={active.id}
              drawer={overlay}
              expanded={expanded}
              close={() => setDrawer(false)}
              toggle={() => configure({ sidebar: expanded ? "icons" : "open" })}
            />
          )}
          {search && (
            <Palette
              planDay={() => {
                setDisplay(false);
                planNext(true);
                location.hash = "home";
              }}
              initial={typeof search === "string" ? search : undefined}
              close={() => setSearch(false)}
            />
          )}
          <main id="main-content" tabIndex={-1}>
            {Page ? (
              <div className="studio st-page" data-section={route.key}>
                <Page
                  key={
                    ["usage", "integrations"].includes(active.id) ? active.id + "/" + route.detail : active.id
                  }
                  detail={route.detail}
                />
              </div>
            ) : (
              <div className="atlas-home">
                <h1 className="sr-only" tabIndex={-1}>
                  Home
                </h1>
                <PreviewNodes.Provider value={nodes}>{layout.editor}</PreviewNodes.Provider>
                {empty ? (
                  <div className="studio st-page">
                    <p>
                      No selected widgets are visible on this screen profile. Exit display mode to change the
                      selection in Settings.
                    </p>
                  </div>
                ) : (
                  renderHomeGrid(shown, ready, nodes, layout.live || presentation)
                )}
                <footer className="home-footer">
                  <span>
                    <Circle size={9} /> ATLAS　/ HOME
                  </span>
                  <span>{workspace.preview ? "Private preview · Test data only" : hosted ? "Atlas Host · " + link : "Local workspace"}</span>
                </footer>
              </div>
            )}
          </main>
        </div>
      </div>
    </Studio.Provider>
  );
}

export { ImportBackup } from "./studio/ImportBackup";
export { Guide } from "./studio/Guide";
export { StartupRecoveryPage } from "./pages/StartupRecoveryPage";
export { GuideHost };
