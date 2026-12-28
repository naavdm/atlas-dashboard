import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Archive, ShieldCheck, RefreshCw } from "lucide-react";
import { WorkspaceProblem } from "./AtlasSetupPage";
import { startupInfo, startupResult, type RecoverySources } from "@shared/recovery";
import { RecoverySourceChoice } from "../studio/RecoverySources";
import { workspaceRequest, WorkspaceRequestError } from "../api/workspace";
import { useAtlasLaunchReady } from "../lib/atlas-launch";
import {
  archiveInfo,
  importDevice,
  deviceForRestore,
  useDevicePoint,
  unpack,
  writeDevice,
  type BackupContents,
} from "../studio/backup-file";

function openAtlas() {
  location.replace("/");
}
export function StartupRecoveryPage() {
  const { data, isPending } = useQuery({
    queryKey: ["blocked-startup"],
    retry: false,
    staleTime: Infinity,
    queryFn: async () => startupInfo.parse(await workspaceRequest("/startup")),
  });
  useAtlasLaunchReady(!isPending);
  const [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [chosen, choose] = useState("");
  const [password, secret] = useState(""),
    [file, select] = useState<File>(),
    [backup, set] = useState<BackupContents>();
  const [sources, selectSources] = useState<RecoverySources>("paused");
  const [readings, include] = useState(false);
  const [done, finish] = useState(false),
    [ready, allow] = useState(false);
  const point = data?.points.find((p) => p.id === chosen);
  const local = useDevicePoint(point?.id, () => {
    include(false);
    allow(false);
    fail("The device copy changed. Check your choices before continuing.");
  });
  const archive = chosen === "archive";
  const info = backup && archiveInfo(backup);
  const personal = info?.personal ?? local?.personal;
  const confirm = !!local || !!backup;
  const send = async (changes: object) =>
    startupResult.parse(
      await workspaceRequest("/startup", "POST", { challenge: data?.challenge, ...changes }, 100000),
    );
  function clear() {
    fail("");
    secret("");
    set(undefined);
    include(false);
    selectSources("paused");
    select(undefined);
    allow(false);
  }
  async function perform(task: () => Promise<void>) {
    if (busy) return;
    lock(true);
    fail("");
    try {
      await task();
    } catch (e) {
      fail(
        e instanceof WorkspaceRequestError || (e instanceof Error && e.name === "Error")
          ? e.message
          : "Recovery could not finish. Check the file, the password and free disk space.",
      );
    } finally {
      lock(false);
    }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!data || done || data.state === "locked") return;
    await perform(async () => {
      if (archive && !backup && file) {
        set(await unpack(file, password));
        secret("");
        allow(false);
        return;
      }
      if (!confirm || !ready) return;
      const device = backup
        ? importDevice(backup, readings)
        : local
          ? await deviceForRestore(local, readings)
          : undefined;
      const result = await send(
        backup
          ? { action: "import", archive: backup.archive }
          : { action: "restore", id: point!.id, sources },
      );
      finish(true);
      if (result.id && device)
        try {
          await writeDevice(result.id, device);
        } catch {
          fail(
            "The workspace is restored. Some preferences could not be copied. Your previous profile is retained.",
          );
          return;
        }
      openAtlas();
    });
  }
  if (data?.state === "opening") {
    return (
      <WorkspaceProblem
        opening
        waiting={busy}
        error={error}
        check={() =>
          void perform(async () => {
            await send({ action: "retry" });
            const start = /^#home\/start-(guided|ai)$/.test(location.hash) ? location.hash : "";
            location.replace("/LOCAL/workspace/home" + start);
          })
        }
      />
    );
  }
  return (
    <main className="atlas-setup" aria-labelledby="recover-title">
      <div className="as-frame">
        <div className="as-art" aria-hidden="true">
          <img src="/atlas/brand/atlas-wordmark.svg" alt="" />
        </div>
        <form className="as-card as-repair" onSubmit={submit}>
          <header>
            <img src="/atlas/brand/atlas-wordmark.svg" width="158" height="32" alt="Atlas" />
            <h1 id="recover-title">{done ? "Workspace restored" : "Recover your workspace"}</h1>
            {!done && <p>Atlas couldn’t open the saved workspace. Your original files are still in place.</p>}
          </header>
          {data && !done && (
            <>
              {data.state === "locked" ? (
                <p>Check that the data folder is accessible. Close any other copy of Atlas and try again.</p>
              ) : (
                <>
                  <p>
                    {data.state === "index"
                      ? "The workspace index is missing or unreadable. To protect other workspaces, only an encrypted file can be used here."
                      : "Choose a backup to open as a new copy. Keep the original data folder until you’ve checked your records."}
                  </p>
                  <fieldset disabled={busy}>
                    <label className="as-name">
                      Restore from
                      <select
                        value={chosen}
                        onChange={(e) => {
                          clear();
                          choose(e.target.value);
                        }}
                        required
                      >
                        <option value="">Select a backup</option>
                        {data.points.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label} · {new Date(p.at).toLocaleString()}
                          </option>
                        ))}
                        <option value="archive">Encrypted .atlas file</option>
                      </select>
                    </label>
                    {!!data.damaged && (
                      <small>Some recovery points were unreadable. Only available points are listed.</small>
                    )}
                    {archive && !backup && (
                      <>
                        <label className="as-name">
                          Atlas backup
                          <input
                            type="file"
                            accept=".atlas"
                            required
                            onChange={(e) => {
                              select(e.target.files?.[0]);
                              fail("");
                            }}
                          />
                        </label>
                        <label className="as-name">
                          Backup password
                          <input
                            type="password"
                            autoComplete="off"
                            value={password}
                            required
                            onChange={(e) => secret(e.target.value)}
                          />
                        </label>
                        <button disabled={!file || !password}>Check file</button>
                      </>
                    )}
                    {point && !local && <small role="status">Checking saved device settings…</small>}
                    {confirm && (
                      <>
                        <p>
                          <strong>{point?.name ?? backup?.archive.name}</strong> ·{" "}
                          {new Date(point?.at ?? backup!.archive.saved).toLocaleString()}
                        </p>
                        {info && <p>{info.summary}</p>}
                        {point && (
                          <RecoverySourceChoice
                            value={sources}
                            choose={(next) => {
                              selectSources(next);
                              allow(false);
                              fail("");
                            }}
                          />
                        )}
                        {local && !local.device && (
                          <small>
                            {local.unavailable
                              ? "Atlas couldn’t read this point’s device settings."
                              : "This browser has no device settings saved for this point."}{" "}
                            The restored copy will use the default device settings.
                          </small>
                        )}
                        {personal && (
                          <label className="as-approve">
                            <input
                              type="checkbox"
                              checked={readings}
                              onChange={(e) => {
                                include(e.target.checked);
                                allow(false);
                              }}
                            />
                            Import personal readings and history on this device
                          </label>
                        )}
                        <small>
                          {personal && !readings && "Personal readings will stay in the backup. "}
                          {point
                            ? "Atlas verifies the files you’re restoring before switching."
                            : "The file passed its password and format checks. Reconnect external services in your restored workspace."}
                        </small>
                        <label className="as-approve">
                          <input
                            type="checkbox"
                            required
                            checked={ready}
                            onChange={(e) => allow(e.target.checked)}
                          />
                          Open this backup as a new copy
                        </label>
                        <button disabled={!ready}>
                          <ShieldCheck size={18} />
                          Restore workspace
                        </button>
                      </>
                    )}
                  </fieldset>
                </>
              )}
            </>
          )}
          {!data && !isPending && <p>Can’t reach recovery. Reload Atlas to check which workspace is open.</p>}
          {error && <p role="alert">{error}</p>}
          {busy && <p role="status">Checking workspace…</p>}
          <footer>
            <span>
              <Archive size={18} />
              Local recovery
            </span>
            {done || !data ? (
              <button type="button" onClick={() => location.reload()}>
                {done ? "Open Atlas" : "Reload"}
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void perform(async () => {
                    await send({ action: "retry" });
                    openAtlas();
                  })
                }
              >
                <RefreshCw size={17} />
                Try again
              </button>
            )}
          </footer>
        </form>
      </div>
    </main>
  );
}
