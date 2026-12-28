import { PairingInbox } from "../studio/PairingInbox";
import { useState, type FormEvent } from "react";
import {
  ArchiveRestore,
  ArrowRight,
  ArrowLeft,
  RefreshCw,
  ChevronRight,
  LayoutGrid,
  SlidersHorizontal,
  Sparkles,
  CalendarDays,
  Check,
  HardDrive,
  PersonStanding,
  Folder,
  ListChecks,
  StickyNote,
  Sun,
  Timer,
} from "lucide-react";
import {
  starterColumns,
  starterHome,
  starterIds,
  workspaceNameLimit,
  type AtlasSetupResult,
  type StarterId,
} from "@shared/atlas-setup";
import { workspaceRequest, WorkspaceRequestError } from "../api/workspace";
import { storageKey } from "../components/home/home-layout";
import { useAtlasLaunchReady } from "../lib/atlas-launch";
import "./atlas-setup.css";
import "./welcome.css";

import { isCard } from "@shared/cards";
import { cardIcons } from "../studio/icons";
import { starterLabels as layouts } from "../components/home/local-home";

function SymbolCard({ name }: { name: string }) {
  if (!isCard(name)) return null;
  const Icon = cardIcons[name];
  return <Icon size={13} />;
}
function Miniature({ id }: { id: StarterId }) {
  return (
    <span className="as-preview" aria-hidden="true">
      {Object.entries(starterColumns[id]).map(
        ([lane, widgets]) =>
          widgets.length > 0 && (
            <span className="as-lane" key={lane}>
              {widgets.map((widget) => (
                <span className={"as-mini as-" + widget} key={widget}>
                  <SymbolCard name={widget} />
                  {widget === "quota" && (
                    <>
                      <i />
                      <i />
                    </>
                  )}
                  {widget === "custom" && (
                    <>
                      <Sun size={13} />
                      <i />
                    </>
                  )}
                  {widget === "clock" && (
                    <>
                      <i />
                      <i />
                    </>
                  )}
                  {widget === "twin" && <PersonStanding size={20} />}
                  {widget === "projects" && <Folder size={16} />}
                  {widget === "todos" && <ListChecks size={17} />}
                  {widget === "calendar" && <CalendarDays size={17} />}
                  {widget === "note" && (
                    <>
                      <StickyNote size={13} />
                      <i />
                      <i />
                      <i />
                    </>
                  )}
                  {widget === "focus" && (
                    <>
                      <Timer size={14} />
                      25:00
                    </>
                  )}
                  {(widget === "year" || widget === "deadline") && <i />}
                </span>
              ))}
            </span>
          ),
      )}
    </span>
  );
}

function Mark() {
  return (
    <div className="as-mark">
      <img src="/atlas/icon.svg" width="38" height="38" alt="" />
      <img src="/atlas/brand/atlas-wordmark.svg" width="120" alt="Atlas" />
    </div>
  );
}

export function WorkspaceProblem({
  waiting = false,
  check,
  exists = false,
  opening = false,
  error,
}: {
  waiting?: boolean;
  check: () => void;
  exists?: boolean;
  opening?: boolean;
  error?: string;
}) {
  useAtlasLaunchReady(true);
  const remote = !!document.documentElement.dataset.atlasHost || document.documentElement.dataset.atlasPreview === "true";
  return (
    <main className="atlas-setup as-welcome">
      <section className="as-landing" aria-labelledby="as-problem">
        <div className="as-horizon" aria-hidden="true" />
        <div className="as-welcome-content">
          <Mark />
          <div className="as-greeting">
            <h1 id="as-problem">
              {opening
                ? "Finish opening Home"
                : exists
                  ? "A workspace already exists"
                  : "Can’t reach your workspace"}
            </h1>
            <p role="status">
              {error ||
                (opening
                  ? waiting
                    ? "Opening your workspace…"
                    : "Your setup is saved. Check free space and folder access, then try opening Home again."
                  : waiting
                    ? "Checking the connection…"
                    : exists
                      ? "Atlas found a workspace on this computer. Open it to continue."
                      : remote
                        ? "Make sure this device is connected to Tailscale and the computer running Atlas is online."
                        : "Check that Atlas is running. You can try again here without starting setup over.")}
            </p>
          </div>
          <div className="as-choices">
            <button type="button" disabled={waiting} onClick={check}>
              <RefreshCw aria-hidden />
              <strong>{opening || exists ? "Open Home" : "Try again"}</strong>
              <ChevronRight aria-hidden />
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}

export function AtlasSetupPage({ restore, check }: { restore: () => void; check: () => void }) {
  useAtlasLaunchReady(true);
  const hosted = !!document.documentElement.dataset.atlasHost;
  const preview = document.documentElement.dataset.atlasPreview === "true";
  const [name, setName] = useState(preview ? "Test workspace" : "My workspace");
  const [starter, choose] = useState<StarterId>("overview");
  const [manual, setManual] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [exists, setExists] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const button = (event.nativeEvent as SubmitEvent).submitter;
    const mode = manual ? "manual" : button?.getAttribute("value") || "quick";
    if (!name.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      const result = await workspaceRequest<AtlasSetupResult>("/setup", "POST", {
        name: name.trim(),
        starter,
        simple: !manual,
        firstDay: mode === "quick" || undefined,
      });
      try {
        if (manual) sessionStorage.setItem("atlas:first-day", result.companyId);
      } catch {
        // Home always offers the day planner manually.
      }
      // Warm only the newly-created workspace. The server copy is authoritative.
      const preferences = starterHome(starter, !manual, mode === "quick");
      try {
        localStorage.setItem(
          storageKey(result.companyId),
          JSON.stringify({
            ...preferences,
            sync: { base: { revision: 1, preferences }, paused: false },
          }),
        );
      } catch {
        /* Home will fetch the same layout from the local server. */
      }
      window.location.replace(
        "/" +
          encodeURIComponent(result.issuePrefix) +
          "/workspace/home" +
          (mode === "guided" || mode === "ai" || mode === "quick" ? "#home/start-" + mode : ""),
      );
    } catch (reason) {
      setSaving(false);
      if (reason instanceof WorkspaceRequestError && reason.reason === "recovery") {
        if (mode === "guided" || mode === "ai" || mode === "quick")
          history.replaceState(null, "", "#home/start-" + mode);
        check();
      } else if (reason instanceof WorkspaceRequestError && reason.status === 409) {
        setExists(true);
      } else if (reason instanceof WorkspaceRequestError && !reason.reason && reason.status === 503) {
        setError("Atlas couldn’t save your workspace. Check free space and folder access, then try again.");
      } else {
        setError("Atlas couldn’t confirm setup. Check the connection to Atlas and try again.");
      }
    }
  }

  if (exists) return <WorkspaceProblem exists check={check} />;
  if (!manual)
    return (
      <main className="atlas-setup as-welcome">
        <form className="as-landing" onSubmit={submit} aria-labelledby="as-intro" aria-busy={saving}>
          <div className="as-horizon" aria-hidden="true" />
          <div className="as-welcome-content">
            <Mark />
            <div className="as-greeting">
              <h1 id="as-intro">Welcome to Atlas{hosted && " Host"}</h1>
              {hosted && <PairingInbox/>}
              <p>{hosted ? "Start a shared workspace or restore an Atlas backup below." : "How would you like to start?"}</p>
            </div>
            <label className="as-workspace">
              Workspace name
              <input
                autoComplete="off"
                maxLength={workspaceNameLimit}
                required
                value={name}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setName(e.currentTarget.value)}
                disabled={saving}
              />
            </label>
            <div className="as-choices">
              <button type="submit" value="quick" disabled={saving || !name.trim()}>
                <ListChecks aria-hidden />
                <span>
                  <strong>Plan my first day</strong>
                  <small>{hosted ? "Add a task and an optional project." : "Add a task and an optional project. Works offline."}</small>
                </span>
                <ChevronRight aria-hidden />
              </button>
              <button type="submit" value="guided" disabled={saving || !name.trim()}>
                <SlidersHorizontal aria-hidden />
                <span>
                  <strong>Guide me through setup</strong>
                  <small>Pick your tools, connect now or later, preview Home.</small>
                </span>
                <ChevronRight aria-hidden />
              </button>
              <button type="submit" value="ai" disabled={saving || !name.trim()}>
                <Sparkles aria-hidden />
                <span>
                  <strong>Set up Atlas with AI</strong>
                  <small>Use Codex, Claude Code, Hermes or OpenClaw.</small>
                </span>
                <ChevronRight aria-hidden />
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setManual(true);
                  requestAnimationFrame(() => document.querySelector<HTMLElement>("#as-title")?.focus());
                }}
              >
                <LayoutGrid aria-hidden />
                <span>
                  <strong>Choose a layout</strong>
                  <small>Start from a template and customize it later.</small>
                </span>
                <ChevronRight aria-hidden />
              </button>
            </div>
            {error && <p role="alert">{error}</p>}
            <div className="as-links">
              <button type="submit" value="skip" disabled={saving || !name.trim()}>
                Skip setup <ArrowRight size={15} />
              </button>
              {!preview && (
                <button type="button" disabled={saving} onClick={restore}>
                  <ArchiveRestore size={15} /> Restore backup
                </button>
              )}
            </div>
            <span className="as-local" role="status">
              <HardDrive size={15} />
              {saving
                ? "Creating your workspace…"
                : preview
                  ? "Private preview. Use test data only."
                  : hosted ? "Saved on Atlas Host · Private to approved devices" : "Saved on this computer. No account needed."}
            </span>
          </div>
        </form>
      </main>
    );
  return (
    <main className="atlas-setup">
      <div className="as-frame">
        <div className="as-art" aria-hidden="true">
          <img src="/atlas/brand/atlas-wordmark.svg" alt="" width="162" height="25" />
        </div>
        <form className="as-card" onSubmit={submit} aria-labelledby="as-title" aria-busy={saving}>
          <header>
            <div className="as-heading">
              <img src="/atlas/brand/atlas-wordmark.svg" alt="Atlas" width="158" height="32" />
              {!preview && (
                <button type="button" className="as-import" disabled={saving} onClick={restore}>
                  <ArchiveRestore size={16} aria-hidden />
                  Restore backup
                </button>
              )}
            </div>
            <h1 id="as-title" tabIndex={-1}>
              <button
                type="button"
                className="as-return"
                aria-label="Back to setup options"
                disabled={saving}
                onClick={() => {
                  setManual(false);
                  requestAnimationFrame(() =>
                    document.querySelector<HTMLElement>(".as-choices button")?.focus(),
                  );
                }}
              >
                <ArrowLeft size={17} />
              </button>
              Set up your dashboard
            </h1>
            <p>Start with a layout. You can move, add or hide widgets later.</p>
          </header>
          <label className="as-name">
            Workspace name
            <input
              required
              autoComplete="off"
              maxLength={workspaceNameLimit}
              value={name}
              onFocus={(event) => event.target.select()}
              disabled={saving}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <fieldset disabled={saving}>
            <legend>Starting layout</legend>
            <div className="as-options">
              {starterIds.map((id) => (
                <label key={id} className="as-option">
                  <input
                    type="radio"
                    name="starter"
                    checked={starter === id}
                    value={id}
                    onChange={() => choose(id)}
                  />
                  <Miniature id={id} />
                  <span className="as-text">
                    <strong>
                      {layouts[id][0]}
                      <span className="as-check">
                        {starter === id && <Check size={14} strokeWidth={3} />}
                      </span>
                    </strong>
                    <span>{layouts[id][1]}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {error && <p role="alert">{error}</p>}
          <footer>
            <span>
              <HardDrive size={19} aria-hidden="true" />
              {preview ? "Private preview. Use test data only." : hosted ? "Saved on Atlas Host · Private to approved devices" : "Saved on this device. No account needed."}
            </span>
            <button disabled={saving || !name.trim()} type="submit">
              {saving ? "Creating dashboard…" : "Create dashboard"}
              {!saving && <ArrowRight size={18} />}
            </button>
          </footer>
        </form>
      </div>
    </main>
  );
}
