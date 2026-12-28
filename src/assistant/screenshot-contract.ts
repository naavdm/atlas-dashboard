import { z } from "zod";
import { credentialText } from "../shared/credential-text";

// A folder is a local capability. Don't put its name, file stamps or receipts
// into the timeline, history copy or device protocol.
export const screenshotSlot = z.strictObject({
  project: z.uuid(),
  folder: z.uuid(),
  identity: z.string().regex(/^[0-9a-f]{64}$/),
  received: z.int().min(0).max(32),
  checking: z.boolean().optional(),
  checked: z.int().nonnegative().optional(),
  last: z.int().nonnegative().optional(),
  issue: z.enum(["folder", "count", "limit", "image", "watch", "space"]).optional(),
  seen: z
    .array(z.strictObject({ name: z.hex().length(64), stamp: z.hex().length(64), hash: z.hex().length(64) }))
    .max(32),
});
export type Slot = z.infer<typeof screenshotSlot>;
export type FolderInfo = Pick<Slot, "project" | "folder" | "received" | "last" | "issue" | "checked">;
export const screenshotRequest = z
  .strictObject({
    type: z.literal("screenshots"),
    action: z.enum(["connect", "check", "disconnect"]),
    project: z.uuid(),
    name: z
      .string()
      .min(1)
      .max(48)
      .refine((v) => !credentialText(v))
      .nullable(),
    folder: z.uuid().nullable(),
  })
  .refine((v) => (v.action === "connect") === (v.folder === null));
