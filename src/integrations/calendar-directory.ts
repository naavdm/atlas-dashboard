import { randomUUID } from "node:crypto";
import { digest, LocalError } from "../files";
import {
  type CalendarSource,
  type CalendarChoicesReply,
  type CalendarChoicesRequest,
  googleCalendarId,
  graphCalendarId,
} from "../shared/calendar-choice";
import { clean, list, object, SourceFailure } from "./common";

export function calendarIdentity(source: CalendarSource, value: string) {
  // Google identifiers are email-shaped. Graph identifiers are case sensitive.
  return digest(["atlas.calendar.v1", source, source === "googleCalendar" ? value.toLowerCase() : value]);
}
export function validCalendarId(source: CalendarSource, value: string) {
  return (source === "googleCalendar" ? googleCalendarId : graphCalendarId).safeParse(value).success;
}

// Graph can vary URI casing and percent encoding on a continuation link.
// Only static collection names can change case. The opaque calendar ID must
// match exactly. Never pass an access token to an alternative host or path.
export function graphPage(input: unknown, first: URL) {
  try {
    if (typeof input !== "string" || input.length > 8192) throw Error();
    const url = new URL(input);
    if (url.origin !== first.origin || url.username || url.password || url.hash) throw Error();
    const want = first.pathname.split("/"),
      next = url.pathname.split("/");
    if (next.length !== want.length) throw Error();
    for (let i = 0; i < want.length; i++) {
      if (i === 4 && want[3] === "calendars") {
        if (decodeURIComponent(next[i]) !== decodeURIComponent(want[i])) throw Error();
      } else if (want[i].toLowerCase() !== next[i].toLowerCase()) throw Error();
    }
    // A continuation can carry an opaque skip token but must never ask
    // for other resources or fields beyond the original read projection.
    const fields = new Set((first.searchParams.get("$select") ?? "").toLowerCase().split(","));
    for (const [key, value] of url.searchParams) {
      const field = key.toLowerCase().replace(/^\$/, "");
      if (["expand", "access_token", "authorization"].includes(field)) throw Error();
      if (field === "select" && value.split(",").some((name) => !fields.has(name.toLowerCase().trim())))
        throw Error();
    }
    // Send only the continuation query. Preserve the known-good path.
    const canonical = new URL(first);
    canonical.search = url.search;
    return canonical.href;
  } catch {
    throw new SourceFailure("Invalid Outlook pagination link.");
  }
}

export function googlePage(token: unknown, first: URL) {
  if (typeof token !== "string" || !token.trim() || token.length > 4096)
    throw new SourceFailure("Invalid Google Calendar pagination token.");
  const url = new URL(first);
  url.searchParams.set("pageToken", token);
  return url.href;
}

type CalendarNames = { rows: { name: string; id: string }[]; partial: boolean };
export async function listCalendarNames(
  source: CalendarSource,
  get: (url: string) => Promise<unknown>,
): Promise<CalendarNames> {
  const google = source === "googleCalendar";
  const first = new URL(
    google
      ? "https://www.googleapis.com/calendar/v3/users/me/calendarList"
      : "https://graph.microsoft.com/v1.0/me/calendars",
  );
  first.search = new URLSearchParams(
    google
      ? {
          fields: "nextPageToken,items(id,summary,summaryOverride,accessRole,hidden,deleted,primary)",
          maxResults: "100",
          showDeleted: "false",
          showHidden: "false",
          minAccessRole: "reader",
        }
      : { $select: "id,name,isDefaultCalendar", $top: "100" },
  ).toString();
  const visited = new Set<string>(),
    unique = new Set<string>();
  const rows: CalendarNames["rows"] = [];
  let next = first.href,
    partial = false;
  while (next && visited.size < 4 && rows.length < 250) {
    if (visited.has(next)) throw new SourceFailure("Calendar list repeated. Try again later.");
    visited.add(next);
    const page = object(await get(next));
    const entries = list(google ? page.items : page.value);
    for (const entry of entries) {
      if (google) {
        if (
          entry.primary === true ||
          entry.deleted === true ||
          entry.hidden === true ||
          !["reader", "writer", "owner"].includes(String(entry.accessRole))
        )
          continue;
      } else if (entry.isDefaultCalendar !== false) continue;
      const id = entry.id;
      if (typeof id !== "string" || !validCalendarId(source, id)) {
        partial = true;
        continue;
      }
      const key = calendarIdentity(source, id);
      if (unique.has(key)) continue;
      if (rows.length >= 250) {
        partial = true;
        break;
      }
      unique.add(key);
      const label = clean(google ? entry.summaryOverride || entry.summary : entry.name, 96)
        .replace(/[\u202A-\u202E\u2066-\u2069]/g, "")
        .trim();
      rows.push({
        id,
        name:
          label && !label.toLowerCase().includes(id.toLowerCase()) ? label : "Calendar " + (rows.length + 1),
      });
    }
    const result = google ? page.nextPageToken : page["@odata.nextLink"];
    next = result ? (google ? googlePage(result, first) : graphPage(result, first)) : "";
  }
  return { rows, partial: partial || !!next };
}

type Offer = {
  choices: Map<string, string>;
  proof: string;
  expires: number;
  timer: ReturnType<typeof setTimeout>;
};
type Identity = Pick<CalendarChoicesRequest, "source" | "connection" | "grant" | "token">;
const proof = (c: Identity) => digest([c.source, c.connection, c.grant ?? null, c.token ?? null]);

// Names only reach the requesting dialog. A short-lived single-use selection
// is bound to this workspace, connection, provider and access credential.
export class CalendarOffers {
  private offers = new Map<string, Offer>();
  private inFlight = new Map<string, symbol>();
  private wait = new Map<string, number>();
  clear(id?: string) {
    if (id) {
      this.inFlight.delete(id);
      this.expire(id);
    } else {
      this.inFlight.clear();
      for (const offer of this.offers.values()) clearTimeout(offer.timer);
      this.offers.clear();
      this.wait.clear();
    }
  }
  private keep(connection: string, choices: Map<string, string>, proof: string) {
    // Cancel previous choices and discard the private mapping on expiry.
    // The timer only captures the connection ID, never a request credential.
    const ttl = 8 * 60_000;
    const timer = setTimeout(() => this.expire(connection), ttl).unref();
    this.offers.set(connection, { choices, proof, expires: Date.now() + ttl, timer });
  }
  private expire(id: string) {
    const old = this.offers.get(id);
    if (old) {
      clearTimeout(old.timer);
      this.offers.delete(id);
    }
  }
  async list(
    c: CalendarChoicesRequest,
    connected: Set<string>,
    load: () => Promise<CalendarNames>,
  ): Promise<CalendarChoicesReply> {
    const key = proof(c);
    // Retry-After also applies when the same token is pasted into a new dialog.
    const cooldown = digest([c.source, c.grant ?? null, c.token ?? null]);
    const now = Date.now();
    for (const [id, value] of this.offers) if (value.expires <= now) this.expire(id);
    for (const [id, at] of this.wait) if (at <= now) this.wait.delete(id);
    if (this.wait.has(cooldown))
      throw new LocalError(429, "Calendar listing is rate limited. Wait and try again.");
    if (this.inFlight.has(c.connection) || this.inFlight.size >= 4)
      throw new LocalError(409, "A calendar check is already running. Try again in a moment.");
    const attempt = Symbol();
    this.inFlight.set(c.connection, attempt);
    this.expire(c.connection);
    try {
      const data = await load();
      if (this.inFlight.get(c.connection) !== attempt)
        throw new LocalError(409, "The calendar check was canceled.");
      const choices = new Map<string, string>();
      const entries = data.rows.map(({ id, name }) => {
        const choice = randomUUID();
        const present = connected.has(calendarIdentity(c.source, id));
        if (!present) choices.set(choice, id);
        return { choice, name, connected: present };
      });
      if (this.offers.size >= 12) this.expire(this.offers.keys().next().value!);
      this.keep(c.connection, choices, key);
      return { entries, partial: data.partial };
    } catch (e) {
      if (e instanceof LocalError) throw e;
      if (e instanceof SourceFailure) {
        if (e.retryAt) {
          if (this.wait.size >= 32) this.wait.delete(this.wait.keys().next().value!);
          this.wait.set(cooldown, e.retryAt);
        }
        throw new LocalError(e.retryAt ? 429 : 400, e.message);
      }
      throw new LocalError(503, "Could not read the calendar list. Check the connection and permissions.");
    } finally {
      if (this.inFlight.get(c.connection) === attempt) this.inFlight.delete(c.connection);
    }
  }
  resolve(c: Identity, choice: string) {
    const offer = this.offers.get(c.connection);
    const selected = offer?.choices.get(choice);
    if (!offer || offer.expires <= Date.now() || offer.proof !== proof(c) || !selected)
      throw new LocalError(
        409,
        "That selection has expired or changed. Load your calendars and select it again.",
      );
    return selected;
  }
}
