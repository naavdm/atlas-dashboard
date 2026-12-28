import { z } from "zod";

export const providers = {
  google: "Google Calendar",
  outlook: "Outlook",
  ics: "iCalendar",
  file: "ICS file",
};
export const calendarColors = ["cyan", "violet", "mint", "amber", "rose", "blue"] as const;
export const calendarLimit = 6;
export const maxCalendarBytes = 2 * 1024 * 1024;
// A booking suggestion is reliable only for a complete day inside the source window.
export const dayMs = 86400000;
export const fileHorizon = (now: number) => ({ start: now - 2 * dayMs, end: now + 35 * dayMs });
export const cloudHorizon = (now: number) => {
  const midnight = Math.floor(now / dayMs) * dayMs;
  return { start: midnight - 8 * dayMs, end: midnight + 37 * dayMs };
};
export const refreshMs = 15 * 60_000;
// This allowlist is the entire failure contract. URLs, server messages and
// calendar text must never become diagnostics or be sent to a client.
export const calendarFailures = {
  access: "The provider denied access. Get a fresh private subscription link from your calendar app.",
  missing: "The provider couldn’t find this calendar. Check whether its subscription link changed.",
  page: "This link opened a web page. Copy the ICS subscription link from your calendar app.",
  blocked: "Atlas needs a direct HTTPS calendar link on a public host. You can also import an ICS file.",
  limited: "The provider is limiting requests.",
  temporary: "The calendar service is temporarily unavailable.",
  offline: "Atlas couldn’t reach the calendar. Check the connection on the computer running Atlas.",
  large: "This calendar exceeds 2 MB. Try a smaller calendar or export.",
  format: "Couldn’t read this calendar. Check the ICS format, time zones and number of events.",
  series: "Atlas can’t determine the times for a calendar series. Export it with one time zone per series or split the series into separate events.",
} as const;
export type CalendarFailure = keyof typeof calendarFailures;
const id = z.string().uuid();
const label = {
  name: z
    .string()
    .trim()
    .min(1)
    .max(44)
    .regex(/^[^\x00-\x1f\x7f]+$/),
  color: z.enum(calendarColors),
};
export const calendarEventSchema = z.object({
  title: z.string().max(220),
  location: z.string().max(180),
  start: z.number().int(),
  end: z.number().int(),
  allDay: z.boolean(),
  // Nominal UTC fields carry a floating local clock across process and time-zone boundaries.
  floating: z.literal(true).optional(),
  free: z.boolean().optional(),
  tentative: z.boolean().optional(),
});
export const calendarSchema = z.object({
  id,
  ...label,
  provider: z.enum(["google", "outlook", "ics", "file"]),
  visible: z.boolean(),
  // refreshed is the expansion time. Re-expanding a local recurrence
  // never makes the file itself newer.
  refreshed: z.number(),
  importedAt: z.number().nullable().optional(),
  revision: z.int().nonnegative().optional(),
  checked: z.number(),
  failed: z.boolean(),
  failure: z.enum(Object.keys(calendarFailures) as CalendarFailure[]).optional(),
  retryAt: z.int().positive().max(8_640_000_000_000_000).optional(),
  events: z.array(calendarEventSchema).max(2000),
});
export const calendarsSchema = z.array(calendarSchema).max(calendarLimit);
export type Calendar = z.infer<typeof calendarSchema>;
export type CalendarEvent = z.infer<typeof calendarEventSchema>;
const revision = z.int().nonnegative();
export const calendarCommand = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("add"),
      ...label,
      provider: calendarSchema.shape.provider,
      source: z.string().trim().min(1).max(maxCalendarBytes),
    })
    .strict(),
  z
    .object({
      action: z.literal("replace"),
      id,
      ...label,
      provider: calendarSchema.shape.provider,
      source: z.string().trim().min(1).max(maxCalendarBytes),
      expectedRevision: revision,
    })
    .strict(),
  z
    .object({
      action: z.literal("edit"),
      id,
      ...label,
      visible: z.boolean(),
      expectedRevision: revision.optional(),
    })
    .strict(),
  z.object({ action: z.literal("remove"), id, expectedRevision: revision.optional() }).strict(),
  z.object({ action: z.literal("refresh"), id, force: z.boolean(), expectedRevision: revision.optional() }).strict(),
]);
export type CalendarCommand = z.infer<typeof calendarCommand>;
