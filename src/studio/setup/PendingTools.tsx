import { useEffect, useState } from "react";
import { PlugZap, X } from "lucide-react";
import { providers, type Connections, type Source } from "@shared/connections";
import { setupReadingReady } from "./suggestions";
import { go, useStudio } from "../state";
import { ErrorLine } from "../ui";

import { setupStorage, setupUpdated, useDeviceChoices } from "./device";
const key = setupStorage.tools;
function read(id: string): Source[] {
  try {
    const raw = JSON.parse(localStorage.getItem(key(id)) ?? "[]");
    if (Array.isArray(raw))
      return [
        ...new Set(raw.filter((v): v is Source => typeof v === "string" && Object.hasOwn(providers, v))),
      ];
  } catch {
    /* No list if the browser blocks storage. */
  }
  return [];
}
// Read the latest value on each write. No task, account or plan content is retained.
export function updateToolList(id: string, add: Source[], remove: Source[] = []) {
  try {
    const next = [...new Set([...read(id), ...add])].filter((s) => !remove.includes(s));
    if (next.length) localStorage.setItem(key(id), JSON.stringify(next));
    else localStorage.removeItem(key(id));
    setupUpdated();
    return true;
  } catch {
    return false;
  }
}
export function PendingTools({ data }: { data: Connections }) {
  const {
    workspace: { id },
    now,
    prefs,
  } = useStudio();
  const tools = useDeviceChoices(id, read);
  const [error, warn] = useState("");
  const existing = (source: Source) => data.sources.filter((s) => s.config.source === source);
  const completed = tools
    .filter((t) => existing(t).some((s) => setupReadingReady(s, Math.max(now, Date.now()), prefs.refresh)))
    .join(",");
  useEffect(() => {
    if (completed && !updateToolList(id, [], completed.split(",") as Source[]))
      warn("Couldn’t update your list. Check storage access.");
  }, [id, completed]);
  if (!tools.length) return null;
  const forget = (items: Source[]) =>
    warn(updateToolList(id, [], items) ? "" : "Couldn’t update your list. Check storage access.");
  return (
    <section className="az-pending st-stack" aria-label="Finish connecting">
      <div className="st-between">
        <h2>
          <PlugZap size={17} aria-hidden /> Finish connecting
        </h2>
        <button className="st-link" type="button" onClick={() => forget(tools)}>
          Clear list
        </button>
      </div>
      <small>Saved on this device during setup. Clearing a suggestion leaves connections unchanged.</small>
      <div className="az-pending-items">
        {tools.map((source) => {
          const current = existing(source)[0];
          return (
            <div key={source}>
              <button
                type="button"
                className="st-link"
                onClick={() =>
                  go("integrations", current ? "manage:" + current.config.id : "connect:" + source)
                }
              >
                {current ? "Review" : "Set up"} {providers[source]}
              </button>
              <button
                type="button"
                className="st-icon"
                aria-label={"Dismiss " + providers[source]}
                onClick={() => forget([source])}
              >
                <X size={15} aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
      <ErrorLine error={error} />
    </section>
  );
}
