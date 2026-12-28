import { z } from "zod";

export const hex = z.string().regex(/^#[0-9a-f]{6}$/i);
const designSchema = z.object({
  base: z.enum(["aurora", "ion"]),
  accent: hex,
  background: hex,
  texture: z.enum(["glow", "plain", "grid"]),
  font: z.enum(["inter", "technical", "system"]),
  headings: z.enum(["technical", "natural"]),
  scale: z.number().int().min(90).max(120),
  spacing: z.enum(["compact", "regular", "roomy"]),
  surface: z.enum(["soft", "flat", "ink"]),
  radius: z.number().int().min(0).max(24),
  edges: z.boolean(),
});
export type Design = z.infer<typeof designSchema>;
export const themeLimit = 24;
const library = z
  .object({
    active: z.string().nullable(),
    items: z
      .array(z.object({ name: z.string().trim().min(1).max(32), design: designSchema }))
      .max(themeLimit),
  })
  .refine(
    ({ items, active }) =>
      new Set(items.map((t) => t.name.toLowerCase())).size === items.length &&
      (active === null || items.some((t) => t.name === active)),
  );
export type ThemeLibrary = z.infer<typeof library>;
export const themeLibrary = library.catch(() => ({ items: [], active: null }));
export const activeDesign = (themes: ThemeLibrary) =>
  themes.items.find((t) => t.name === themes.active)?.design;

export function defaults(base: Design["base"]): Design {
  const ion = base === "ion";
  return {
    base,
    accent: ion ? "#11dffb" : "#49e1f7",
    background: "#030e16",
    texture: ion ? "plain" : "glow",
    font: ion ? "technical" : "inter",
    headings: "technical",
    scale: 100,
    spacing: "regular",
    surface: ion ? "flat" : "soft",
    radius: ion ? 10 : 17,
    edges: ion,
  };
}
export function saveDesign(
  themes: ThemeLibrary,
  name: string,
  design: Design,
  editing: string | null,
): ThemeLibrary | string {
  const label = name.trim();
  if (!label || label.length > 32) return "Enter a name of up to 32 characters.";
  const exists = themes.items.find((t) => t.name.toLowerCase() === label.toLowerCase());
  if ((exists && exists.name !== editing) || ["aurora", "ion"].includes(label.toLowerCase()))
    return "That name is already in use.";
  if (!exists && themes.items.length >= themeLimit) return "Remove a theme before saving another.";
  const entry = { name: label, design };
  return library.parse({
    active: label,
    items: exists ? themes.items.map((t) => (t === exists ? entry : t)) : [...themes.items, entry],
  });
}

// Keep the canvas dark and the accent readable even for extreme picker inputs.
// Store the original swatches so they round-trip without accumulating adjustments.
export function tone(color: string, role: "accent" | "background") {
  const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  const mix = (fraction: number) => rgb.map((v) => v + (255 - v) * fraction);
  const luminance = (values: number[]) =>
    values.reduce((sum, c, i) => {
      const n = c / 255;
      return sum + [0.2126, 0.7152, 0.0722][i] * (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
    }, 0);
  let channels = rgb;
  if (role === "background") {
    const factor = Math.min(1, 30 / Math.max(1, ...rgb));
    channels = rgb.map((v) => v * factor);
  } else if (luminance(rgb) < 0.53) {
    let low = 0,
      high = 1;
    for (let i = 0; i < 9; i++) {
      const mid = (low + high) / 2;
      if (luminance(mix(mid)) < 0.53) low = mid;
      else high = mid;
    }
    channels = mix(high);
  }
  return "#" + channels.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
}

const vars = [
  "--look-accent",
  "--look-bg",
  "--look-font",
  "--look-heading",
  "--look-scale",
  "--look-radius",
  "--look-step",
] as const;
const flags = ["look", "texture", "finish", "edges", "titles"] as const;
export function mirrorDesign(doc: Document, from: Document) {
  const root = doc.documentElement;
  const source = from.documentElement;
  root.className = source.className;
  for (const flag of flags) if (source.dataset[flag]) root.dataset[flag] = source.dataset[flag];
  for (const key of vars) root.style.setProperty(key, source.style.getPropertyValue(key));
}
export function paintDesign(doc: Document, base: Design["base"], theme?: Design) {
  const root = doc.documentElement;
  root.classList.toggle("aurora", (theme?.base ?? base) === "aurora");
  if (!theme) {
    for (const flag of flags) delete root.dataset[flag];
    for (const key of vars) root.style.removeProperty(key);
    return;
  }
  const fonts = {
    inter: '"Atlas Inter", system-ui, sans-serif',
    technical: '"Atlas Display", sans-serif',
    system: "system-ui, sans-serif",
  };
  root.dataset.look = theme.font;
  root.dataset.texture = theme.texture;
  root.dataset.finish = theme.surface;
  root.dataset.edges = String(theme.edges);
  root.dataset.titles = theme.headings;
  root.style.setProperty("--look-accent", tone(theme.accent, "accent"));
  root.style.setProperty("--look-bg", tone(theme.background, "background"));
  root.style.setProperty("--look-font", fonts[theme.font]);
  root.style.setProperty(
    "--look-heading",
    theme.headings === "technical" ? fonts.technical : fonts[theme.font],
  );
  root.style.setProperty("--look-scale", String(theme.scale / 100));
  root.style.setProperty("--look-radius", theme.radius + "px");
  root.style.setProperty("--look-step", String({ compact: 0.72, regular: 1, roomy: 1.35 }[theme.spacing]));
}
