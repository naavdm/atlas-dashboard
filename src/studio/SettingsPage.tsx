import { CostSettings, SourceSettings } from "./DataSettings";
import { SetupActions } from "./setup/SetupActions";
import { settingsSections, jumpToSetting } from "./sections";
import { widgets } from "../components/home/home-layout";
import { homeWidgetIds } from "@shared/atlas-home-preferences";
import { StoragePanel } from "./StoragePanel";
import { About } from "./About";
import { strategies } from "@shared/tracking";
import { priorities } from "./TaskEdit";
import { useEffect, useState } from "react";
import { Gauge, LayoutPanelLeft, LockKeyhole, Monitor, Settings2, Timer } from "lucide-react";
import { useStudio, preferencesSchema, type Preferences } from "./state";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";
import { RecoveryPanel } from "./RecoveryPanel";
import { Organize, pages } from "./Navigation";
import { useQueryClient } from "@tanstack/react-query";
import { workspaceNameLimit } from "@shared/atlas-setup";
import { workspaceRequest } from "../api/workspace";
import { useAction, endpoint } from "./state";
import { Bell, Globe2, BriefcaseBusiness } from "lucide-react";
import { Palette } from "lucide-react";
import { Region } from "./Region";
import { ClockSettings } from "./WorkCards";
import { topics } from "./Alerts";
import { ErrorLine } from "./ui";
import { Panel, Title, Fold } from "./ui";

function DisplayOptions() {
  const { prefs: p, configure } = useStudio();
  const allowed = p.displayAllowed;
  return (
    <Panel anchor="presentation" title="Display mode" icon={Monitor}>
      <label className="st-check">
        <input
          type="checkbox"
          checked={p.displayAtStartup}
          onChange={(e) => configure({ displayAtStartup: e.target.checked })}
        />
        Start in display mode when opening Home
      </label>
      <label className="st-check">
        <input
          type="checkbox"
          checked={allowed !== null}
          onChange={(e) => configure({ displayAllowed: e.target.checked ? ["clock", "year"] : null })}
        />
        Show selected widgets only
      </label>
      {allowed !== null && (
        <>
          <small>
            This device displays only the selected widgets already on the current Home layout. Widget actions
            and search are disabled in this view. Press Escape or use the exit button to leave it.
          </small>
          <Fold title={"Display selection · " + allowed.length}>
            <div className="st-fields">
              {[...homeWidgetIds]
                .sort((a, b) => widgets[a].localeCompare(widgets[b]))
                .map((id) => (
                  <label key={id} className="st-check">
                    <input
                      type="checkbox"
                      checked={allowed.includes(id)}
                      onChange={(e) =>
                        configure({
                          displayAllowed: e.target.checked
                            ? [...allowed, id]
                            : allowed.filter((k) => k !== id),
                        })
                      }
                    />
                    {widgets[id]}
                  </label>
                ))}
            </div>
          </Fold>
        </>
      )}
      <small>
        Use Shift + D on Home for a distraction-free view. This is a presentation preference. Anyone at the
        device can exit it.
      </small>
    </Panel>
  );
}

function Identity() {
  const { workspace } = useStudio();
  const client = useQueryClient();
  const [name, edit] = useState(workspace.name);
  const a = useAction();
  return (
    <Panel anchor="workspace" title="Workspace" icon={BriefcaseBusiness}>
      <form
        className="st-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          await a.run(async () => {
            const result = await workspaceRequest<{ name: string }>(
              endpoint("recovery", workspace.id),
              "POST",
              { action: "rename", name },
            );
            edit(result.name);
            await client.invalidateQueries({ queryKey: ["workspace"] });
          });
        }}
      >
        <label>
          Workspace name
          <input
            type="text"
            maxLength={workspaceNameLimit}
            required
            value={name}
            onChange={(e) => edit(e.target.value)}
          />
        </label>
        <ErrorLine error={a.error} />
        <div className="st-between">
          <small>Shared across devices connected to this workspace.</small>
          <button className="st-btn" disabled={a.busy || !name.trim() || name.trim() === workspace.name}>
            Rename
          </button>
        </div>
      </form>
      <SetupActions />
      <WorkspaceSwitcher />
    </Panel>
  );
}

declare global {
  interface Window {
    atlasReminders?: { test: () => Promise<string>; notify: () => Promise<string> };
  }
}

function DesktopNotices() {
  const { prefs, configure } = useStudio();
  const [test, setTest] = useState("");
  const bridge = window.atlasReminders;
  if (!bridge) return null;
  const ready = prefs.desktopAlerts || test === "sent" || test === "unconfirmed";
  return (
    <div className="st-stack">
      <strong>Desktop reminders</strong>
      <small>
        When Atlas is in the background, your desktop can show a silent, generic reminder. No task names,
        numbers or account information are included. Keep the app open. Your operating system can delay or
        suppress alerts.
      </small>
      <button
        type="button"
        className="st-btn"
        disabled={test === "checking"}
        onClick={async () => {
          setTest("checking");
          try {
            setTest(await bridge.test());
          } catch {
            setTest("unavailable");
          }
        }}
      >
        Show a test reminder
      </button>
      {test && (
        <small role="status">
          {test === "checking"
            ? "Checking your desktop…"
            : test === "sent" || test === "unconfirmed"
              ? "Check your desktop. Enable this only if you saw the test."
              : test === "busy"
                ? "Wait a few seconds before testing again."
                : test === "shortcut"
                  ? "No matching Start menu shortcut. Repair this installation before trying again."
                  : "Delivery failed. Check desktop notification settings and try again."}
        </small>
      )}
      {ready && (
        <label className="st-check">
          <input
            type="checkbox"
            checked={prefs.desktopAlerts}
            onChange={(e) => configure({ desktopAlerts: e.target.checked })}
          />
          Also remind me on this desktop
        </label>
      )}
      <small>
        Quiet hours, snooze, presentation and privacy settings apply. The test only runs when you request it.
        Your desktop may keep a notification history.
      </small>
    </div>
  );
}

function NotificationSettings() {
  const { prefs: p, configure } = useStudio();
  type Topic = keyof typeof topics;
  const hours = Array.from({ length: 24 }, (_, i) => (
    <option key={i} value={i}>
      {String(i).padStart(2, "0")}:00
    </option>
  ));
  return (
    <Panel anchor="notifications" title="Notifications" icon={Bell}>
      <label className="st-check">
        <input
          type="checkbox"
          checked={p.reminders}
          onChange={(e) => configure({ reminders: e.target.checked, desktopAlerts: false })}
        />
        In-app reminders
      </label>
      <small>Reminders use the selected time zone while Atlas is open. No emails are sent.</small>
      {p.reminders && <DesktopNotices />}
      {p.reminders && (
        <>
          <div className="st-fields">
            {(Object.keys(topics) as Topic[]).map((k) => (
              <label key={k} className="st-check">
                <input
                  type="checkbox"
                  checked={p.reminderItems.includes(k)}
                  onChange={(e) =>
                    configure({
                      reminderItems: e.target.checked
                        ? [...p.reminderItems, k]
                        : p.reminderItems.filter((x) => x !== k),
                    })
                  }
                />
                {topics[k]}
              </label>
            ))}
          </div>
          {p.reminderItems.includes("quota") && (
            <>
              <label>
                Quota remaining
                <select
                  value={p.quotaThreshold}
                  onChange={(e) => configure({ quotaThreshold: +e.target.value })}
                >
                  {[5, 10, 15, 20, 25, 50].map((n) => (
                    <option key={n} value={n}>
                      {n}% or less
                    </option>
                  ))}
                </select>
              </label>
              <small>
                Checks your enabled quota connections while Atlas is open. Expired and unavailable readings
                don’t trigger alerts.
              </small>
            </>
          )}
          <label>
            Notify before timed items
            <select
              value={p.lead}
              onChange={(e) => configure({ lead: +e.target.value as Preferences["lead"] })}
            >
              {[5, 15, 30, 60].map((m) => (
                <option key={m} value={m}>
                  {m} minutes
                </option>
              ))}
            </select>
          </label>
          <div className="st-fields">
            <label>
              Quiet from
              <select value={p.quietStart} onChange={(e) => configure({ quietStart: +e.target.value })}>
                {hours}
              </select>
            </label>
            <label>
              Quiet until
              <select value={p.quietEnd} onChange={(e) => configure({ quietEnd: +e.target.value })}>
                {hours}
              </select>
            </label>
          </div>
          <small>Use the same hour twice to disable quiet hours. The bell still lists reminders.</small>
          <label className="st-check">
            <input
              type="checkbox"
              checked={p.privateAlerts}
              onChange={(e) => configure({ privateAlerts: e.target.checked })}
            />
            Hide titles in notification banners
          </label>
        </>
      )}
    </Panel>
  );
}
export function SettingsPage({ detail }: { detail: string }) {
  useEffect(() => {
    if (!detail) return;
    const frame = requestAnimationFrame(() => jumpToSetting(detail));
    return () => cancelAnimationFrame(frame);
  }, [detail]);
  const { workspace, prefs: p, configure, canAnimate, lightweight, editAppearance } = useStudio();
  const [reset, setReset] = useState(false);
  const [zones, showZones] = useState(false);
  const toggle = (
    key: "contrast" | "keyboard" | "maskHidden" | "hideName" | "coverAtStartup",
    text: string,
  ) => (
    <label className="st-check">
      <input type="checkbox" checked={p[key]} onChange={(e) => configure({ [key]: e.target.checked })} />
      {text}
    </label>
  );
  function choice<K extends keyof Preferences>(key: K, label: string, values: Record<string, string>) {
    return (
      <label>
        {label}
        <select value={String(p[key])} onChange={(e) => configure({ [key]: e.target.value })}>
          {Object.entries(values).map(([v, title]) => (
            <option key={v} value={v}>
              {title}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <>
      <Title
        icon={Settings2}
        title="Settings"
        tools={
          <select
            value=""
            className="st-auto"
            aria-label="Jump to setting"
            onChange={(e) => jumpToSetting(e.target.value)}
          >
            <option value="" disabled>
              Jump to…
            </option>
            {Object.entries(settingsSections).map(([key, [name]]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        }
      >
        Preferences on this device{!p.hideName && " · " + workspace.name}
      </Title>
      <div className="st-split">
        <div className="st-stack">
          <Panel anchor="display" title="Display" icon={Monitor}>
            <fieldset className="st-themes">
              <legend>Theme on this device</legend>
              {(["aurora", "ion"] as const).map((theme) => (
                <label key={theme} className="st-theme" data-style={theme}>
                  <span className="st-swatch" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span>
                    <input
                      type="radio"
                      name="theme"
                      value={theme}
                      checked={p.theme === theme && !p.themes.active}
                      onChange={() => configure({ theme, themes: { ...p.themes, active: null } })}
                    />
                    {theme === "aurora" ? "Aurora" : "Ion"}
                  </span>
                </label>
              ))}
            </fieldset>
            {p.themes.items.length > 0 && (
              <label className="ap-saved">
                Custom theme
                <select
                  aria-label="Custom theme"
                  value={p.themes.active ?? ""}
                  onChange={(e) => {
                    const selected = p.themes.items.find((t) => t.name === e.target.value);
                    configure({
                      theme: selected?.design.base ?? p.theme,
                      themes: { ...p.themes, active: selected?.name ?? null },
                    });
                  }}
                >
                  <option value="">Built-in theme</option>
                  {p.themes.items.map((t) => (
                    <option key={t.name}>{t.name}</option>
                  ))}
                </select>
              </label>
            )}
            <button type="button" className="st-btn" aria-haspopup="dialog" onClick={editAppearance}>
              <Palette size={16} />
              Appearance editor
            </button>
            <div className="st-fields">
              {choice("density", "Text size", { normal: "Responsive", compact: "Compact", large: "Large" })}
              {choice("temperature", "Weather units", { C: "Celsius", F: "Fahrenheit" })}
              {choice("clock", "Header clock", { auto: "System", 12: "12 hours", 24: "24 hours" })}
              {choice("firstDay", "Week begins", { mon: "Monday", sun: "Sunday" })}
            </div>
            {toggle("contrast", "Higher contrast text")}
            <button className="st-btn" onClick={() => showZones(true)}>
              <Globe2 size={15} />
              World clock cities
            </button>
            {zones && <ClockSettings close={() => showZones(false)} />}
            <Region />
          </Panel>
          <DisplayOptions />
          <Panel anchor="defaults" title="Tasks and projects" icon={BriefcaseBusiness}>
            <div className="st-fields">
              {choice("priority", "New task priority", priorities)}
              {choice("method", "New project progress", strategies)}
              {choice("taskView", "Default task view", {
                open: "Open",
                today: "Today",
                upcoming: "Upcoming",
                scheduled: "Scheduled",
                waiting: "Blocked",
                ready: "Ready to start",
                late: "Overdue",
                board: "Board",
                inbox: "Inbox",
                day: "My Day",
                timeline: "Timeline",
                projects: "By project",
                repeat: "Recurring",
                tomorrow: "Tomorrow",
                connected: "Connected",
              })}
            </div>
            <small>
              Defaults apply to new local records. Imported tasks keep the source priority when available.
            </small>
          </Panel>
          <CostSettings />
          <Panel anchor="navigation" title="Navigation" icon={LayoutPanelLeft}>
            {choice("side", "Sidebar position", { left: "Left", right: "Right" })}
            {choice("sidebar", "Sidebar", {
              auto: "Adapt to screen",
              open: "Expanded",
              icons: "Icons only",
              hidden: "Menu button",
            })}
            {choice(
              "startup",
              "Open Atlas on",
              Object.fromEntries(
                pages
                  .filter((i) => preferencesSchema.shape.startup.safeParse(i.id).success)
                  .map((i) => [i.id, i.title]),
              ),
            )}
            <Fold title="Show and reorder pages">
              <Organize />
            </Fold>
            {toggle("keyboard", "Keyboard shortcuts")}
            <p>
              Ctrl or ⌘ + K opens search. Shift + T adds a task, Shift + N a note and Shift + P covers the
              screen. On Home, Shift + D enters display mode. Escape exits.
            </p>
          </Panel>
          <Panel anchor="resources" title="Resources" icon={Gauge}>
            <label>
              Performance mode
              <select
                value={p.motion}
                onChange={(e) => {
                  const motion = e.target.value as Preferences["motion"];
                  configure({
                    motion,
                    ...(motion === "low" && p.refresh === "auto" ? { refresh: "slow" as const } : {}),
                  });
                }}
              >
                <option value="system">Automatic</option>
                <option value="full">Full motion</option>
                <option value="balanced">Balanced</option>
                <option value="low">Low resource</option>
                <option value="still">Motion disabled</option>
              </select>
            </label>
            <small>
              {canAnimate
                ? (lightweight
                    ? "Rings and particles with a still figure."
                    : "Full Digital Twin animation.") + " The Twin pause button takes priority."
                : "Motion paused by your system or display setting."}
            </small>
            <small>
              Automatic matches effects to the breathing loop and uses Balanced on small screens. Full motion
              follows your screen’s refresh rate. Low resource stops effects and reduces automatic refresh.
            </small>
            {p.theme === "aurora" && p.motion === "system" && (
              <label className="st-check">
                <input
                  type="checkbox"
                  checked={p.restTwin}
                  onChange={(e) => configure({ restTwin: e.target.checked })}
                />
                Rest the Digital Twin after one minute of inactivity
              </label>
            )}
            {choice("refresh", "Workspace refresh", {
              auto: "Automatic",
              slow: "Less frequent",
              manual: "Manual",
            })}
            <small>
              Manual stops timer-based checks. Pages still load on open, after edits and when you request a
              refresh. Saved Home layouts sync separately.
            </small>
          </Panel>
          <NotificationSettings />
        </div>
        <div className="st-stack">
          <Identity />
          <Panel anchor="workday" title="Workday" icon={Timer}>
            <div className="st-fields">
              <label>
                Start hour
                <select value={p.startHour} onChange={(e) => configure({ startHour: +e.target.value })}>
                  {Array.from({ length: p.endHour }, (_, i) => (
                    <option key={i} value={i}>
                      {i}:00
                    </option>
                  ))}
                </select>
              </label>
              <label>
                End hour
                <select value={p.endHour} onChange={(e) => configure({ endHour: +e.target.value })}>
                  {Array.from({ length: 24 - p.startHour }, (_, i) => i + p.startHour + 1).map((i) => (
                    <option key={i} value={i}>
                      {i}:00
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <small>Used by scheduling suggestions and the Workday widget on Home.</small>
          </Panel>
          <Panel anchor="privacy" title="Privacy" icon={LockKeyhole}>
            <p>
              Opening with the cover waits to load your widgets until you reveal Atlas. Covering an open
              workspace pauses routine checks and keeps drafts. Anyone at the device can reveal it.
            </p>
            {toggle("hideName", "Hide workspace name in the header")}
            {toggle("coverAtStartup", "Open Atlas with the privacy cover on")}
            {toggle("maskHidden", "Cover Atlas when I switch tabs")}
            <label>
              Cover when idle
              <select value={p.maskIdle} onChange={(e) => configure({ maskIdle: +e.target.value })}>
                {[0, 1, 5, 15, 30, 60].map((m) => (
                  <option key={m} value={m}>
                    {m ? m + " minute" + (m === 1 ? "" : "s") : "Never"}
                  </option>
                ))}
              </select>
            </label>
            <p>
              Use Shift + P to hide or show Atlas. Local files and browser storage can contain private
              information.
            </p>
          </Panel>
          <SourceSettings />
          <StoragePanel />
          <div id="st-recovery">
            <RecoveryPanel />
          </div>
          <About />
          <Panel anchor="reset" title="Device preferences">
            <p>
              Reset the theme, text size, sidebar and startup page. Keep your saved themes, Home layouts,
              privacy choices and other preferences.
            </p>
            {reset ? (
              <div className="st-tools">
                <button
                  className="st-btn danger"
                  onClick={() => {
                    const { theme, density, side, sidebar, order, hidden, startup } = preferencesSchema.parse(
                      {},
                    );
                    configure({
                      theme,
                      density,
                      side,
                      sidebar,
                      order,
                      hidden,
                      startup,
                      themes: { ...p.themes, active: null },
                    });
                    setReset(false);
                  }}
                >
                  Reset preferences
                </button>
                <button className="st-btn" onClick={() => setReset(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button className="st-btn" onClick={() => setReset(true)}>
                Restore defaults
              </button>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
