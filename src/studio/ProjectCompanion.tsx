import { useStudio } from "./state";
import { ClientConfig } from "./ClientConfig";
import { useState } from "react";
import { credentialText, credentialWarning } from "@shared/credential-text";
import { Download, Plug } from "lucide-react";
import { inboxName, makeSnapshot, type ProposalAccess } from "@shared/agent-context";
import type { Project } from "@shared/projects";
import type { Todo } from "@shared/todos";
import { download } from "./analytics";
import { SourceNote, useConnectionAction, useSources } from "./connections";
import { ErrorLine, Fold, Modal } from "./ui";

export async function downloadMCP() {
  const reply = await fetch("/atlas-mcp.mjs", { cache: "no-store", signal: AbortSignal.timeout(15000) });
  if (!reply.ok || !reply.headers.get("content-type")?.startsWith("text/plain")) throw Error();
  const contents = await reply.text();
  if (!contents.startsWith("/*! Atlas Dashboard MCP helper")) throw Error();
  download("atlas-mcp.mjs", contents, "text/plain");
}

export type CompanionProps = { project: Project; tasks: Todo[]; percent: number | null };

export function ProjectCompanion(props: CompanionProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="st-link" onClick={() => setOpen(true)}>
        <Plug size={15} />
        Connect an MCP client
      </button>
      {open && <Share {...props} close={() => setOpen(false)} />}
    </>
  );
}

function Share({ project, tasks, percent, close }: CompanionProps & { close: () => void }) {
  // Freeze the selection while the owner reviews it, even if a different tab edits work.
  const [initial] = useState(() => ({
    project,
    tasks,
    percent,
    channel: crypto.randomUUID(),
    capturedAt: new Date().toISOString(),
  }));
  const [withTasks, showTasks] = useState(false);
  const [withMilestones, showMilestones] = useState(false);
  const [access, setAccess] = useState<ProposalAccess>("read");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const snapshot = makeSnapshot(initial.project, initial.tasks, initial.percent, {
    ...initial,
    access,
    withTasks,
    withMilestones,
  });
  const feed = inboxName(initial.channel);
  const name = "atlas-project-" + initial.channel.slice(0, 8) + ".json";
  const text = JSON.stringify(snapshot, null, 2);
  async function helper() {
    setBusy(true);
    setError("");
    try {
      await downloadMCP();
    } catch {
      setError("Could not load the helper from your local app. Reconnect and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Connect an MCP client" close={close} busy={busy} wide>
      <div className="st-stack">
        <p>
          Share one dated snapshot of <strong>{snapshot.project}</strong> with a trusted agent. Your client
          may send it to a model provider. Keep the unencrypted file private.
        </p>
        {!saved ? (
          <>
            <p>
              Includes the project name, stage, target date, progress and task and milestone counts. Notes,
              links, descriptions and credentials stay out.
            </p>
            <label className="st-check">
              <input
                type="checkbox"
                checked={withMilestones}
                onChange={(e) => showMilestones(e.target.checked)}
              />
              Include milestone titles, dates, linked task counts and sign-off status
            </label>
            <label className="st-check">
              <input type="checkbox" checked={withTasks} onChange={(e) => showTasks(e.target.checked)} />
              Include up to 100 open task titles and due dates{withMilestones && ", with milestone numbers"}
            </label>
            <label>
              Client permissions
              <select value={access} onChange={(e) => setAccess(e.target.value as ProposalAccess)}>
                <option value="read">Read snapshot only</option>
                <option value="tasks">Read and suggest tasks</option>
                <option value="progress">Read and propose progress</option>
                <option value="both">Read and propose tasks and progress</option>
              </select>
            </label>
            {access !== "read" && (
              <p>
                New suggestions go to a private file in your .atlas-agents folder. You choose which tasks to
                copy and which reports to approve.
              </p>
            )}
          </>
        ) : (
          <p role="status">
            Use the exported file with Node.js 22.16 or later on this computer. A new export creates a
            separate snapshot and feed.
          </p>
        )}
        <Fold title="Review exact snapshot">
          <textarea
            readOnly
            aria-label="Snapshot JSON"
            rows={8}
            value={credentialText(text) ? credentialWarning : text}
          />
        </Fold>
        <div className="st-actions">
          <button
            className="st-btn"
            onClick={() => {
              if (!download(name, text)) return;
              setSaved(true);
            }}
          >
            <Download size={15} />
            {saved ? "Download snapshot again" : "Export project snapshot"}
          </button>
          <button className="st-btn" onClick={() => void helper()} disabled={busy}>
            <Download size={15} />
            Download Node helper
          </button>
        </div>
        <ErrorLine error={error} />
        {saved && (
          <>
            <p>Save both files in the same private folder. Keep the downloaded filenames.</p>
            <ClientConfig project={{ name, access }} />
            <small>
              Ask the client to read atlas_project. For a fresh snapshot repeat the export and update the
              path. Delete the private snapshot when finished.
            </small>
            {access !== "read" && <ConnectFeed feed={feed} title={snapshot.project} />}
          </>
        )}
      </div>
    </Modal>
  );
}
function ConnectFeed({ feed, title }: { feed: string; title: string }) {
  const { data } = useSources();
  const { prefs } = useStudio();
  const [minutes, interval] = useState<0 | 5 | 15 | 60>(0);
  const { send, busy, error } = useConnectionAction();
  const source = data?.sources.find((s) => s.config.source === "agentFeed" && s.config.target === feed);
  return (
    <div className="st-stack">
      <p>
        After the first suggestion, connect the review feed on this computer. Manage it in Integrations. Find
        task proposals in Tasks → Connected and incoming reports in this project.
      </p>
      <label>
        Local agent feed name
        <input readOnly value={feed} onFocus={(e) => e.target.select()} />
      </label>
      {!data?.homeAvailable ? (
        <small>Open the desktop app or Linux launcher to connect local files.</small>
      ) : source ? (
        <>
          <SourceNote source={source} />
          {source.data?.agent && (
            <small>
              Last recorded · {source.data.agent.status} · {source.data.items.length} task suggestions ·{" "}
              {source.data.reports.length} progress reports
            </small>
          )}
          {source.config.enabled && (
            <button
              className="st-btn"
              disabled={busy}
              onClick={() =>
                void send({
                  action: "refresh",
                  id: source.config.id,
                  expectedRevision: source.configRevision,
                  force: true,
                })
              }
            >
              Refresh proposal feed
            </button>
          )}
        </>
      ) : (
        <>
          <label>
            Check for proposals
            <select
              value={minutes}
              disabled={busy || prefs.refresh === "manual"}
              onChange={(e) => interval(Number(e.target.value) as typeof minutes)}
            >
              <option value="0">Manually</option>
              {[5, 15, 60].map((n) => (
                <option key={n} value={n}>
                  Every {n * (prefs.refresh === "slow" ? 5 : 1)} minutes
                </option>
              ))}
            </select>
          </label>
          <small>
            {prefs.refresh === "manual"
              ? "Automatic refresh is off in Settings."
              : "Checks the local file while Atlas is visible. Your global refresh setting applies."}
          </small>
          <button
            className="st-btn"
            disabled={busy}
            onClick={() =>
              void send({
                action: "connect",
                expectedRevision: null,
                config: {
                  id: crypto.randomUUID(),
                  source: "agentFeed",
                  target: feed,
                  label: "MCP · " + title + " · " + feed.slice(4, 10),
                  enabled: true,
                  minutes: prefs.refresh === "manual" ? 0 : minutes,
                },
              })
            }
          >
            Connect proposal feed
          </button>
        </>
      )}
      <ErrorLine error={error} />
    </div>
  );
}
