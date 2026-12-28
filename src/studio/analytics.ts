import { credentialText } from "@shared/credential-text";
import { formatMoney } from "@shared/currency";
import { calendarClock } from "../lib/zoned";
import { useMemo } from "react";
import { sharedReadings } from "@shared/usage-cache";
import { usePlannerData, useStudio, useTodoData } from "./state";
import { useSources } from "./connections";

export const money = formatMoney();
export function useMoney() {
  const {
    prefs: { displayRate },
  } = useStudio();
  return useMemo(
    () => (displayRate ? formatMoney(displayRate) : money),
    [displayRate?.perUsd, displayRate?.currency],
  );
}
export const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 2 })
  .format;

export function useUsage(enabled = true) {
  const { timeZone, now } = useStudio();
  // Revisit retained future-dated imports when their minute arrives.
  // Unchanged snapshots hit the shared cache without walking any rows.
  const minute = Math.floor(now / 60000);
  const planner = usePlannerData(),
    projects = useTodoData().data?.projects,
    sources = useSources(true, enabled);
  const data = useMemo(
    () => (enabled ? sharedReadings(planner.data, sources.data, timeZone, projects) : []),
    [
      enabled,
      minute,
      planner.data?.usage,
      projects,
      planner.data?.assignments,
      planner.data?.jobs,
      planner.data?.rates,
      planner.data?.rules,
      sources.data,
      timeZone,
    ],
  );
  return { data, planner, sources };
}
export function download(
  name: string,
  contents: string | Blob,
  type = "application/json",
  originalName = name,
) {
  // Recovery blobs are encrypted. The Node companion is an immutable
  // bundled asset, not a document produced from a workspace.
  if (
    typeof contents === "string" &&
    name !== "atlas-mcp.mjs" &&
    (credentialText(originalName) ||
      credentialText(name) ||
      credentialText(type.startsWith("text/calendar") ? contents.replace(/\r?\n[ \t]/g, "") : contents))
  ) {
    window.dispatchEvent(new Event("atlas-export-blocked"));
    return false;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(contents instanceof Blob ? contents : new Blob([contents], { type }));
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  return true;
}
export function localInput(iso: string) {
  return calendarClock.input(iso);
}
