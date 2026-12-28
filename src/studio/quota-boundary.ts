// Atlas is allowed to read usage windows, not account files. A boundary is
// the local clock when the reader changed. It contains no provider identity.
// Permissions cover this installation. A history clear covers one workspace.
export type QuotaProvider = "codex" | "claude";
export const quotaTools = ["codex", "claude"] as const;
export const quotaHistoryKey = (id: string, tool: QuotaProvider) =>
  (tool === "claude" ? "atlas.claude.v1:" : "atlas.quota.v1:") + id;
const linkKey = (tool: QuotaProvider) => "atlas.quota.reader.v1:" + tool;
const clearKey = (id: string, tool: QuotaProvider) => "atlas.quota.clear.v1:" + tool + ":" + id;
const event = "atlas-quota-boundary";
const volatile = new Map<string, number>();

function mark(key: string) {
  try {
    const saved = localStorage.getItem(key);
    if (!volatile.has(key)) {
      if (saved === null) return;
      const n = Number(saved);
      // A broken marker cannot prove that old observations are safe.
      return Number.isSafeInteger(n) && String(n) === saved ? n : Number.MAX_SAFE_INTEGER;
    }
  } catch {
    // Storage disabled. Use this window’s in-memory boundary.
  }
  return volatile.get(key);
}

function write(key: string, value: number) {
  try {
    localStorage.setItem(key, String(value));
    volatile.delete(key);
    return true;
  } catch {
    volatile.set(key, value);
    return false;
  } finally {
    window.dispatchEvent(new Event(event));
  }
}

// Zero is the original reader, allowing a seamless upgrade of v1 histories.
// A negative timestamp denotes a reader that was explicitly disabled.
export const readerMark = (tool: QuotaProvider) => mark(linkKey(tool)) ?? 0;
export const temporaryReader = (tool: QuotaProvider) => !!volatile.get(linkKey(tool));
export const clearedThrough = (id: string, tool: QuotaProvider) => mark(clearKey(id, tool)) ?? 0;

export function observeReader(id: string, tool: QuotaProvider, enabled: boolean) {
  const key = linkKey(tool);
  const old = mark(key);
  if (enabled) {
    if (old === undefined) write(key, 0);
    else if (old < 0 || old === Number.MAX_SAFE_INTEGER) write(key, Math.max(-old, Date.now()));
    return;
  }
  if (old === undefined) {
    // On the first launch after upgrading, an off source may have v1 rows.
    // Avoid a new marker for tools which have never been enabled.
    try {
      if ((localStorage.getItem(quotaHistoryKey(id, tool))?.length ?? 0) <= 2) return;
    } catch {
      return;
    }
  } else if (old < 0) return;
  write(key, -Date.now());
}

// Manual remedy for changing a CLI login without first disconnecting Atlas.
export function separateReader(tool: QuotaProvider) {
  if (readerMark(tool) < 0) return false;
  return write(linkKey(tool), Date.now());
}

export function forgetQuota(id: string, tool: QuotaProvider) {
  // A second tab or an unchanged Claude status-line snapshot must not re-save
  // a reading that was just cleared. No percentage or reset survives deletion.
  const through = Date.now();
  const stored = write(clearKey(id, tool), through);
  try {
    localStorage.removeItem(quotaHistoryKey(id, tool));
    // Removing a large history can make room for a previously blocked cutoff.
    const marker = volatile.get(linkKey(tool));
    const separated = !marker || write(linkKey(tool), marker);
    return (stored || write(clearKey(id, tool), through)) && separated;
  } catch {
    return false;
  }
}

export function watchBoundaries(notify: () => void) {
  const sync = (e: StorageEvent) => {
    if (e.key === null || e.key.startsWith("atlas.quota.reader.") || e.key.startsWith("atlas.quota.clear.")) {
      if (e.key !== null) volatile.delete(e.key);
      notify();
    }
  };
  window.addEventListener("storage", sync);
  window.addEventListener(event, notify);
  return () => {
    window.removeEventListener("storage", sync);
    window.removeEventListener(event, notify);
  };
}
