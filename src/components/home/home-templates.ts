import { upgradeLayout, validGeometry } from "@shared/atlas-home-preferences";
import { columns, decodeLayout, widgetIds, type Layout, type Widget } from "./home-layout";

export { localTemplates as homeTemplates } from "./local-home";

export function sameLayout(a: Layout, b: Layout) {
  return (
    columns.every(
      (c) => a.lanes[c].join() === b.lanes[c].join() && a.geometry?.tracks[c] === b.geometry?.tracks[c],
    ) &&
    widgetIds.every(
      (w) =>
        a.hidden.includes(w) === b.hidden.includes(w) &&
        a.sizes[w] === b.sizes[w] &&
        a.geometry?.heights[w] === b.geometry?.heights[w] &&
        a.geometry?.dials[w] === b.geometry?.dials[w] &&
        a.settings?.[w]?.join() === b.settings?.[w]?.join(),
    )
  );
}

const fileFormat = "atlas-home-layout";
export const maxLayoutBytes = 16384;
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function exactKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    object(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
function knownWidgets(list: unknown): list is Widget[] {
  return (
    Array.isArray(list) && list.every((w) => widgetIds.includes(w)) && list.length === new Set(list).size
  );
}

// Local storage may recover old layouts. Portable files must match the public schema exactly.
function checkedLayout(data: unknown): Layout {
  const invalid = new Error("Invalid layout. Choose a JSON file exported from Atlas Home.");
  if (
    !exactKeys(data, ["lanes", "hidden", "sizes"]) &&
    !(exactKeys(data, ["lanes", "hidden", "sizes", "geometry"]) && validGeometry(data.geometry))
  )
    throw invalid;
  const { lanes, hidden, sizes } = data;
  if (!exactKeys(lanes, columns) || !columns.every((col) => knownWidgets(lanes[col]))) throw invalid;
  const ids = columns.flatMap((col) => lanes[col]);
  if (
    !knownWidgets(ids) ||
    ids.length !== widgetIds.length ||
    !knownWidgets(hidden) ||
    hidden.length === ids.length
  )
    throw invalid;
  if (
    !object(sizes) ||
    !knownWidgets(Object.keys(sizes)) ||
    !Object.values(sizes).every((v) => v === "large" || v === "small")
  )
    throw invalid;
  return decodeLayout(data);
}

export function exportLayout(layout: Layout) {
  // Never serialize the preferences object, local layout names, widget contents or account context.
  const safe = checkedLayout({
    lanes: layout.lanes,
    hidden: layout.hidden,
    sizes: layout.sizes,
    ...(layout.geometry ? { geometry: layout.geometry } : {}),
  });
  return JSON.stringify({ format: fileFormat, version: 1, layout: safe }, null, 2);
}
export function importLayout(text: string): Layout {
  if (text.length > maxLayoutBytes) throw new Error("Layout files must be 16 KB or smaller.");
  let data: unknown;
  try {
    data = JSON.parse(text, upgradeLayout);
  } catch {
    throw new Error("Could not read the file. Choose an Atlas layout in JSON format.");
  }
  if (!exactKeys(data, ["format", "version", "layout"]) || data.format !== fileFormat)
    throw new Error("Choose a layout file exported from Atlas Home.");
  if (data.version !== 1) throw new Error("This version of the layout file is unsupported.");
  return checkedLayout(data.layout);
}
