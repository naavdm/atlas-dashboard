import { z } from "zod";

// No paths, timestamps, account names or file contents in discovery responses.
export const localHints = z
  .array(
    z.union([
      z.object({ source: z.literal("codex"), target: z.enum(["cli", "desktop"]) }).strict(),
      z.object({ source: z.enum(["hermes", "openclaw", "claude"]), target: z.literal("") }).strict(),
    ]),
  )
  .max(5);
export type LocalHint = z.infer<typeof localHints>[number];
export const localHintRequest = z.object({ action: z.literal("detect") }).strict();
