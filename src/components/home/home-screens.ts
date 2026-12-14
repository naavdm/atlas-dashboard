import { type Layout, type Profile, type ScreenRules, type Preferences } from "./home-layout";


export const profileNames: Record<Profile, string> = {
  phonePortrait: "Phone · Portrait",
  phoneLandscape: "Phone · Landscape",
  tabletPortrait: "Tablet · Portrait",
  tabletLandscape: "Tablet · Landscape",
  monitor: "Monitor",
  tv: "TV",
};
export type Dimensions = { width: number; height: number; display: string };
export function dimensions(): Dimensions {
  if (typeof window === "undefined") return { width: 1280, height: 800, display: "" };
  const { innerWidth: width, innerHeight: height, screen } = window;
  return { width, height, display: screen?.width && screen.height ? screen.width + "x" + screen.height : "" };
}
export function identifyScreen(
  { width, height, display }: Dimensions,
  displays: ScreenRules["displays"],
): Profile {
  const landscape = width > height;
  if (width < 600 || (landscape && height <= 540 && width < 1040))
    return landscape ? "phoneLandscape" : "phonePortrait";
  if (width < 1180 && !(height >= 1450 && width >= 900))
    return landscape ? "tabletLandscape" : "tabletPortrait";
  return displays[display] ?? (width >= 3000 ? "tv" : "monitor");
}
export function defaultRules(original: Layout): ScreenRules {
  return {
    mode: "off",
    pin: "monitor",
    displays: {},
    layouts: {
      phonePortrait: original,
      phoneLandscape: original,
      tabletPortrait: original,
      tabletLandscape: original,
      monitor: original,
      tv: original,
    },
  };
}
export function activeProfile(rules: ScreenRules | undefined, d: Dimensions): Profile | null {
  if (!rules || rules.mode === "off") return null;
  return rules.mode === "pin" ? rules.pin : identifyScreen(d, rules.displays);
}
export function forProfile(prefs: Preferences, id: Profile | null): Preferences {
  return id && prefs.screens ? { ...prefs, layout: prefs.screens.layouts[id] } : prefs;
}
// Preserve the manual layout when the editor changes the active profile.
export function saveProfile(prefs: Preferences, id: Profile | null, changes: Preferences): Preferences {
  if (!id || !prefs.screens) return changes;
  return {
    ...prefs,
    templates: changes.templates,
    screens: { ...prefs.screens, layouts: { ...prefs.screens.layouts, [id]: changes.layout } },
  };
}
