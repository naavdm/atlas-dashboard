import type { SharedHome, HomeRevision } from "@shared/atlas-home-preferences";
import { decodeLayout, profileIds, standard, type Preferences, type ScreenRules } from "./home-layout";
import { defaultRules } from "./home-screens";

export const emptyHome: SharedHome = { layout: standard, templates: [] };
export const initialRevision: HomeRevision = { revision: 0, preferences: null };

// Canonicalize lane order, hidden cards and size keys before comparing device snapshots.
export function sharedHome(prefs: Preferences | SharedHome, base: HomeRevision): SharedHome {
  const result: SharedHome = {
    layout: decodeLayout(prefs.layout),
    templates: prefs.templates.map((t) => ({ name: t.name, layout: decodeLayout(t.layout) })),
  };
  if (prefs.screens) {
    const layouts = {} as ScreenRules["layouts"];
    for (const id of profileIds) layouts[id] = decodeLayout(prefs.screens.layouts[id]);
    result.screens = {
      mode: prefs.screens.mode === "pin" ? (base.preferences?.screens?.mode ?? "off") : prefs.screens.mode,
      layouts,
    };
  }
  return result;
}
export function localHome(shared: SharedHome, prev: Preferences): Preferences {
  const prefs: Preferences = { layout: shared.layout, templates: shared.templates };
  if (shared.screens) {
    prefs.screens = {
      ...shared.screens,
      mode: prev.screens?.mode === "pin" ? "pin" : shared.screens.mode,
      pin: prev.screens?.pin ?? "monitor",
      displays: prev.screens?.displays ?? {},
    };
  }
  return prefs;
}
export const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Merge changes to separate profiles and named layouts. A simultaneous edit of the same
// layout needs an explicit choice, since combining widget moves can duplicate cards.
export function reconcile(
  base: SharedHome,
  here: SharedHome,
  there: SharedHome,
  choice?: "device" | "atlas",
) {
  let conflicts = 0;
  function merge<T>(original: T, a: T, b: T): T {
    if (equal(a, b) || equal(original, b)) return a;
    if (equal(original, a)) return b;
    conflicts++;
    return choice === "atlas" ? b : a;
  }
  const combined: SharedHome = { layout: merge(base.layout, here.layout, there.layout), templates: [] };
  const byName = (s: SharedHome) => new Map(s.templates.map((t) => [t.name.toLowerCase(), t]));
  const [before, local, remote] = [base, here, there].map(byName);
  for (const name of new Set([...remote.keys(), ...local.keys()])) {
    const template = merge(before.get(name), local.get(name), remote.get(name));
    if (template) combined.templates.push(template);
  }
  if (here.screens && there.screens) {
    const start = base.screens ?? defaultRules(base.layout);
    const layouts = {} as ScreenRules["layouts"];
    for (const id of profileIds)
      layouts[id] = merge(start.layouts[id], here.screens.layouts[id], there.screens.layouts[id]);
    combined.screens = {
      mode: merge(start.mode === "auto" ? "auto" : "off", here.screens.mode, there.screens.mode),
      layouts,
    };
  } else {
    const screens = merge(base.screens, here.screens, there.screens);
    if (screens) combined.screens = screens;
  }
  return { combined, conflicts };
}
