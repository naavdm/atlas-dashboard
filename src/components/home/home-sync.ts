import { clientHeaders } from "@shared/release";
import { upgradeLayout } from "@shared/atlas-home-preferences";
import {
  isHomeRevision,
  isSharedHome,
  templateLimit,
  type HomeRevision,
  type SharedHome,
} from "@shared/atlas-home-preferences";
import { starterHome } from "@shared/atlas-setup";
import { storageKey, readPreferences, type Preferences } from "./home-layout";
import { sharedHome, localHome, reconcile, initialRevision, emptyHome, equal } from "./home-merge";

export const statusLabels = {
  checking: "Checking sync",
  syncing: "Syncing",
  synced: "Synced",
  pending: "Waiting to sync",
  paused: "Sync paused",
  offline: "Offline · Retry",
  conflict: "Review changes",
  deferred: "Updates ready",
  unavailable: "Sync unavailable",
  invalid: "Check layouts",
  locked: "Sign in again",
};
type Status = keyof typeof statusLabels;
type Decision = "atlas" | "device";
type State = {
  prefs: Preferences;
  base: HomeRevision;
  failed: boolean;
  status: Status;
  conflict?: { remote: HomeRevision; count: number };
  epoch: number;
};
// Both sides of a revision-zero merge must use the same starting layout.
export const localStarter = starterHome("overview");
function read(key: string, initial: SharedHome): State {
  const prefs = readPreferences(key);
  try {
    const saved = localStorage.getItem(key);
    const meta = JSON.parse(saved ?? "null", upgradeLayout)?.sync;
    return {
      prefs: saved === null ? localHome(initial, prefs) : prefs,
      failed: false,
      base: isHomeRevision(meta?.base) ? meta.base : initialRevision,
      status: meta?.paused ? "paused" : "checking",
      epoch: 0,
    };
  } catch {
    return { prefs, failed: true, base: initialRevision, status: "checking", epoch: 0 };
  }
}

export function createHomeSync(companyId: string, initial = emptyHome) {
  const key = storageKey(companyId);
  const path = "/api/workspace/atlas/owner/home-layouts/" + encodeURIComponent(companyId);
  const subscribers = new Set<() => void>();
  let state = read(key, initial);
  let timer: number | undefined;
  let request: AbortController | undefined;
  let running = false,
    covered = false,
    editing = false,
    again = false;
  let generation = 0;
  // Only remember a token together with the exact decoded public response.
  // Never send one restored from browser storage or after replacing a workspace.
  let checked: { stamp: string; value: HomeRevision } | undefined;
  function set(patch: Partial<State>, persist = false) {
    state = { ...state, ...patch };
    if (persist) {
      try {
        localStorage.setItem(
          key,
          JSON.stringify({ ...state.prefs, sync: { base: state.base, paused: state.status === "paused" } }),
        );
        state.failed = false;
      } catch {
        state.failed = true;
      }
    }
    for (const listener of subscribers) listener();
  }
  function schedule(delay = 0) {
    if (!running || !companyId || state.status === "paused") return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void sync(), delay);
  }
  function save(prefs: Preferences) {
    const paused = state.status === "paused";
    set({ prefs, status: paused ? "paused" : state.conflict ? "conflict" : "pending" }, true);
    if (!paused) schedule(400);
  }
  function pause() {
    generation++;
    request?.abort();
    request = undefined;
    window.clearTimeout(timer);
    set({ status: "paused", conflict: undefined }, true);
  }
  function resume() {
    set({ status: "checking" }, true);
    schedule();
  }
  async function sync(choice?: Decision, explicit = false) {
    if (!running || !companyId || state.status === "paused") return;
    if (covered && state.status === "synced" && !explicit) return;
    if (request) {
      again = true;
      return;
    }
    if (state.status === "conflict" && !choice && !explicit) return;
    const epoch = generation;
    const abort = new AbortController();
    request = abort;
    const timeout = window.setTimeout(() => abort.abort(), 12000);
    const options: RequestInit = { credentials: "same-origin", cache: "no-store", signal: abort.signal };
    function fail(code: number) {
      set({
        status:
          code === 401 || code === 403
            ? "locked"
            : code === 404
              ? "unavailable"
              : code === 400 || code === 413
                ? "invalid"
                : "offline",
      });
    }
    if (explicit || choice) set({ status: "checking" });
    try {
      const prior = checked;
      const response = await fetch(path, {
        ...options,
        headers: { "X-Atlas-Watch": prior?.stamp ?? "initial" },
      });
      if (epoch !== generation) return;
      if (!response.ok) {
        fail(response.status);
        return;
      }
      const reply: unknown = await response.json();
      if (epoch !== generation) return;
      let remote = reply;
      let stamp = "";
      if (reply && typeof reply === "object" && "stamp" in reply && typeof reply.stamp === "string") {
        stamp = reply.stamp;
        if ("unchanged" in reply && reply.unchanged === true && prior && prior.stamp === stamp) {
          if (!choice && !explicit && state.status === "synced" && state.base === prior.value) return;
          remote = prior.value;
        } else if ("snapshot" in reply) remote = reply.snapshot;
      }
      if (!isHomeRevision(remote)) {
        set({ status: "unavailable" });
        return;
      }
      checked = /^[a-f0-9]{64}$/.test(stamp) ? { stamp, value: remote } : undefined;
      const { base, prefs, conflict } = state;
      const local = sharedHome(prefs, base);
      if (!isSharedHome(local)) {
        set({ status: "invalid" });
        return;
      }
      // Older starters store explicit medium sizes and map keys in creation order.
      // Compare all three versions in the same format so focus never saves a no-op.
      const online = sharedHome(remote.preferences ?? initial, remote);
      const original = sharedHome(base.preferences ?? initial, base);
      const decision = choice && conflict && equal(conflict.remote, remote) ? choice : undefined;
      const reset = remote.revision < base.revision;
      const { combined, conflicts } = reset
        ? { combined: decision === "atlas" ? online : local, conflicts: 1 }
        : reconcile(original, local, online, decision);
      if (conflicts && !decision) {
        set({ status: "conflict", conflict: { remote, count: conflicts } });
        return;
      }
      if (combined.templates.length > templateLimit) {
        set({ status: "invalid" });
        return;
      }
      const changed = !equal(local, combined);
      if (changed && editing && !decision && !explicit) {
        set({ status: "deferred", conflict: undefined });
        return;
      }
      let accepted = remote;
      if (!equal(combined, online)) {
        set({ status: "syncing" });
        const result = await fetch(path, {
          ...options,
          method: "POST",
          headers: { ...clientHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({ expectedRevision: remote.revision, preferences: combined }),
        });
        if (epoch !== generation) return;
        if (result.status === 409) {
          again = true;
          set({ status: "pending" });
          return;
        }
        if (!result.ok) {
          fail(result.status);
          return;
        }
        const saved: unknown = await result.json();
        if (epoch !== generation) return;
        if (
          !isHomeRevision(saved) ||
          saved.revision !== remote.revision + 1 ||
          !equal(saved.preferences, combined)
        )
          throw new Error("Unconfirmed save");
        accepted = saved;
      }
      if (prefs !== state.prefs) {
        // If the previous edit was accepted unchanged, the new edit follows that revision.
        // Otherwise keep the prior base so remote changes remain part of reconciliation.
        again = true;
        if (!changed) set({ base: accepted, conflict: undefined, status: "pending" }, true);
        else set({ status: "pending" });
        return;
      }
      const next = changed ? localHome(combined, prefs) : prefs;
      const persist = changed || !equal(base, accepted);
      if (persist || state.status !== "synced")
        set(
          {
            prefs: next,
            base: accepted,
            conflict: undefined,
            status: "synced",
            epoch: state.epoch + Number(changed),
          },
          persist,
        );
    } catch {
      if (generation === epoch) set({ status: "offline" });
    } finally {
      window.clearTimeout(timeout);
      if (request === abort) {
        request = undefined;
        if (again) {
          again = false;
          schedule(650);
        }
      }
    }
  }
  function storage(event: StorageEvent) {
    if (event.key !== key && event.key !== null) return;
    generation++;
    request?.abort();
    request = undefined;
    const next = read(key, initial);
    set({ ...next, epoch: state.epoch + Number(!equal(next.prefs, state.prefs)), conflict: undefined });
    if (!covered) schedule(500);
  }
  function start() {
    if (!companyId) return;
    running = true;
    const check = () => {
      if (!covered && !document.hidden) schedule(100);
    };
    const interval = window.setInterval(check, 45000);
    window.addEventListener("online", check);
    window.addEventListener("atlas:host-change", check);
    window.addEventListener("focus", check);
    window.addEventListener("storage", storage);
    document.addEventListener("visibilitychange", check);
    schedule();
    return () => {
      running = false;
      generation++;
      request?.abort();
      request = undefined;
      window.clearTimeout(timer);
      window.clearInterval(interval);
      window.removeEventListener("online", check);
      window.removeEventListener("atlas:host-change", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("storage", storage);
      document.removeEventListener("visibilitychange", check);
    };
  }
  return {
    subscribe: (listener: () => void) => {
      subscribers.add(listener);
      return () => {
        subscribers.delete(listener);
      };
    },
    snapshot: () => state,
    start,
    // Preserve pending local saves. Only suspend background reads. A reveal
    // picks up remote edits with the normal revision and conflict checks.
    cover: (value: boolean) => {
      if (covered === value) return;
      covered = value;
      if (!covered && !document.hidden) schedule(100);
    },
    save,
    pause,
    resume,
    check: (choice?: Decision) => sync(choice, true),
    edit: (open: boolean) => {
      editing = open;
      if (!open && state.status === "deferred") schedule();
    },
  };
}
export type HomeSync = ReturnType<typeof createHomeSync>;
