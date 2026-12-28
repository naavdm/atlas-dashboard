import { useState } from "react";
import { FolderOpen, Copy } from "lucide-react";
import type { Command, Snapshot } from "./contracts";
import type { Focus } from "./context";
import type { FolderInfo } from "./screenshot-contract";

const reasons: Record<NonNullable<FolderInfo["issue"]>, string> = {
  folder:
    "Atlas couldn’t verify the original private folder. Check its permissions or reconnect to get a new one.",
  count: "Move older files out of this folder. Keep at most eight PNGs and 40 entries in total.",
  image: "A screenshot was skipped. Use a supported PNG that only you can edit. Check the name and size.",
  limit: "This folder has received 32 screenshots. Disconnect it and start a new one to continue.",
  watch: "Automatic checks are unavailable. Use Check folder to look for new screenshots.",
  space: "Atlas couldn’t save another screenshot. Check storage and the size of your visual library.",
};
export function InactiveFolders({
  s,
  write,
}: {
  s: Snapshot;
  write: (command: Command) => Promise<Snapshot>;
}) {
  const [note, tell] = useState("");
  const missing = s.config.setup?.screenshotFolders?.filter(
    (f) => !s.brief.projects.some((p) => p.key === f.project),
  );
  if (!missing?.length) return null;
  return (
    <details className="aa-folder">
      <summary>Inactive screenshot folders ({missing.length})</summary>
      <p>
        These projects are archived or unavailable. Checks are paused. Disconnect to stop future copies, even
        if a project returns. All files and saved visuals stay in place.
      </p>
      {missing.map(({ folder, project }) => (
        <div key={folder}>
          <code dir="ltr">~/.atlas-visuals/{folder}</code>
          <button
            onClick={() =>
              void write({ type: "screenshots", action: "disconnect", project, name: null, folder }).catch(
                () => tell("Couldn’t confirm the change. Check the project and try again."),
              )
            }
          >
            Disconnect
          </button>
        </div>
      ))}
      {note && <p role="status">{note}</p>}
    </details>
  );
}
export function ScreenshotFolder({
  project,
  s,
  write,
}: {
  project: Focus;
  s: Snapshot;
  write: (command: Command) => Promise<Snapshot>;
}) {
  const [confirm, review] = useState(false),
    [busy, wait] = useState(false),
    [note, tell] = useState("");
  const all = s.config.setup?.screenshotFolders;
  if (!all || project.key.startsWith("name:")) return null;
  const folder = all.find((f) => f.project === project.key);
  const path = folder ? "~/.atlas-visuals/" + folder.folder : "";
  if (!folder && project.parked) return null;
  async function apply(action: "connect" | "disconnect" | "check") {
    if (busy) return;
    wait(true);
    tell("");
    try {
      await write({
        type: "screenshots",
        action,
        project: project.key,
        name: project.name,
        folder: folder?.folder ?? null,
      });
      review(false);
      if (action === "disconnect") tell("Disconnected. Your files and saved visuals remain.");
    } catch {
      tell("Couldn’t confirm the change. Check the current connection before retrying.");
    } finally {
      wait(false);
    }
  }
  return (
    <details
      className="aa-folder"
      onToggle={(e) => {
        if (!e.currentTarget.open) {
          review(false);
          tell("");
        }
      }}
    >
      <summary>
        <FolderOpen size={16} />
        Screenshot folder
        {folder && (
          <span>
            {project.parked ? "Paused" : folder.issue ? "Needs review" : folder.received + " saved"}
          </span>
        )}
      </summary>
      {folder ? (
        <>
          {project.parked ? (
            <p>Checks are paused for this project.</p>
          ) : (
            <p>
              Save a PNG here on this computer. Replacing it with a different image saves a new version for{" "}
              {project.name}.
            </p>
          )}
          <div>
            <code dir="ltr">{path}</code>
            <button
              aria-label="Copy folder path"
              onClick={() =>
                void Promise.resolve()
                  .then(() => navigator.clipboard.writeText(path))
                  .then(
                    () => tell("Folder path copied."),
                    () => tell("Select and copy the path above."),
                  )
              }
            >
              <Copy size={16} />
            </button>
          </div>
          <p>
            {folder.received} of 32 saved
            {folder.last ? " · Last added " + new Date(folder.last).toLocaleString() : ""}
          </p>
          {folder.issue && <p role="alert">{reasons[folder.issue]}</p>}
          {folder.checked && (
            <p role="status">Last checked {new Date(folder.checked).toLocaleTimeString()}</p>
          )}
          {!project.parked && (
            <button disabled={busy} onClick={() => void apply("check")}>
              Check folder
            </button>
          )}
          {confirm ? (
            <>
              <p>
                Stop new copies? Files already saved will stay in the library. Reconnecting creates a fresh
                folder.
              </p>
              <button disabled={busy} onClick={() => void apply("disconnect")}>
                Confirm disconnect
              </button>
              <button disabled={busy} onClick={() => review(false)}>
                Cancel
              </button>
            </>
          ) : (
            <button disabled={busy} onClick={() => review(true)}>
              Disconnect folder
            </button>
          )}
        </>
      ) : (
        <>
          <p>
            Let Atlas collect screenshots for <strong>{project.name}</strong> from a new private folder on
            this computer. Checks run while the assistant is open and resume when you return.
          </p>
          <p>
            Anyone paired with this workspace can view saved copies. Shared calls can use their titles.
            Sending an image to a model still needs a separate choice. Only put screenshots you trust here.
          </p>
          {s.call ? (
            <p>End the call before connecting a new folder.</p>
          ) : all.length >= 8 ? (
            <p>Disconnect a folder before adding another.</p>
          ) : (
            <button disabled={busy} onClick={() => void apply("connect")}>
              Create folder for {project.name}
            </button>
          )}
        </>
      )}
      <small>
        Use files only you can edit · Static RGB or RGBA PNG · up to 2.5 MB and 2400 pixels per side · eight
        files at once
      </small>
      {note && <p role="status">{note}</p>}
    </details>
  );
}
