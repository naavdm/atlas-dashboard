
import { ArrowLeft, Cloud, RefreshCw } from "lucide-react";
import { localStarter, statusLabels, type HomeSync } from "./home-sync";
import { profileNames } from "./home-screens";
import { profileIds, widgetIds, widgets, locationOf, visible, type Layout } from "./home-layout";
import { sharedHome, equal, reconcile } from "./home-merge";

export function HomeSyncPanel({ sync, back }: { sync: HomeSync; back: () => void }) {
  const { status, failed, base, conflict, prefs } = sync.snapshot();
  const initial = localStarter;
  const local = sharedHome(prefs, base);
  const online = conflict?.remote.preferences ?? initial;
  const candidate = (choice: "device" | "atlas") =>
    conflict && conflict.remote.revision < base.revision
      ? choice === "device"
        ? local
        : online
      : reconcile(base.preferences ?? initial, local, online, choice).combined;
  const mine = candidate("device"),
    theirs = candidate("atlas");
  const busy = status === "syncing" || status === "checking";
  const details = {
    synced: document.documentElement.dataset.atlasHost ? "Your layout is saved to Atlas Host." : "Your layout is saved to this computer.",
    pending: "Your edits will sync shortly.",
    checking: "Checking your private workspace for updates…",
    syncing: "Saving your settings to Atlas…",
    paused: "Sync is paused locally. You can continue editing here.",
    offline: "Atlas couldn’t be reached. This browser will retry when you reconnect.",
    locked: "Reopen Atlas from this computer to resume syncing.",
    invalid: "Check the saved layouts. Sync supports up to 100 named layouts.",
    unavailable: "Sync is unavailable for this workspace. Changes stay locally.",
    deferred: "Another device changed Home. Close the editor or sync now to apply the updates.",
    conflict:
      "Both versions have edits to the same settings. Choose which version to use for those edits. Other changes will be combined.",
  };
  function summary(home: typeof local, other: typeof local) {
    const lines: string[] = [];
    function compare(name: string, a?: Layout, b?: Layout) {
      if (equal(a, b)) return;
      if (!a || !b) {
        lines.push(name + (a ? " · Saved" : " · Removed"));
        return;
      }
      const describe = (l: Layout, id: (typeof widgetIds)[number]) => {
        const opts = l.settings?.[id] ? " · " + l.settings[id].join(", ") : "";
        if (l.hidden.includes(id)) return "hidden" + opts;
        const col = locationOf(l, id);
        return col + " " + (visible(l, col).indexOf(id) + 1) + " · " + (l.sizes[id] || "medium") + opts;
      };
      const changes = widgetIds.filter((w) => describe(a, w) !== describe(b, w));
      const structural = changes.filter(
        (w) =>
          a.hidden.includes(w) !== b.hidden.includes(w) ||
          locationOf(a, w) !== locationOf(b, w) ||
          a.sizes[w] !== b.sizes[w] ||
          !equal(a.settings?.[w], b.settings?.[w]),
      );
      for (const id of structural.length ? structural : changes)
        lines.push(name + " · " + widgets[id] + " · " + describe(a, id));
      if (!changes.length) lines.push(name + " · Hidden widget order");
    }
    compare("Manual", home.layout, other.layout);
    for (const id of profileIds)
      compare(profileNames[id], home.screens?.layouts[id], other.screens?.layouts[id]);
    if (home.screens?.mode !== other.screens?.mode)
      lines.push("Automatic switching · " + (home.screens?.mode ?? "off"));
    const find = (s: typeof local, n: string) => s.templates.find((t) => t.name.toLowerCase() === n);
    for (const n of new Set([...home.templates, ...other.templates].map((t) => t.name.toLowerCase()))) {
      const a = find(home, n),
        b = find(other, n);
      compare(a?.name || b!.name, a?.layout, b?.layout);
    }
    return (
      <div className="hy-differences">
        {lines.length ? (
          lines.map((line, i) => <small key={i}>{line}</small>)
        ) : (
          <small>{home.templates.length} saved layouts</small>
        )}
      </div>
    );
  }
  return (
    <div className="hy-panel">
      <header className="hl-header">
        <button type="button" className="hl-icon" autoFocus aria-label="Back to layout" onClick={back}>
          <ArrowLeft size={18} />
        </button>
        <h2 id="hy-heading">Layout sync</h2>
      </header>
      <div className="hl-scroll">
        <strong role="status">
          <Cloud size={19} />
          {statusLabels[status]}
        </strong>
        <p>{details[status]}</p>
        {failed && (
          <p role="alert">
            Browser storage is unavailable. Keep Home open until Atlas confirms your changes.
          </p>
        )}
        {status === "conflict" && conflict && (
          <>
            <div className="hy-compare">
              <div>
                {summary(mine, theirs)}
                <button type="button" onClick={() => void sync.check("device")}>
                  Keep this device
                </button>
              </div>
              <div>
                {summary(theirs, mine)}
                <button type="button" onClick={() => void sync.check("atlas")}>
                  Use Atlas
                </button>
              </div>
            </div>
          </>
        )}
        <div className="hy-scope">
          <h3>Shared with your workspace</h3>
          <p>
            Home layout, widget settings, named templates, automatic switching and the six screen layouts.
          </p>
          <h3>Only on this device</h3>
          <p>Quick Note text, timer progress, pinned profiles and display type overrides.</p>
        </div>
      </div>
      <footer className="hl-actions">
        {status === "paused" ? (
          <button type="button" onClick={sync.resume}>
            Resume sync
          </button>
        ) : (
          <>
            <button type="button" disabled={busy} onClick={sync.pause}>
              Pause sync
            </button>
            {status !== "conflict" && (
              <button type="button" disabled={busy} onClick={() => void sync.check()}>
                <RefreshCw size={14} />
                Sync now
              </button>
            )}
          </>
        )}
        <button className="hl-primary" type="button" onClick={back}>
          Back
        </button>
      </footer>
    </div>
  );
}
