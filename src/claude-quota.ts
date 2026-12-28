import { constants } from "node:fs";
import { open, lstat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { QuotaResult } from "./quota";
import { contextReading, contextStatus } from "./shared/context";

const snapshot = z
  .object({
    at: z.number().int().positive(),
    windows: z
      .array(
        z
          .object({
            minutes: z.union([z.literal(300), z.literal(10080)]),
            used: z.number().min(0).max(100),
            reset: z.number().int().positive().max(8_640_000_000_000_000),
          })
          .strict(),
      )
      .min(1)
      .max(2),
  })
  .strict();

async function readSnapshot<T>(
  path: string,
  parse: (snapshot: unknown) => T,
): Promise<T | { status: "off" | "waiting" | "unavailable" }> {
  if (process.env.ATLAS_CLAUDE !== "1") return { status: "off" };
  try {
    if (process.platform === "win32" && !(await lstat(path)).isFile()) return { status: "unavailable" };
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (
        !info.isFile() ||
        info.size > 1024 ||
        (process.getuid && (info.uid !== process.getuid() || info.mode & 0o077))
      )
        return { status: "unavailable" };
      return parse(JSON.parse(await file.readFile("utf8")));
    } finally {
      await file.close();
    }
  } catch (error) {
    return { status: (error as NodeJS.ErrnoException).code === "ENOENT" ? "waiting" : "unavailable" };
  }
}
export async function claudeQuota(dir: string): Promise<QuotaResult> {
  return readSnapshot<QuotaResult>(join(dir, "claude-quota.json"), (raw) => {
    const { at, windows } = snapshot.parse(raw);
    const now = Date.now();
    if (at > now || new Set(windows.map((w) => w.minutes)).size !== windows.length)
      return { status: "unavailable" };
    const active = windows.filter((w) => w.reset > now);
    return active.length ? { status: "ready", at, windows: active } : { status: "waiting" };
  });
}

export async function claudeContext(dir: string): Promise<z.infer<typeof contextStatus>> {
  return readSnapshot<z.infer<typeof contextStatus>>(join(dir, "claude-context.json"), (raw) => {
    const value = contextReading.parse(raw);
    return value.at > Date.now() ? { status: "unavailable" } : { status: "ready", ...value };
  });
}
