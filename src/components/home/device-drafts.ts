import { columns, visible, type Preferences, type Profile } from "./home-layout";
import { defaultRules, saveProfile } from "./home-screens";
import { sameLayout } from "./home-templates";
import { startDraft, type Draft } from "./live-layout";
import type { Device } from "./home-preview";

// The explicit device choice wins even if a monitor and a TV have identical dimensions.
export function previewProfile(device: Device, rotated: boolean): Profile {
  if (device === "monitor" || device === "tv") return device;
  return rotated ? `${device}Landscape` : `${device}Portrait`;
}
export function deviceLayout(prefs: Preferences, id: Profile) {
  return (prefs.screens ?? defaultRules(prefs.layout)).layouts[id];
}
export function deviceDraft(prefs: Preferences, id: Profile) {
  const layout = deviceLayout(prefs, id);
  return startDraft(layout, columns.flatMap((c) => visible(layout, c))[0]);
}
export function commitDevice(prefs: Preferences, id: Profile, draft: Draft) {
  if (!sameLayout(deviceLayout(prefs, id), draft.initial)) return null;
  const ready = { ...prefs, screens: prefs.screens ?? defaultRules(prefs.layout) };
  return saveProfile(ready, id, { ...ready, layout: draft.layout });
}
