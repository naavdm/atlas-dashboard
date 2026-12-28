import { appearance, controlValue, defaultSetting, widgetControls } from "@shared/atlas-home-preferences";
import { setWidgetChoices, type Layout, type Widget } from "./home-layout";

export type Preset = { name: string; style: string[] };
export const builtIns: Preset[] = [
  { name: "Theme", style: [] },
  { name: "Lagoon", style: ["accent:mint", "surface:tint", "corner:soft", "title:natural"] },
  { name: "Dusk", style: ["accent:iris", "surface:ink", "spacing:tight", "corner:soft"] },
  { name: "Blueprint", style: ["accent:sky", "surface:tint", "spacing:tight", "corner:square"] },
  { name: "Ember", style: ["accent:gold", "surface:ink", "spacing:airy", "title:bold"] },
  { name: "Petal", style: ["accent:rose", "surface:clear", "title:natural"] },
];

// A style is an allow-list, never the source widget's entire settings array.
// Missing keys intentionally restore the corresponding theme defaults.
export function styleOf(choices: string[]) {
  return appearance.flatMap((key) => {
    const value = controlValue(choices, key);
    return value !== "default" && Object.hasOwn(widgetControls[key][1], value) ? [key + ":" + value] : [];
  });
}
export function restyle(choices: string[], style: string[]) {
  return [
    ...choices.filter((token) => !appearance.some((key) => token.startsWith(key + ":"))),
    ...styleOf(style),
  ];
}

export function applyStyle(layout: Layout, source: Widget, draft: string[], targets: Widget[]) {
  let next = layout;
  for (const id of new Set(targets)) {
    if (layout.hidden.includes(id)) continue;
    const previous = layout.settings?.[id] ?? defaultSetting(id);
    const choices = id === source ? draft : restyle(previous, draft);
    if (choices.length !== previous.length || choices.some((token) => !previous.includes(token)))
      next = setWidgetChoices(next, id, choices);
  }
  return next;
}

export function isStyle(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= appearance.length &&
    value.every((token) => typeof token === "string") &&
    JSON.stringify(styleOf(value)) === JSON.stringify(value)
  );
}

export const presetLimit = 32;
export function parsePresets(raw: string | null): Preset[] {
  const items: unknown = JSON.parse(raw ?? "[]");
  const names = new Set(builtIns.map((item) => item.name.toLowerCase()));
  if (!Array.isArray(items) || items.length > presetLimit) throw Error("Invalid style library");
  return items.map((item) => {
    if (
      !item ||
      typeof item.name !== "string" ||
      !item.name.trim() ||
      item.name.length > 32 ||
      item.name !== item.name.trim() ||
      names.has(item.name.toLowerCase()) ||
      !isStyle(item.style)
    )
      throw Error("Invalid style preset");
    names.add(item.name.toLowerCase());
    return { name: item.name, style: item.style };
  });
}
