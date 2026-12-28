import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ShieldCheck } from "lucide-react";
import { workspaceNameLimit, type AtlasSetupResult } from "@shared/atlas-setup";
import { restoreReply } from "@shared/recovery";
import { workspaceRequest, WorkspaceRequestError } from "../api/workspace";
import { ErrorLine, Modal } from "./ui";
import { dateStamp, endpoint, type Preferences } from "./state";
import {
  archiveInfo,
  collectDevice,
  devicePoint,
  importDevice,
  unpack,
  writeDevice,
  type BackupContents,
} from "./backup-file";

type Current = { id: string; name: string; prefs: Preferences };

function copyName(original: string, current?: Current) {
  if (original.toLowerCase() !== current?.name.toLowerCase()) return original;
  const suffix = " (copy)";
  const stem = original.slice(0, workspaceNameLimit - suffix.length).replace(/[\uD800-\uDBFF]$/, "");
  return stem.trimEnd() + suffix;
}

// File decryption, inventory and device data stay in this browser. Until
// confirmation there is no workspace mutation or request carrying file data.
export function ImportBackup({ current, close }: { current?: Current; close: () => void }) {
  const [backup, preview] = useState<BackupContents>();
  const [file, select] = useState<File>();
  const [password, secret] = useState("");
  const [checking, lock] = useState(false);
  const [error, fail] = useState("");
  const [stale, conflict] = useState(false);
  const [complete, finish] = useState(false);
  const [separate, keep] = useState(true);
  const [readings, include] = useState(false);
  const [name, edit] = useState("");
  const [approved, allow] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const info = backup && archiveInfo(backup);
  useLayoutEffect(() => {
    if (backup) heading.current?.focus();
  }, [backup]);
  const open = () => location.replace("/LOCAL/workspace/home" + (current ? "#settings" : "#home"));
  const reload = () => {
    open();
    location.reload();
  };
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (checking || stale || complete) return;
    lock(true);
    fail("");
    try {
      if (!backup) {
        if (!file || !password) return;
        const result = await unpack(file, password);
        secret("");
        edit(copyName(result.archive.name, current));
        preview(result);
        return;
      }
      if (!approved || !name.trim()) return;
      const archive = { ...backup.archive, name: name.trim() };
      let id: string;
      let point: string | undefined;
      const before = current && (await collectDevice(current.id, current.prefs, false));
      if (current) {
        const result = restoreReply.parse(
          await workspaceRequest(
            endpoint("recovery", current.id),
            "POST",
            { action: "import", archive, keepBoth: separate },
            100000,
          ),
        );
        id = result.id;
        point = result.point.id;
      } else {
        const result = await workspaceRequest<AtlasSetupResult>("/setup-import", "POST", archive, 100000);
        id = result.companyId;
      }
      finish(true);
      // A failure saving pre-import preferences must not prevent the new
      // workspace from receiving its own settings and Quick note.
      const writes: Promise<unknown>[] = [writeDevice(id, importDevice(backup, readings))];
      if (point && before) writes.push(devicePoint(point, before));
      if ((await Promise.allSettled(writes)).some((r) => r.status === "rejected")) {
        fail(
          "The workspace opened, but some device data could not be saved. Check Quick note, preferences and personal readings. Keep the original encrypted file.",
        );
        return;
      }
      if (current) reload();
      else open();
    } catch (e) {
      if (e instanceof WorkspaceRequestError && ((!current && e.status === 409) || e.status === 404)) {
        conflict(true);
        fail("The active workspace changed. Open Atlas again to check which workspace is active.");
      } else
        fail(
          e instanceof WorkspaceRequestError || (e instanceof Error && e.name === "Error")
            ? e.message
            : "Couldn’t open this backup. Check the file, local storage and free space.",
        );
    } finally {
      lock(false);
    }
  }
  return (
    <Modal
      title={current ? "Import workspace" : "Restore from backup"}
      busy={checking}
      close={stale || complete ? reload : close}
    >
      {complete || stale ? (
        <div className="st-stack">
          <ErrorLine error={error} />
          <button className="st-btn primary" onClick={reload}>
            Open Atlas
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="st-stack">
          {!backup ? (
            <>
              <p>
                Check an encrypted .atlas file here before deciding whether to restore it. Nothing changes
                until you confirm.
              </p>
              <label>
                Backup file
                <input
                  required
                  data-focus
                  type="file"
                  accept=".atlas"
                  disabled={checking}
                  onChange={(e) => {
                    select(e.target.files?.[0]);
                    fail("");
                  }}
                />
              </label>
              <label>
                Backup password
                <input
                  type="password"
                  autoComplete="off"
                  required
                  maxLength={1024}
                  disabled={checking}
                  value={password}
                  onChange={(e) => secret(e.target.value)}
                />
              </label>
            </>
          ) : (
            <>
              <header className="st-stack">
                <h3 ref={heading} tabIndex={-1}>
                  {backup.archive.name}
                </h3>
                <small className="st-good">
                  Password and file format checked · {dateStamp(backup.archive.saved)}
                </small>
                <p>{info?.summary}</p>
              </header>
              {current && (
                <label>
                  Import destination
                  <select
                    value={separate ? "copy" : "restore"}
                    disabled={checking}
                    onChange={(e) => {
                      const copy = e.target.value === "copy";
                      keep(copy);
                      allow(false);
                      fail("");
                      edit(copy ? copyName(backup.archive.name, current) : current.name);
                    }}
                  >
                    <option value="copy">Keep both workspaces</option>
                    <option value="restore">Restore over this workspace</option>
                  </select>
                </label>
              )}
              <label>
                Name after import
                <input
                  disabled={checking}
                  value={name}
                  onChange={(e) => {
                    edit(e.target.value);
                    allow(false);
                  }}
                  required
                  maxLength={workspaceNameLimit}
                />
              </label>
              {info?.personal && (
                <label className="st-check">
                  <input
                    type="checkbox"
                    checked={readings}
                    disabled={checking}
                    onChange={(e) => {
                      include(e.target.checked);
                      allow(false);
                    }}
                  />
                  Import personal readings and history on this device
                </label>
              )}
              <small>
                {info?.personal &&
                  !readings &&
                  "The file includes personal readings. They’ll stay in the file. "}
                Reconnect external accounts after importing.
              </small>
              {current && (
                <p className={separate ? "st-dim" : "st-warn"}>
                  {separate
                    ? "Your current workspace will remain available in Settings."
                    : "Atlas saves a recovery point first. The backup will replace the active workspace."}{" "}
                  Save edits and close other Atlas tabs before switching.
                </p>
              )}
              <label className="st-check">
                <input
                  type="checkbox"
                  required
                  disabled={checking}
                  checked={approved}
                  onChange={(e) => allow(e.target.checked)}
                />
                {current ? "I’m ready to switch workspaces" : "Use this backup as my starting workspace"}
              </label>
            </>
          )}
          <ErrorLine error={error} />
          <div className="st-tools">
            <button type="button" className="st-btn" onClick={close} disabled={checking}>
              Cancel
            </button>
            <button
              type="submit"
              className="st-btn primary"
              disabled={checking || (backup ? !approved || !name.trim() : !file || !password)}
            >
              <ShieldCheck size={16} aria-hidden />
              {checking ? (backup ? "Restoring…" : "Checking…") : backup ? "Restore workspace" : "Check file"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
