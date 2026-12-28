import { lstat } from "node:fs/promises";
import { join } from "node:path";
import type { LocalHint } from "../shared/local-sources";

// A deliberately small allowlist. Check directories only, stop at symlinks,
// never follow client-supplied paths, list directory entries or open files.
// Setup must perform a separate, consented read before showing "Connected".
const locations: (LocalHint & { steps: string[] })[] = [
  { source: "codex", target: "cli", steps: [".codex"] },
  { source: "codex", target: "desktop", steps: [".local", "share", "chatgpt-desktop-account"] },
  { source: "claude", target: "", steps: [".claude", "projects"] },
  { source: "hermes", target: "", steps: [".hermes"] },
  { source: "openclaw", target: "", steps: [".openclaw", "state"] },
];

async function folder(root: string, steps: string[]) {
  try {
    let dir = root;
    for (const step of steps) {
      dir = join(dir, step);
      if (!(await lstat(dir)).isDirectory()) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function detectSources(root: string): Promise<LocalHint[]> {
  const hints: LocalHint[] = [];
  for (const { steps, ...hint } of locations) {
    if (await folder(root, steps)) hints.push(hint);
  }
  return hints;
}
