import type { Planner } from "./planner";

export type SessionLink = Planner["assignments"][number]["data"];
type Session = Pick<SessionLink, "source" | "session" | "origin">;

// A provider session is only meaningful in its connection. Opening another
// account or replacing an agent feed can legitimately reuse the same value.
// The connection ID stays stable on refresh, relabel, pause and restart.
export function sessionIdentity(source: string, session: string, origin?: string) {
  return session ? source + (origin ? "@" + origin : "") + ":" + session : "";
}

export const sessionKeyFor = ({ source, session, origin }: Session) =>
  sessionIdentity(source, session, origin);

export function findAssignment(links: Planner["assignments"], row: Session) {
  return links.find(
    ({ data }) => data.source === row.source && data.origin === row.origin && data.session === row.session,
  )?.data;
}

// Keep long internal connection IDs out of chooser captions and filter chips.
export function filterCaption(field: string, value: string) {
  return field === "session"
    ? value.replace(/^([a-zA-Z]+)@([0-9a-f]{8})[0-9a-f-]{28}:/, "$1 · $2 / ")
    : value;
}
// The text displayed by a datalist must also be an exact selectable value.
// Never silently choose between two readers with the same shortened prefix.
export function sessionChoices(keys: string[]) {
  const values = new Map<string, string>();
  const captions = new Map<string, string>();
  const ambiguous = new Set<string>();
  // Many thousands of sessions may share a connection. Format its prefix
  // once, but check for ambiguous captions across the complete key set.
  const prefixes = new Map<string, string>();
  let prefix = "";
  let short = "";
  for (const key of keys) {
    if (!prefix || !key.startsWith(prefix)) {
      prefix = key.slice(0, key.indexOf(":") + 1);
      const cached = prefixes.get(prefix);
      if (cached !== undefined) short = cached;
      else {
        short = filterCaption("session", prefix);
        prefixes.set(prefix, short);
      }
    }
    const text = short === prefix ? key : short + key.slice(prefix.length);
    if (values.has(text) && values.get(text) !== key) ambiguous.add(text);
    captions.set(key, text);
    values.set(text, key);
  }
  for (const text of ambiguous) values.delete(text);
  return {
    caption(key: string) {
      const text = captions.get(key);
      return text && !ambiguous.has(text) ? text : key;
    },
    key(text: string) {
      return values.get(text) ?? text;
    },
    // A pasted ID can match many sources. Resolve only on submit, never on a
    // partial keystroke. A missing qualified key or caption must stay missing
    // even if another session happens to have that exact text as its own ID.
    exactId(text: string) {
      if (!text || text.includes(":") || text.includes(" · ") || text === "Unassigned") return;
      let found: string | undefined;
      for (const key of keys) {
        const colon = key.indexOf(":");
        if (colon < 0 || key.length !== colon + 1 + text.length || !key.endsWith(text)) continue;
        if (found && found !== key) return;
        found = key;
      }
      return found;
    },
  };
}
