import { z } from "zod";
import { isSharedHome, type SharedHome } from "./atlas-home-preferences";
import { homeDeadlinesSchema } from "./atlas-home";
import { todosSchema } from "./todos";
import { plannerSchema } from "./planner";
import { workspaceNameLimit } from "./atlas-setup";

const id = z.string().uuid();
const at = z.string().datetime();
const label = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .regex(/^[^\x00-\x1f\x7f]+$/);
const name = label(workspaceNameLimit);
export const identitySchema = z
  .object({
    name,
    id,
    family: id.optional(),
    issuePrefix: z.literal("LOCAL"),
    createdAt: at,
    actor: z.literal("owner"),
    action: z.literal("workspace.created"),
  })
  .strict();
export type Identity = z.infer<typeof identitySchema>;
export const portableSchema = z
  .object({
    format: z.literal("atlas-workspace"),
    version: z.literal(1),
    saved: at,
    name,
    home: z.custom<SharedHome>(isSharedHome),
    todos: todosSchema.strict(),
    planner: plannerSchema,
    deadlines: homeDeadlinesSchema.strict(),
  })
  .strict();
export type Portable = z.infer<typeof portableSchema>;
export const pointSchema = z
  .object({ id, at, label: label(100), size: z.number().int().nonnegative(), name })
  .strict();
export type Point = z.infer<typeof pointSchema>;
export const pointsSchema = z
  .object({ points: z.array(pointSchema), damaged: z.number().int().nonnegative() })
  .strict();
export const restoreReply = z.object({ id, point: pointSchema, from: id.optional() }).strict();
// An older client that does not supply a choice must not resume a reader.
export const recoverySources = z.enum(["paused", "exclude", "saved"]);
export type RecoverySources = z.infer<typeof recoverySources>;
const sourceChoice = recoverySources.default("paused");
export const recoveryCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("snapshot"), label: label(100) }).strict(),
  z.object({ action: z.literal("restore"), sources: sourceChoice, id }).strict(),
  z.object({ action: z.literal("check"), id }).strict(),
  z
    .object({ action: z.literal("import"), archive: portableSchema, keepBoth: z.boolean().optional() })
    .strict(),
  z.object({ action: z.literal("rename"), name }).strict(),
]);
export const maxBackup = 93 * 1024 * 1024;

// Issued only while normal workspace loading is blocked. A fresh challenge
// prevents a browser left open before a restart from selecting a copy.
export const startupInfo = z
  .object({
    challenge: id,
    state: z.enum(["records", "index", "locked", "opening"]),
    points: z.array(pointSchema),
    damaged: z.number().int().nonnegative(),
  })
  .strict();
export type StartupInfo = z.infer<typeof startupInfo>;
export const startupCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("retry"), challenge: id }).strict(),
  z.object({ action: z.literal("restore"), sources: sourceChoice, challenge: id, id }).strict(),
  z.object({ action: z.literal("import"), challenge: id, archive: portableSchema }).strict(),
]);
export const startupResult = z.object({ id: id.nullable() }).strict();
