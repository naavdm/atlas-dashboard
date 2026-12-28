import { createHash } from "node:crypto";
import { projectAncestors } from "./shared/project-path";
import { projectPickerPage, suggestibleFolder } from "./shared/project-folder";
import type { Directory } from "./shared/projects";

type Frame = { url: string };
type Contents = { mainFrame: Frame };
type Sender = { senderFrame: Frame | null; sender: Contents };
type AppWindow = { isDestroyed(): boolean; isFocused(): boolean; webContents: Contents };
type OpenDialog = () => Promise<{ canceled: boolean; filePaths: string[] }>;

// The OS supplies one path. Hash it here, before crossing the IPC boundary.
// Do not walk directories, resolve links, inspect Git files or launch a CLI.
function fingerprint(raw: string): Directory | "invalid" {
  const canonical = projectAncestors(raw)[0];
  if (!canonical) return "invalid";
  const key = createHash("sha256").update(canonical).digest("hex");
  const name =
    raw
      .split(raw.startsWith("/") ? "/" : /[\\/]/)
      .filter(Boolean)
      .at(-1) ?? "";
  const label = suggestibleFolder(name) ? name : "Folder " + key.slice(0, 6);
  return { key, label };
}

export function projectFolderPicker(win: AppWindow, pick: OpenDialog) {
  let busy = false;
  return async (event: Sender, ...args: unknown[]): Promise<Directory | "invalid" | "unavailable" | null> => {
    if (busy || args.length) return "unavailable";
    busy = true;
    try {
      const frame = event.senderFrame;
      if (!frame) return "unavailable";
      const address = frame.url;
      const current = () =>
        !win.isDestroyed() &&
        event.sender === win.webContents &&
        frame === event.senderFrame &&
        frame === win.webContents.mainFrame &&
        frame.url === address;
      if (!projectPickerPage(address) || !current() || !win.isFocused()) return "unavailable";
      const result = await pick();
      if (!current()) return "unavailable";
      if (result.canceled !== false) return null;
      if (!Array.isArray(result.filePaths) || result.filePaths.length !== 1) return "invalid";
      return fingerprint(result.filePaths[0]);
    } catch {
      // Native errors may include a filesystem path. Never forward their text.
      return "unavailable";
    } finally {
      busy = false;
    }
  };
}
