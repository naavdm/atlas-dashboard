import { z } from "zod";

export const storageFiles = ["layouts", "planner", "todos", "deadlines", "calendars", "connections"] as const;
export const fileLabels = {
  layouts: "Home layouts",
  planner: "Planner and AI records",
  todos: "Tasks and projects",
  deadlines: "Deadlines",
  calendars: "Calendar feeds",
  connections: "Integration settings",
} as const;
const protection = z.enum(["private", "system", "review", "unavailable"]);
const build = z.string().regex(/^\d+\.\d+\.\d+(?:-(beta|rc)\.\d+)?$/);
const upgrade = z.union([
  z.object({ version: build, status: z.enum(["fresh", "unavailable"]) }).strict(),
  z
    .object({
      version: build,
      status: z.literal("verified"),
      files: z.number().int().positive(),
      captured: z.string().datetime(),
      bytes: z.number().int().nonnegative(),
    })
    .strict(),
]);
export const storageSchema = z
  .object({
    upgrade: upgrade.optional(),
    location: z.enum(["linux", "desktop", "windows", "preview"]),
    access: protection,
    files: z
      .array(
        z
          .object({ name: z.enum(storageFiles), bytes: z.number().int().nonnegative(), access: protection })
          .strict(),
      )
      .max(storageFiles.length),
  })
  .strict();
export type StorageStatus = z.infer<typeof storageSchema>;
