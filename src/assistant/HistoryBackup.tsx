import { useEffect, useRef, useState } from "react";
import { counted } from "../shared/wording";
import { LockKeyhole } from "lucide-react";
import { download } from "../studio/analytics";
import { activeJob, type Snapshot } from "./contracts";
import { workspaceRequest } from "./device-client";
import {
  counts,
  eligible,
  linkable,
  protectHistory,
  readHistoryFile,
  subset,
  type Destinations,
  type HistoryFile,
} from "./history-file";
import type { RestoreRequest } from "./history-storage";

const label = (t: { project: string; name: string | null }) =>
  t.name || (t.project ? "Unavailable project" : "Personal conversation");
const summary = (h: HistoryFile) => {
  const r = counts(h);
  return [
    counted(r.entries, "entry", "entries"),
    counted(r.decisions, "decision"),
    counted(r.calls, "saved call"),
    counted(r.visuals, "visual"),
    counted(r.images, "image"),
  ].join(" · ");
};
type Props = { s: Snapshot; workspace: string; path: string; refresh: () => Promise<unknown> };
export function HistoryBackup({ s, workspace, path, refresh }: Props) {
  const [mode, choose] = useState<"save" | "open">("save");
  const [project, select] = useState("*");
  const [password, secret] = useState(""),
    [again, repeat] = useState("");
  const [targets, load] = useState<Destinations>();
  const [archive, review] = useState<HistoryFile>();
  const [file, setFile] = useState<File>();
  const [checked, check] = useState(new Set<string>());
  const [confirm, approve] = useState(false);
  const [busy, wait] = useState(false),
    [error, warn] = useState(""),
    [message, tell] = useState("");
  const generation = useRef(0),
    working = useRef(false);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  function reset() {
    generation.current++;
    secret("");
    repeat("");
    select("*");
    review(undefined);
    setFile(undefined);
    load(undefined);
    check(new Set());
    approve(false);
    tell("");
    warn("");
    wait(false);
  }
  const url = path + "/history/";
  async function run(action: (current: () => boolean) => Promise<void>) {
    if (working.current) return;
    const n = ++generation.current;
    const current = () => n === generation.current;
    working.current = true;
    wait(true);
    tell("");
    warn("");
    try {
      await action(current);
    } catch (e) {
      if (current()) warn(e instanceof Error ? e.message : "Check the file and try again.");
    } finally {
      working.current = false;
      wait(false);
    }
  }
  async function start(next: "save" | "open") {
    if (working.current) return;
    reset();
    choose(next);
    await run(async (current) => {
      const d = await workspaceRequest<Destinations>(url + "targets");
      if (current()) load(d);
    });
  }
  const used = targets?.targets.filter((t) => t.used) ?? [];
  const unmatched = used.some((t) => (project === "*" || t.project === project) && !linkable(t));
  const selected = archive && checked.size ? subset(archive, checked) : undefined;
  const stopped = !!s.call || s.jobs.some(activeJob);
  const old = targets && targets.revision !== s.revision;
  const canSave =
    !!targets &&
    !old &&
    !stopped &&
    used.length > 0 &&
    password.length >= 10 &&
    !!password.trim() &&
    password === again;
  const canRestore =
    !!archive && !!targets && !!checked.size && confirm && !s.settings.share && !old && !stopped;
  async function save() {
    if (!canSave || !targets) return;
    await run(async (current) => {
      const data = await workspaceRequest<HistoryFile>(
        url + "export",
        "POST",
        { revision: targets.revision, project: project === "*" ? null : project },
        60000,
      );
      if (!current()) return;
      const blob = await protectHistory(data, password);
      if (!current()) return;
      secret("");
      repeat("");
      if (!download("Atlas-" + new Date().toISOString().replace(/[:.]/g, "-") + ".atlas-history", blob))
        throw Error("Check browser download permissions.");
      tell("Download requested. Check the saved file with Open a backup. " + summary(data));
    });
  }
  async function open() {
    if (!file || !password) return;
    await run(async (current) => {
      const data = await readHistoryFile(file, password);
      if (!current()) return;
      secret("");
      setFile(undefined);
      review(data);
      approve(false);
      check(new Set());
    });
  }
  async function restore() {
    if (!canRestore || !targets || !selected) return;
    const input: RestoreRequest = {
      workspace,
      id: crypto.randomUUID(),
      revision: targets.revision,
      confirm: "restore",
      history: selected,
    };
    await run(async (current) => {
      approve(false);
      try {
        const result = await workspaceRequest<{ id: string }>(url + "restore", "POST", input, 60000);
        if (result.id !== input.id) throw Error();
      } catch (e) {
        await refresh().catch(() => {});
        throw Error(
          (e instanceof Error && e.message ? e.message + " " : "Restore unconfirmed. ") +
            "Check the existing history before retrying. No automatic retry.",
        );
      }
      if (current()) {
        review(undefined);
        check(new Set());
        load(undefined);
        tell("Restored to this workspace. " + summary(selected));
      }
      await refresh().catch(() => {
        if (current()) warn("Restore saved. Reopen Atlas to load the updated history.");
      });
    });
  }
  return (
    <details
      className="aa-device-settings aa-backup"
      onToggle={(e) => {
        if (e.currentTarget.open) void start("save");
        else reset();
      }}
    >
      <summary>Private history backup</summary>
      <div className="aa-pair">
        <p>
          Save conversations, call transcripts, decisions and visuals separately from your workspace backup.
          Provider settings, permissions and running jobs stay here.
        </p>
        <div className="aa-file-actions">
          <button
            type="button"
            disabled={busy}
            aria-pressed={mode === "save"}
            onClick={() => void start("save")}
          >
            Create a backup
          </button>
          <button
            type="button"
            disabled={busy}
            aria-pressed={mode === "open"}
            onClick={() => void start("open")}
          >
            Open a backup
          </button>
        </div>
        {targets && (
          <small>
            {mode === "open" ? "Destination" : "Source"} · {targets.displayName} · {workspace.slice(0, 8)}
          </small>
        )}
        {targets &&
          mode === "save" &&
          (used.length ? (
            <>
              <label>
                History to save
                <select
                  disabled={busy}
                  value={project}
                  onChange={(e) => {
                    select(e.target.value);
                    tell("");
                  }}
                >
                  <option value="*">All saved conversations</option>
                  {used.map((t) => (
                    <option key={t.project} value={t.project}>
                      {label(t)}
                    </option>
                  ))}
                </select>
              </label>
              {unmatched && (
                <p role="alert">
                  This selection includes a project with no stable ID or name. Its history can be saved but
                  cannot be restored. Keep the original workspace.
                </p>
              )}
              <small>
                Use a unique password of at least 10 characters and store it separately. Atlas can’t recover
                it. Files may contain private text and images. Up to 64 MB per file.
              </small>
            </>
          ) : (
            <p>No saved history in this workspace.</p>
          ))}
        {targets && mode === "open" && !archive && (
          <label>
            Encrypted history file
            <input
              disabled={busy}
              type="file"
              accept=".atlas-history"
              onChange={(e) => {
                secret("");
                setFile(e.currentTarget.files?.[0]);
                warn("");
                tell("");
              }}
            />
          </label>
        )}
        {targets && !archive && (mode === "open" || used.length > 0) && (
          <>
            <label>
              History password
              <input
                disabled={busy}
                type="password"
                autoComplete={mode === "save" ? "new-password" : "off"}
                maxLength={256}
                value={password}
                onChange={(e) => {
                  secret(e.target.value);
                  warn("");
                }}
              />
            </label>
            {mode === "save" ? (
              <>
                <label>
                  Repeat history password
                  <input
                    disabled={busy}
                    type="password"
                    autoComplete="new-password"
                    maxLength={256}
                    value={again}
                    onChange={(e) => repeat(e.target.value)}
                  />
                </label>
                {!!again && password !== again && <small>The passwords don’t match.</small>}
                <button type="button" disabled={busy || !canSave} onClick={() => void save()}>
                  <LockKeyhole aria-hidden="true" /> Download encrypted history
                </button>
              </>
            ) : (
              <button type="button" disabled={busy || !file || !password} onClick={() => void open()}>
                Check file and review
              </button>
            )}
          </>
        )}
        {targets && archive && (
          <>
            <strong>Verified file · {new Date(archive.saved).toLocaleString()}</strong>
            <small>{summary(archive)}</small>
            <small>
              Select only the histories to restore. Restore projects first using the matching Dashboard
              backup. Existing history is protected. A paired device can read restored history.
            </small>
            {archive.topics.map((t) => {
              const reason = eligible(t, targets.targets);
              return (
                <label key={t.project} className="aa-toggle">
                  <input
                    type="checkbox"
                    disabled={busy || !!reason}
                    checked={checked.has(t.project)}
                    onChange={(e) => {
                      const next = new Set(checked);
                      if (e.target.checked) next.add(t.project);
                      else next.delete(t.project);
                      check(next);
                      approve(false);
                    }}
                  />
                  <span>
                    {label(t)}
                    {reason && <small>{reason}</small>}
                  </span>
                </label>
              );
            })}
            {!!checked.size && selected && (
              <>
                <small>Selected · {summary(selected)}</small>
                <label className="aa-toggle">
                  <input
                    type="checkbox"
                    checked={confirm}
                    disabled={busy}
                    onChange={(e) => approve(e.target.checked)}
                  />
                  I trust this file and checked the destination
                </label>
                {s.settings.share && (
                  <p>Turn off context sharing and save before restoring. Reopen this file afterwards.</p>
                )}
                <button type="button" disabled={busy || !canRestore} onClick={() => void restore()}>
                  Restore selected history
                </button>
              </>
            )}
            <button type="button" disabled={busy} onClick={() => void start("open")}>
              Close file
            </button>
          </>
        )}
        {stopped && (
          <small>
            End the call and settle open agent work before saving or restoring. You can still check a file.
          </small>
        )}
        {old && <small>History changed. Refresh and review the current list first.</small>}
        {(old || (!targets && !message)) && (
          <button type="button" disabled={busy} onClick={() => void start(mode)}>
            Refresh history list
          </button>
        )}
        {busy && !message && <small role="status">Checking private history…</small>}
        {message && <p role="status">{message}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </details>
  );
}
