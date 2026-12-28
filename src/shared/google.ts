import { z } from "zod";

export const googleSources = ["google", "googleCalendar", "googleDrive"] as const;
export type GoogleSource = (typeof googleSources)[number];
export const googleSource = (source: string): source is GoogleSource =>
  source === "google" || source === "googleCalendar" || source === "googleDrive";
export const googlePermission = (source: GoogleSource) =>
  source === "googleDrive"
    ? "drive.metadata.readonly"
    : source === "googleCalendar"
      ? "calendar.events.readonly"
      : "tasks.readonly";
export const desktopAppId = z
  .string()
  .regex(/^\d{6,32}(?:-[a-zA-Z0-9_-]{1,128})?\.apps\.googleusercontent\.com$/);
export const desktopAppSecret = z.string().regex(/^[A-Za-z0-9_.-]{6,256}$/);
export const installedApp = z.object({
  installed: z.object({ client_id: desktopAppId, client_secret: desktopAppSecret.optional() }),
});
const flow = z.string().uuid();
export const googleRequest = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("start"),
      client: desktopAppId,
      secret: desktopAppSecret.optional(),
      calendarList: z.literal(true).optional(),
      source: z.enum(googleSources),
      connection: flow,
      expectedRevision: flow.nullable().optional(),
    })
    .strict()
    .refine((c) => !c.calendarList || c.source === "googleCalendar"),
  z.object({ action: z.literal("check"), flow }).strict(),
  z.object({ action: z.literal("cancel"), flow }).strict(),
]);
export type GoogleRequest = z.infer<typeof googleRequest>;
export type GoogleReply =
  | { state: "waiting"; flow: string; wait: number; url: string; expires: number }
  | { state: "authorized"; flow: string }
  | { state: "canceled" };
