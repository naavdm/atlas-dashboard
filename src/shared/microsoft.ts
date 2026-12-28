import { z } from "zod";

export const msSources = ["microsoft", "outlook", "oneDrive"] as const;
export type MicrosoftSource = (typeof msSources)[number];
export const msPermission = (source: MicrosoftSource) =>
  source === "oneDrive" ? "Files.Read" : source === "outlook" ? "Calendars.ReadBasic" : "Tasks.Read";
export const publicAppId = z.string().regex(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i);
const flow = z.string().uuid();
export const microsoftRequest = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("start"), client: publicAppId, source: z.enum(msSources),
      connection: flow, expectedRevision: flow.nullable().optional(),
    })
    .strict(),
  z.object({ action: z.literal("check"), flow }).strict(),
  z.object({ action: z.literal("cancel"), flow }).strict(),
]);
export type MicrosoftRequest = z.infer<typeof microsoftRequest>;
export type MicrosoftReply =
  | { state: "waiting"; flow: string; wait: number; code: string; url: string; expires: number }
  | { state: "authorized"; flow: string }
  | { state: "canceled" };
