import { useState, type FormEvent } from "react";
import { ArrowRight, Check, HardDrive, Folder, ListChecks, StickyNote, Timer } from "lucide-react";
import {
  starterColumns, starterHome, starterIds, workspaceNameLimit,
  type AtlasSetupResult, type StarterId,
} from "@shared/atlas-setup";
import { workspaceRequest, WorkspaceRequestError } from "../api/workspace";
import { storageKey } from "../components/home/home-layout";
import { useAtlasLaunchReady } from "../lib/atlas-launch";
import "./atlas-setup.css";

import { starterLabels as layouts } from "../components/home/local-home";

function Miniature({ id }: { id: StarterId }) {
  return <span className="as-preview" aria-hidden="true">
    {Object.entries(starterColumns[id]).map(([lane, widgets]) => widgets.length > 0 &&
      <span className="as-lane" key={lane}>
        {widgets.map(widget => <span className={"as-mini as-" + widget} key={widget}>
          {widget === "quota" && <><b>78%</b><i /></>}
          {widget === "clock" && <><b>09:41</b><i /></>}
          {widget === "projects" && <Folder size={16} />}
          {widget === "todos" && <ListChecks size={17} />}
          {widget === "note" && <><StickyNote size={13} /><i /><i /><i /></>}
          {widget === "focus" && <><Timer size={14} />25:00</>}
          {(widget === "year" || widget === "deadline") && <i />}
        </span>)}
      </span>)}
  </span>;
}

export function AtlasSetupPage({ loadFailed }: { loadFailed: boolean }) {
  useAtlasLaunchReady(true);
  const [name, setName] = useState("My workspace");
  const [starter, choose] = useState<StarterId>("overview");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [exists, setExists] = useState(false);
  const blocked = loadFailed || exists;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (blocked) {
      window.location.replace("/");
      return;
    }
    if (!name.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      const result = await workspaceRequest<AtlasSetupResult>("/setup", "POST", { name: name.trim(), starter });
      // Warm only the newly-created workspace. The server copy is authoritative.
      const preferences = starterHome(starter);
      try {
        localStorage.setItem(storageKey(result.companyId), JSON.stringify({
          ...preferences, sync: { base: { revision: 1, preferences }, paused: false },
        }));
      } catch { /* Home will fetch the same layout from the local server. */ }
      window.location.replace("/" + encodeURIComponent(result.issuePrefix) + "/workspace/home");
    } catch (reason) {
      setSaving(false);
      if (reason instanceof WorkspaceRequestError && reason.status === 409) {
        setExists(true);
        setError("A workspace already exists on this computer. Open it to continue.");
      } else {
        setError("Atlas couldn’t finish setup. Check that the local server is running and try again.");
      }
    }
  }

  return <main className="atlas-setup">
    <div className="as-frame">
    <div className="as-art" aria-hidden="true">
      <img src="/atlas/brand/atlas-wordmark.svg" alt="" width="162" height="25" />
    </div>
    <form className="as-card" onSubmit={submit} aria-labelledby="as-title" aria-busy={saving}>
      <header>
        <img src="/atlas/brand/atlas-wordmark.svg" alt="Atlas" width="158" height="32" />
        <h1 id="as-title">Set up your dashboard</h1>
        <p>Start with a layout. You can move, add or hide widgets later.</p>
      </header>
      {!blocked && <>
        <label className="as-name">Workspace name
          <input required autoComplete="off" maxLength={workspaceNameLimit} value={name}
            onFocus={event => event.target.select()} disabled={saving} onChange={event => setName(event.target.value)} />
        </label>
        <fieldset disabled={saving}>
          <legend>Starting layout</legend>
          <div className="as-options">
            {starterIds.map(id => <label key={id} className="as-option">
              <input type="radio" name="starter" checked={starter === id} value={id} onChange={() => choose(id)} />
              <Miniature id={id} />
              <span className="as-text"><strong>{layouts[id][0]}</strong><span>{layouts[id][1]}</span></span>
              <span className="as-check">{starter === id && <Check size={14} strokeWidth={3} />}</span>
            </label>)}
          </div>
        </fieldset>
      </>}
      {(loadFailed || error) && <p role="alert">{loadFailed ? "Atlas couldn’t check for a saved workspace. Try again before creating one." : error}</p>}
      <footer>
        <span><HardDrive size={19} aria-hidden="true" />Saved on this device. No account needed.</span>
        <button disabled={saving || (!blocked && !name.trim())} type="submit">
          {loadFailed ? "Try again" : saving ? "Creating dashboard…" : exists ? "Open Home" : "Create dashboard"}
          {!saving && <ArrowRight size={18} />}
        </button>
      </footer>
    </form>
    </div>
  </main>;
}
