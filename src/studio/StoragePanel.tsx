import { useEffect, useState } from "react";
import { HardDrive, RefreshCw } from "lucide-react";
import { storageSchema, fileLabels } from "@shared/storage";
import { forgetQuota, quotaHistoryKey, quotaTools } from "./quota-boundary";
import { storageKey } from "../components/home/home-layout";
import { store } from "../components/home/twin-store";
import { useResource, useStudio, go } from "./state";
import { ErrorLine, Fold, Load, Modal, Panel } from "./ui";

import { setupStorage, setupUpdated, setupEvent } from "./setup/device";
const labels = {
  quota: "quota history",
  note: "quick note",
  draft: "setup choices",
  records: "saved setup draft",
  tools: "deferred tools",
  undo: "layout undo",
};
const explanations = {
  quota: "Remove saved Codex and Claude Code readings from this device?",
  note: "Erase this workspace’s Quick note on this device? Notes in your notebook stay intact.",
  draft: "Clear answers to setup questions. Any explicitly saved setup draft stays intact.",
  records: "Remove the saved plan and its selected records. This does not change your workspace.",
  tools: "Forget the tools you wanted to connect later. Current connections stay intact.",
  undo: "Remove the previous Home layout saved by setup. This does not change the current layout.",
};
const setupKeys = Object.keys(setupStorage) as (keyof typeof setupStorage)[];
const paths = {
  linux: "~/.atlas-local",
  desktop: "Atlas Dashboard/workspace in your Linux application data folder",
  windows: "%APPDATA%\\Atlas Dashboard\\workspace",
  preview: "Private preview profile on the preview host",
};
const access = {
  private: "Owner only",
  system: "Windows permissions",
  review: "Review permissions",
  unavailable: "Access unavailable",
};
function size(n: number) {
  return n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(1) + " MB";
}
type Summary = {
  setup: { key: keyof typeof setupStorage; bytes: number }[];
  note: number;
  quota: number;
  manual?: number;
  tracker?: number;
};
const length = (value: string | null) => new TextEncoder().encode(value ?? "").length;
export function StoragePanel() {
  const {
    workspace: { id },
    prefs,
    configure,
  } = useStudio();
  const q = useResource("storage", storageSchema, true, 0);
  const [dialog, open] = useState<keyof typeof labels>();
  const [inspection, refresh] = useState(0);
  const [result, set] = useState<Summary>();
  const [error, fail] = useState("");
  const note = "atlas.note:" + storageKey(id);
  const quota = quotaTools.map((tool) => quotaHistoryKey(id, tool));
  const data = q.data;
  useEffect(() => {
    let live = true;
    async function read() {
      const personal = await store(id).catch(() => undefined);
      if (!live) return;
      try {
        set({
          setup: setupKeys
            .map((key) => ({ key, bytes: length(localStorage.getItem(setupStorage[key](id))) }))
            .filter((s) => s.bytes > 0),
          note: length(localStorage.getItem(note)),
          quota: quota.reduce((n, k) => n + length(localStorage.getItem(k)), 0),
          manual: personal ? (personal.manualLog?.length ?? 0) : undefined,
          tracker: personal ? (personal.history?.length ?? 0) : undefined,
        });
      } catch {
        fail("This browser has blocked local storage.");
      }
    }
    void read();
    const update = () => void read();
    window.addEventListener("storage", update);
    window.addEventListener(setupEvent, update);
    return () => {
      live = false;
      window.removeEventListener("storage", update);
      window.removeEventListener(setupEvent, update);
    };
  }, [id, inspection]);
  function remove() {
    try {
      if (dialog === "quota" && !quotaTools.map((tool) => forgetQuota(id, tool)).every(Boolean))
        throw Error();
      if (dialog === "note") localStorage.removeItem(note);
      if (dialog && dialog !== "note" && dialog !== "quota") {
        localStorage.removeItem(setupStorage[dialog](id));
        setupUpdated();
      }
      fail("");
    } catch {
      fail("Couldn’t remove all selected data. Check storage access.");
    }
    refresh((n) => n + 1);
    open(undefined);
  }
  return (
    <Panel
      anchor="storage"
      title="Storage"
      icon={HardDrive}
      tools={
        <button
          className="st-icon"
          aria-label="Inspect storage"
          disabled={q.isFetching}
          onClick={() => {
            refresh((n) => n + 1);
            void q.refetch();
          }}
        >
          <RefreshCw size={15} />
        </button>
      }
    >
      <Load query={q} />
      {data && (
        <>
          <div className="st-between">
            <strong>{size(data.files.reduce((n, f) => n + f.bytes, 0))} in active files</strong>
            <small>{access[data.access]}</small>
          </div>
          <p>{paths[data.location]}</p>
          {data.upgrade?.status === "verified" && (
            <Fold title="Verified upgrade copy">
              <strong>Before {data.upgrade.version} · {new Date(data.upgrade.captured).toLocaleString()}</strong>
              <p>{data.upgrade.files} files · {size(data.upgrade.bytes)} · upgrade-saves/{data.upgrade.version}/profile</p>
              <p>Atlas checked the saved bytes against the original workspace files. Choose Inspect storage to verify again. Keep this unencrypted copy private. It can contain connection settings.</p>
              <small>See Backups and recovery before downgrading. Device settings, assistant history and earlier recovery points stay separate.</small>
            </Fold>
          )}
          {data.upgrade?.status === "unavailable" && (
            <p className="st-warn" role="status">Atlas couldn’t verify the upgrade copy. Keep your current profile, save an encrypted export and check the recovery guide before downgrading.</p>
          )}
          <Fold title="Workspace storage">
            {data.files.map((f) => (
              <div key={f.name} className="st-row">
                <span className="grow">
                  {fileLabels[f.name]}
                  <br />
                  <small>{access[f.access]}</small>
                </span>
                <strong>{size(f.bytes)}</strong>
              </div>
            ))}
            <small>
              File sizes exclude backups and device storage. Calendar subscriptions can include private links.
              Protect the entire folder.
              {data.location === "windows"
                ? " Windows manages access. Review the folder’s Security tab."
                : " Owner only checks file mode and ownership. It does not imply encryption."}
            </small>
          </Fold>
          {(data.access === "review" || data.files.some((f) => f.access === "review")) && (
            <p className="st-warn">Review the data folder’s access before adding personal information.</p>
          )}
        </>
      )}
      <Fold title="Data on this device">
        <label className="st-check">
          <input
            type="checkbox"
            checked={prefs.keepQuota}
            onChange={(e) => configure({ keepQuota: e.target.checked })}
          />
          Save quota history
        </label>
        <p>
          Turn this off to stop recording new readings. Clear existing data separately. Backups and other
          workspaces stay intact.
        </p>
        {prefs.keepQuota && <>
          <label className="st-check">
            <input type="checkbox" checked={prefs.quotaArchive} onChange={(e)=>configure({quotaArchive:e.target.checked})}/>
            Keep 28 days for both quota readers
          </label>
          <p>By default the selected reader keeps up to seven days. The longer view also saves checks you already make in alerts or setup. It adds no requests. Older readings use hourly samples. Returning to seven days trims each reader on its next saved check.</p>
        </>}
        {result && (
          <>
            <div className="st-row">
              <span className="grow">Quota history · {size(result.quota)}</span>
              {!!result.quota && (
                <button className="st-link" onClick={() => open("quota")}>
                  Clear quota history
                </button>
              )}
            </div>
            <div className="st-row">
              <span className="grow">Quick note · {size(result.note)}</span>
              {!!result.note && (
                <button className="st-link" onClick={() => open("note")}>
                  Clear quick note
                </button>
              )}
            </div>
            {result.setup.map((s) => (
              <div className="st-row" key={s.key}>
                <span className="grow">
                  {labels[s.key][0].toUpperCase() + labels[s.key].slice(1)} · {size(s.bytes)}
                </span>
                <button className="st-link" aria-label={"Clear " + labels[s.key]} onClick={() => open(s.key)}>
                  Clear
                </button>
              </div>
            ))}
            <div className="st-row">
              <span className="grow">
                {result.manual === undefined
                  ? "Personal storage unavailable"
                  : result.manual + " manual days · " + result.tracker + " tracker days"}
              </span>
              <button className="st-link" onClick={() => go("personal")}>
                Manage readings
              </button>
            </div>
          </>
        )}
      </Fold>
      <ErrorLine error={error} />
      {dialog && (
        <Modal compact title={"Clear " + labels[dialog] + "?"} close={() => open(undefined)}>
          <p>{explanations[dialog]} You can’t undo this here.</p>
          <div className="st-tools">
            <button className="st-btn" data-focus onClick={() => open(undefined)}>
              Cancel
            </button>
            <button className="st-btn danger" onClick={remove}>
              Clear data
            </button>
          </div>
        </Modal>
      )}
    </Panel>
  );
}
