import { z } from "zod";
import { starterIds } from "./atlas-setup";
import { identitySchema } from "./recovery";
const id = z.string().uuid();
export const workspaceCommand = z.discriminatedUnion("action", [
  z
    .object({ action: z.literal("create"), starter: z.enum(starterIds), name: identitySchema.shape.name })
    .strict(),
  z.object({ action: z.literal("switch"), id }).strict(),
  z.object({ action: z.literal("archive"), id, archived: z.boolean() }).strict(),
]);
export type WorkspaceCommand = z.infer<typeof workspaceCommand>;
export const workspaceList = z
  .array(
    z
      .object({
        id,
        name: identitySchema.shape.name,
        createdAt: identitySchema.shape.createdAt,
        archived: z.boolean(),
      })
      .strict(),
  )
  .max(64);
export type CatalogItem = z.infer<typeof workspaceList>[number];
