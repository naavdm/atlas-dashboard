import { useState } from "react";
import { Archive, CheckCircle, Download, History, ShieldCheck, Upload } from "lucide-react";
import {
  pointSchema,
  pointsSchema,
  portableSchema,
  restoreReply,
  type Point,
  type RecoverySources,
} from "@shared/recovery";
import { RecoveryReadings } from "./RecoveryReadings";
import { RecoverySourceChoice } from "./RecoverySources";
import { workspaceRequest, WorkspaceRequestError } from "../api/workspace";
import { SaveForm, Modal, Panel, Load, ErrorLine } from "./ui";
import { endpoint, dateStamp, useResource, useStudio } from "./state";
import {
  collectDevice,
  devicePoint,
  deviceForRestore,
  pack,
  useDevicePoint,
  writeDevice,
} from "./backup-file";
import { ImportBackup } from "./ImportBackup";
import { counted } from "@shared/wording";
import { download } from "./analytics";
import { bytes } from "./feed";

export function RecoveryPanel() {
  const { workspace, prefs, today } = useStudio();
  const id = workspace.id;
  const query = useResource("recovery", pointsSchema, true, 0);
  const [dialog, open] = useState<"download" | "import" | "point" | Point>();
  const [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [message, tell] = useState("");
  const [label, setLabel] = useState("");
  const [password, secret] = useState(""),
    [confirm, repeat] = useState("");
  const [readings, health] = useState(false);
  const [sources, selectSources] = useState<RecoverySources>("paused");
  const [ready, allow] = useState(false);
  const [managing, manage] = useState(false);
  const local = useDevicePoint(typeof dialog === "object" ? dialog.id : undefined, () => {
    health(false);
    allow(false);
    fail("The device copy changed. Check your choices before continuing.");
  });
  const [switched, done] = useState(false);
  const send = (input: unknown) => workspaceRequest(endpoint("recovery", id), "POST", input, 90000);
  function close() {
    secret("");
    repeat("");
    open(undefined);
    health(false);
    selectSources("paused");
    allow(false);
    setLabel("");
    fail("");
  }
  async function act(fn: () => Promise<void>) {
    if (busy) return;
    lock(true);
    fail("");
    tell("");
    try {
      await fn();
    } catch (e) {
      fail(
        e instanceof WorkspaceRequestError || (e instanceof Error && e.name === "Error")
          ? e.message
          : "Couldn’t complete this operation. Check local storage, free space and the file.",
      );
    } finally {
      lock(false);
    }
  }
  async function submit() {
    if (dialog === "point") {
      const value = await collectDevice(id, prefs, readings);
      const p = pointSchema.parse(await send({ action: "snapshot", label: label.trim() || "Manual backup" }));
      await query.refetch();
      try {
        await devicePoint(p.id, value);
      } catch {
        close();
        fail("The workspace backup succeeded, but device settings could not be saved in this browser.");
        return;
      }
      tell("Recovery point saved and checked.");
      close();
      return;
    }
    if (dialog === "download") {
      if (password !== confirm) return fail("Passwords don’t match.");
      if (password.length < 10) return fail("Choose a password with at least 10 characters.");
      const value = await collectDevice(id, prefs, readings);
      const data = portableSchema.parse(
        await workspaceRequest(endpoint("portable", id), "GET", undefined, 60000),
      );
      const blob = await pack(data, value, password);
      download("Atlas-" + today + ".atlas", blob);
      tell("Encrypted file prepared. Keep the password in a safe place.");
      close();
      return;
    }
    if (!dialog || dialog === "import" || !local || !ready) return;
    const before = await collectDevice(id, prefs, false);
    const device = (await deviceForRestore(local, readings)) ?? before;
    const result = restoreReply.parse(await send({ action: "restore", id: dialog.id, sources }));
    done(true);
    const saved = await Promise.allSettled([
      devicePoint(result.point.id, before),
      writeDevice(result.id, device),
    ]);
    if (saved.some((r) => r.status === "rejected")) {
      fail(
        "Workspace restored. Some device settings could not be transferred. The original workspace is retained.",
      );
      return;
    }
    location.replace(location.pathname + location.search + "#settings");
    location.reload();
  }
  const points = query.data?.points ?? [];
  const save =
    dialog === "point"
      ? "Create recovery point"
      : dialog === "download"
        ? "Download encrypted file"
        : "Restore workspace";
  return (
    <Panel anchor="backups" title="Backup and recovery" icon={Archive}>
      <p>Save a restore point on this computer or take an encrypted copy to another installation.</p>
      <div className="st-tools">
        <button
          className="st-btn primary"
          disabled={busy}
          onClick={() => {
            fail("");
            open("point");
          }}
        >
          <History size={16} />
          Back up here
        </button>
        <button
          className="st-btn"
          disabled={busy}
          onClick={() => {
            fail("");
            open("download");
          }}
        >
          <Download size={16} />
          Export
        </button>
        <button
          className="st-btn"
          disabled={busy}
          onClick={() => {
            fail("");
            open("import");
          }}
        >
          <Upload size={16} />
          Import
        </button>
      </div>
      {!dialog && <ErrorLine error={error} />}
      {message && (
        <div role="status" className="st-tools st-good">
          <CheckCircle size={16} />
          {message}
        </div>
      )}
      <Load query={query} />
      {!!query.data?.damaged && (
        <p className="st-warn">
          {counted(query.data.damaged, "unreadable recovery point")}. Check the recovery folder.
        </p>
      )}
      {!!points.length && (
        <div className="st-points">
          {points.map((p) => (
            <div key={p.id} className="st-row st-mobile-row">
              <div className="grow">
                <strong>{p.label}</strong>
                <div>
                  <small>
                    {dateStamp(p.at)} · {p.name} ·{" "}
                    {p.size < 1048576 ? Math.ceil(p.size / 1024) + " KB" : bytes(p.size)}
                  </small>
                </div>
              </div>
              <div className="st-tools">
                <button
                  disabled={busy}
                  className="st-link"
                  onClick={() =>
                    void act(async () => {
                      pointSchema.parse(await send({ action: "check", id: p.id }));
                      tell(p.label + " · File checksums match. Saved data is readable.");
                    })
                  }
                >
                  Verify
                </button>
                <button
                  disabled={busy}
                  className="st-btn"
                  onClick={() => {
                    fail("");
                    open(p);
                  }}
                >
                  Restore
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <small>
        Recovery points include private local files such as calendar subscriptions. Store the recovery folder
        privately. Device settings and Quick note stay in this browser for local restore.
      </small>
      {points.length > 0 && (
        <div>
          <button className="st-link" type="button" disabled={busy} onClick={() => manage(true)}>
            Manage saved readings
          </button>
        </div>
      )}
      {managing && <RecoveryReadings points={points} close={() => manage(false)} />}
      {dialog === "import" && <ImportBackup current={{ id, name: workspace.name, prefs }} close={close} />}
      {dialog && dialog !== "import" && (
        <Modal
          title={
            switched
              ? "Workspace restored"
              : typeof dialog === "object"
                ? "Restore recovery point"
                : dialog === "point"
                  ? "Local backup"
                  : "Encrypted export"
          }
          close={switched ? () => location.reload() : close}
          busy={busy}
        >
          {switched ? (
            <>
              <ErrorLine error={error} />
              <button className="st-btn" onClick={() => location.reload()}>
                Reload Atlas
              </button>
            </>
          ) : (
            <SaveForm
              busy={busy}
              className="st-stack"
              onSubmit={(e) => {
                e.preventDefault();
                void act(submit);
              }}
            >
              {dialog === "point" && (
                <>
                  <p>Save a verified copy on this computer. The recovery folder is local and unencrypted.</p>
                  <label>
                    Backup name
                    <input
                      maxLength={100}
                      data-focus
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      placeholder="Manual backup"
                    />
                  </label>
                </>
              )}
              {dialog === "download" && (
                <>
                  <p>
                    Includes the saved Home layouts, native records, local events, usage entries, Quick note
                    and display settings. Calendar connections, credentials, linked files and external
                    snapshots stay behind.
                  </p>
                  <p className="st-warn">You’ll need this password to restore. Atlas can’t recover it.</p>
                </>
              )}
              {dialog === "download" && (
                <>
                  <label>
                    Backup password
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={password}
                      required
                      maxLength={1024}
                      onChange={(e) => secret(e.target.value)}
                    />
                  </label>
                  {dialog === "download" && (
                    <label>
                      Confirm password
                      <input
                        type="password"
                        autoComplete="new-password"
                        required
                        value={confirm}
                        onChange={(e) => repeat(e.target.value)}
                      />
                    </label>
                  )}
                </>
              )}
              {(dialog === "download" || dialog === "point") && (
                <label className="st-check">
                  <input type="checkbox" checked={readings} onChange={(e) => health(e.target.checked)} />
                  Include personal readings and history without a file link
                </label>
              )}
              {typeof dialog === "object" && (
                <>
                  <h3>{dialog.label}</h3>
                  <p>
                    {dialog.name} · {dateStamp(dialog.at)}
                  </p>
                  <RecoverySourceChoice
                    value={sources}
                    choose={(next) => {
                      selectSources(next);
                      allow(false);
                      fail("");
                    }}
                  />
                  <small>
                    Wearable file links need reconnecting. If another workspace uses this name, Atlas keeps
                    the current name.
                  </small>
                  {!local && <small role="status">Checking saved device settings…</small>}
                  {local && !local.device && (
                    <small>
                      {local.unavailable
                        ? "Atlas couldn’t read this point’s device settings."
                        : "This browser has no device settings saved for this point."}{" "}
                      Atlas will use this device’s current preferences and Quick note.
                    </small>
                  )}
                  {local?.personal && (
                    <label className="st-check">
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={readings}
                        onChange={(e) => {
                          health(e.target.checked);
                          allow(false);
                        }}
                      />
                      Import personal readings and history on this device
                    </label>
                  )}
                </>
              )}
              {typeof dialog === "object" && local && (
                <>
                  <p className="st-warn">
                    {local.personal && !readings && "Personal readings will stay in the backup. "}
                    This switches to the restored workspace. Atlas first saves a recovery point of the current
                    workspace. Close other Atlas tabs and save any edits.
                  </p>
                  <label className="st-check">
                    <input
                      type="checkbox"
                      required
                      disabled={busy}
                      checked={ready}
                      onChange={(e) => allow(e.target.checked)}
                    />
                    I’m ready to switch workspaces
                  </label>
                </>
              )}
              <ErrorLine error={error} />
              <button className="st-btn primary" disabled={busy || (typeof dialog === "object" && !ready)}>
                <ShieldCheck size={16} />
                {busy ? "Working…" : save}
              </button>
            </SaveForm>
          )}
        </Modal>
      )}
    </Panel>
  );
}
