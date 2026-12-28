import { digest } from "../files";
import { day, safeLink } from "../shared/planner";
import type { Config, ExternalItem, Payload } from "../shared/connections";

// Only these user-facing errors may leave the adapter. Never relay an HTTP body,
// access key, private URL, stack, or provider's diagnostic.
export class SourceFailure extends Error {
  constructor(
    message?: string,
    readonly credentialsRejected = false,
    readonly retryAt?: number,
  ) {
    super(message);
  }
}
export type Obj = Record<string, unknown>;
export function object(v: unknown): Obj {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw new SourceFailure("Unexpected provider response. Check the API version.");
  return v as Obj;
}
export function maybe(v: unknown) {
  return v ? object(v) : {};
}
export function list(v: unknown) {
  if (!Array.isArray(v)) throw new SourceFailure("The service returned an unexpected list.");
  return v.map(object);
}
export function clean(value: unknown, limit = 160) {
  return (typeof value === "string" || typeof value === "number" ? String(value) : "")
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .trim()
    .slice(0, limit);
}

export const safeUrl = (v: unknown) => safeLink.safeParse(v).data ?? null;
export function item(
  kind: ExternalItem["kind"],
  title: unknown,
  key: unknown,
  extra: Partial<ExternalItem> = {},
): ExternalItem {
  const titleText = clean(title);
  if (!titleText || !clean(key)) throw new SourceFailure("The service returned an incomplete item.");
  return {
    key: kind + ":" + digest(String(key)).slice(0, 32),
    kind,
    title: titleText,
    project: "",
    state: "open",
    due: null,
    url: null,
    detail: "",
    ...extra,
  };
}
export function due(v: unknown) {
  if (v === null || v === undefined) return null;
  return day.safeParse(clean(v, 10)).data ?? null;
}
export type Context = {
  target: string;
  calendarId?: string;
  gitlabIdentity?: string;
  config: Config;
  get: (url: string, body?: string, metadata?: (headers: Headers) => void) => Promise<unknown>;
  warnings: string[];
};
export type Adapter = (
  c: Context,
) => Promise<Pick<Payload, "summary" | "items" | "completions" | "capacity" | "trackedTime" | "codingTime" | "rescueDays">>;
