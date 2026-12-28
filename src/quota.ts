import { version } from "../package.json";
import { spawn } from "node:child_process";
import { z } from "zod";

export type QuotaWindow = { minutes: number; used: number; reset: number };
export type QuotaResult =
  | { status: "off" | "waiting" | "unsupported" }
  | { status: "unavailable"; reason?: "launch" | "login" }
  | { status: "ready"; at: number; windows: QuotaWindow[] };

const windowSchema = z.object({
  usedPercent: z.number().min(0).max(100),
  windowDurationMins: z.number().int().positive().max(525600),
  resetsAt: z.number().int().positive().max(8_640_000_000_000),
});

// Whitelist the Codex bucket and numeric window fields. No raw RPC data reaches Home.
const bucketSchema = z.object({
  limitId: z.string().nullish(),
  primary: z.unknown().optional(),
  secondary: z.unknown().optional(),
});
const replySchema = z.object({
  rateLimitsByLimitId: z.preprocess(
    (v) => v && typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length ? undefined : v,
    z.object({ codex: bucketSchema.optional() }).nullish(),
  ),
  rateLimits: bucketSchema.nullish(),
});
function limits(rawResult: unknown): QuotaResult {
  const reply = replySchema.safeParse(rawResult);
  if (!reply.success) return { status: "unsupported" };
  const map = reply.data.rateLimitsByLimitId;
  const bucket = map?.codex ?? reply.data.rateLimits;
  // A legacy unnamed bucket is usable on its own. A multi-bucket response
  // with only unrelated IDs is not enough to assign it to Codex.
  if (map && !map.codex && bucket?.limitId !== "codex") return { status: "unsupported" };
  if (!bucket || (bucket.limitId != null && bucket.limitId !== "codex")) return { status: "unsupported" };
  const at = Date.now();
  const windows: QuotaWindow[] = [];
  for (const raw of [bucket.primary, bucket.secondary]) {
    const parsed = windowSchema.safeParse(raw);
    if (!parsed.success) continue;
    const { usedPercent, windowDurationMins, resetsAt } = parsed.data;
    const reset = resetsAt * 1000;
    if (reset <= at) continue;
    // The local history key is the duration. Never guess which of two
    // conflicting same-duration counters represents the user's allowance.
    const earlier = windows.find((w) => w.minutes === windowDurationMins);
    if (earlier) {
      if (earlier.used !== usedPercent || earlier.reset !== reset) return { status: "unsupported" };
      continue;
    }
    windows.push({ minutes: windowDurationMins, used: usedPercent, reset });
  }
  windows.sort((a, b) => b.minutes - a.minutes);
  return windows.length ? { status: "ready", windows, at } : { status: "unsupported" };
}

// One short-lived stdio client. No shell, browser-supplied arguments, prompts or turns.
function readLimits(binary: string, signal: AbortSignal): Promise<QuotaResult> {
  return new Promise((resolve) => {
    const child = spawn(binary, ["app-server"], {
      windowsHide: true,
      env: {
        ...(process.platform === "win32" && {
          USERPROFILE: process.env.USERPROFILE,
          SystemRoot: process.env.SystemRoot,
          LOCALAPPDATA: process.env.LOCALAPPDATA,
          APPDATA: process.env.APPDATA,
          TEMP: process.env.TEMP,
          TMP: process.env.TMP,
        }),
        HOME: process.env.ATLAS_USER_HOME,
        CODEX_HOME: process.env.CODEX_HOME,
        PATH: process.env.ATLAS_CLI_PATH,
        LANG: "C.UTF-8",
      },
      stdio: ["pipe", "pipe", "ignore"],
    });
    let buffer = "",
      bytes = 0,
      initialized = false,
      done = false;
    const timer = setTimeout(() => finish(), 8000);
    const stop = () => finish({ status: "off" });
    signal.addEventListener("abort", stop, { once: true });
    function finish(value: QuotaResult = { status: "unavailable" }) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      child.stdin.end();
      if (child.exitCode === null && !child.signalCode) {
        child.kill();
        const force = setTimeout(() => child.kill("SIGKILL"), 750);
        force.unref();
        child.once("close", () => clearTimeout(force));
      }
      resolve(value);
    }
    const send = (msg: object) => child.stdin.write(JSON.stringify(msg) + "\n");
    child.on("error", (error: NodeJS.ErrnoException) =>
      finish(["ENOENT", "EACCES", "ENOEXEC"].includes(error.code || "")
        ? { status: "unavailable", reason: "launch" } : undefined),
    );
    child.once("close", () => finish());
    child.stdin.on("error", () => finish());
    child.stdout.on("error", () => finish());
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (done) return;
      bytes += Buffer.byteLength(chunk);
      if (bytes > 512 * 1024) return finish();
      const lines = (buffer + chunk).split("\n");
      buffer = lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const message = JSON.parse(line);
          if (message.method || message.id !== (initialized ? 2 : 1)) continue;
          // Send only an actionable category. RPC errors can contain private details.
          const error = message.error;
          if (initialized && error && (error.code === 401 ||
              (typeof error.message === "string" &&
                /\b(not (?:logged|signed) in|authentication required|login required|requires? (?:a )?(?:chatgpt )?login)\b/i.test(error.message))))
            return finish({ status: "unavailable", reason: "login" });
          if (error || !message.result) return finish();
          if (initialized) return finish(limits(message.result));
          initialized = true;
          send({ method: "initialized" });
          send({ method: "account/rateLimits/read", id: 2 });
        } catch {
          return finish();
        }
      }
    });
    send({
      method: "initialize",
      id: 1,
      params: {
        clientInfo: { name: "atlas_dashboard", version },
      },
    });
  });
}

let cached: QuotaResult | undefined;
let expires = 0;
let pending: Promise<QuotaResult> | undefined;
let reader: AbortController | undefined;

// Changing account access is a hard boundary even when the path stays the same.
// A read already resolving must not populate the next account's 30-second cache.
export function resetQuota() {
  reader?.abort();
  reader = undefined;
  cached = undefined;
  expires = 0;
  pending = undefined;
}
export async function quota(): Promise<QuotaResult> {
  const binary = process.env.ATLAS_CODEX_BIN;
  if (!binary) return { status: "off" };
  if (cached && Date.now() < expires) return cached;
  if (pending) return pending;
  const current = new AbortController();
  reader = current;
  pending = readLimits(binary, current.signal)
    .catch((): QuotaResult => ({ status: "unavailable" }))
    .then((result): QuotaResult => {
      if (reader !== current) return { status: "off" };
      reader = undefined;
      cached = result;
      expires =
        result.status === "ready"
          ? Math.min(result.at + 30_000, ...result.windows.map((w) => w.reset))
          : Date.now() + 30_000;
      pending = undefined;
      return result;
    });
  return pending;
}
