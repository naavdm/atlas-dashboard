import { z } from "zod";

// Primary calendars retain the original empty target. A non-empty target
// is a stable local comparison key, never a provider address or feed URL.
export type CalendarSource = "googleCalendar" | "outlook";
export const isCalendarSource = (source: string): source is CalendarSource =>
  source === "googleCalendar" || source === "outlook";
export const calendarKey = z.string().regex(/^[0-9a-f]{64}$/);

export const googleCalendarId = z
  .string()
  .max(320)
  .regex(/^[a-zA-Z0-9_+#.!~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/);
export const manualGoogleId = googleCalendarId.refine((id) =>
  /@(?:group(?:\.v)?|resource|import)\.calendar\.google\.com$/i.test(id),
);
export const graphCalendarId = z
  .string()
  .max(1024)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_/+-]{1,1019}={0,2}$/);

export const calendarPick = z.union([
  z.object({ choice: z.string().uuid() }).strict(),
  z.object({ googleId: manualGoogleId }).strict(),
]);
export type CalendarPick = z.infer<typeof calendarPick>;

export const calendarChoicesRequest = z
  .object({
    connection: z.string().uuid(),
    source: z.enum(["googleCalendar", "outlook"]),
    grant: z.string().uuid().optional(),
    token: z
      .string()
      .min(6)
      .max(8192)
      .regex(/^[!-~]+$/)
      .optional(),
  })
  .strict()
  .refine((c) => !!c.grant !== !!c.token);
export type CalendarChoicesRequest = z.infer<typeof calendarChoicesRequest>;
export const calendarChoicesReply = z
  .object({
    entries: z
      .array(
        z
          .object({
            choice: z.string().uuid(),
            name: z.string().min(1).max(96),
            connected: z.boolean(),
          })
          .strict(),
      )
      .max(250),
    partial: z.boolean(),
  })
  .strict();
export type CalendarChoicesReply = z.infer<typeof calendarChoicesReply>;
