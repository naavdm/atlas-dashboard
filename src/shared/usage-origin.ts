import type { Connections } from "./connections";

// The same name can be used by multiple accounts, changed on a refresh or
// reused after deletion. Only a workspace connection ID can narrow a reader.
// "Manual" is reserved for entries that do not belong to an integration.
export const usageOrigin = (id: string) => "connection:" + id;

type Config = Pick<Connections["sources"][number]["config"], "id" | "label">;
const normalize = (label: string) => label.trim().normalize("NFC").toLowerCase();
export function originNames(sources?: { config: Config }[]) {
  const names = new Map<string, string>();
  const entries = sources?.filter(({ config }) => config.id && config.label) ?? [];
  const reserved = new Map<string, number>([["manual", 1]]);
  for (const {
    config: { label },
  } of entries) {
    const key = normalize(label);
    reserved.set(key, (reserved.get(key) ?? 0) + 1);
  }
  for (const {
    config: { label, id },
  } of entries.sort((a, b) => a.config.id.localeCompare(b.config.id))) {
    let name = label;
    if (reserved.get(normalize(label))! > 1) {
      // UUIDs normally differ in the first few characters, but never let
      // identical prefixes or a user-entered caption hide a second reader.
      const suffix = id.replaceAll("-", "");
      let n = 6;
      do {
        name = label + " · " + suffix.slice(0, n);
        n += 2;
      } while (n <= suffix.length + 2 && reserved.has(normalize(name)));
      while (reserved.has(normalize(name))) name += "·";
      reserved.set(normalize(name), 1);
    }
    names.set(usageOrigin(id), name);
  }
  return names;
}
export function originCaption(names: ReadonlyMap<string, string>, key: string) {
  const name = names.get(key);
  if (!name) return key === "Manual" ? key : "Unavailable";
  // A reader may itself be named after the reset option or a missing reader.
  return /^(?:all$|unavailable$|“)/i.test(name) ? "“" + name + "”" : name;
}

// Old label-only bookmarks remain usable for unique names. If a name is
// now shared or has gone away, fail closed instead of opening a larger set.
export function legacyOrigin(names: ReadonlyMap<string, string>, label: string) {
  if (label === "Manual") return label;
  for (const [key, name] of names) if (name === label) return key;
  return "unavailable";
}
