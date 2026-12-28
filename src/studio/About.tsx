import { useState } from "react";
import { openGuide } from "./Guide";
import { Info, Download, BookOpen } from "lucide-react";
import { version } from "../../package.json";
import { useStudio } from "./state";
import { Panel, Fold, OutLink } from "./ui";
import { download } from "./analytics";
const project = "https://github.com/naavdm/atlas-dashboard";

export function About() {
  const { prefs, failed } = useStudio();
  const [results, set] = useState<ReturnType<typeof inspect>>();
  function inspect() {
    return {
      version,
      runtime: location.hostname === "atlas.invalid" ? "Desktop" : "Browser",
      viewport: [window.innerWidth, window.innerHeight],
      reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
      performance: prefs.motion,
      refresh: prefs.refresh,
      devicePreferences: failed ? "Save error" : "No save error reported",
      secureContext: window.isSecureContext,
      encryptedExport: !!globalThis.crypto?.subtle,
      linkedFiles: "showOpenFilePicker" in window,
      locks: "locks" in navigator,
      date: new Date().toISOString(),
    };
  }
  return (
    <Panel anchor="about" title="About Atlas" icon={Info}>
      <strong>Atlas Dashboard · {version}</strong>
      <p>MIT licensed code. Atlas names and artwork are reserved. Check releases manually for updates.</p>
      <div className="st-tools">
        <button className="st-btn" onClick={() => openGuide()}>
          <BookOpen size={16} />
          Offline guide
        </button>
        <button className="st-link" onClick={() => openGuide("changes")}>
          Release notes
        </button>
        <button className="st-link" onClick={() => openGuide("license")}>
          License
        </button>
        <button className="st-link" onClick={() => openGuide("brand")}>
          Branding
        </button>
        <OutLink url={project + "/releases"}>Public releases</OutLink>
      </div>
      <Fold title="What’s new in this build">
        <p>
          Switch workspaces, connect read-only services, or build your own Home cards. Plan work in Tasks,
          Calendar and Projects. Track goals, routines and time, then export a review from Insights.
        </p>
        <p>
          AI Usage separates recorded tokens, cost and quota. Agents and Automations show available run
          history. Make a recovery point here before importing an archive.
        </p>
      </Fold>
      <Fold title="Device diagnostics">
        <small>
          Inspect local capabilities. No workspace contents, identifiers or credentials are included.
        </small>
        <button className="st-btn" onClick={() => set(inspect())}>
          Run diagnostics
        </button>
        {results && (
          <>
            <pre className="st-diagnostics" aria-live="polite">
              {JSON.stringify(results, null, 2)}
            </pre>
            <button
              className="st-btn"
              onClick={() => download("atlas-diagnostics.json", JSON.stringify(results, null, 2))}
            >
              <Download size={15} />
              Save diagnostics
            </button>
          </>
        )}
      </Fold>
    </Panel>
  );
}
