import { execFile } from "node:child_process";
import { lstat, realpath } from "node:fs/promises";
import { createConnection } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { companionConfig } from "./device-host";
import { setupWorkspace } from "./first-run";
import { loadProviderSetup } from "./providers";

// Explicit terminal check only. No dashboard request, configuration write,
// address lookup, provider, identity header or permission to manage Serve.
type ReadStatus = (which: "machine" | "serve") => Promise<unknown>;
const installed: ReadStatus = async (which) => {
  const args = which === "machine" ? ["status", "--json", "--peers=false"] : ["serve", "status", "--json"];
  const { stdout } = await promisify(execFile)("/usr/bin/tailscale", args, {
    cwd: "/",
    env: { LANG: "C.UTF-8" },
    timeout: 3500,
    killSignal: "SIGKILL",
    maxBuffer: 1024 * 1024,
  });
  return JSON.parse(stdout);
};
const machine = z.object({
  BackendState: z.string(),
  Self: z.object({ DNSName: z.string(), Online: z.boolean() }),
});
const routes = z.object({
  TCP: z.record(z.string(), z.unknown()).nullish(),
  Web: z.record(z.string(), z.object({ Handlers: z.record(z.string(), z.unknown()) })).nullish(),
  AllowFunnel: z.record(z.string(), z.boolean()).nullish(),
});
const config = routes.extend({ Foreground: z.record(z.string(), routes).nullish() });
const https = z.strictObject({ HTTPS: z.literal(true) });
const proxy = z.strictObject({ Proxy: z.string() });

export function verifyRoute(input: unknown, host: string, socket: string) {
  const [name, port = "443"] = host.split(":");
  const key = name + ":" + port;
  const parsed = config.safeParse(input);
  if (!parsed.success) return "unknown";
  const all = [parsed.data, ...Object.values(parsed.data.Foreground ?? {})];
  if (all.some((r) => r.AllowFunnel?.[key])) return "public";
  const onPort = all.filter((r) => Object.hasOwn(r.TCP ?? {}, port) || Object.hasOwn(r.Web ?? {}, key));
  if (onPort.length === 0) return "missing";
  if (onPort.length !== 1) return "conflict";
  const rule = onPort[0];
  const handlers = rule.Web?.[key]?.Handlers;
  if (
    !https.safeParse(rule.TCP?.[port]).success ||
    !handlers ||
    Object.keys(handlers).length !== 1 ||
    proxy.safeParse(handlers["/"]).data?.Proxy !== "unix:" + socket
  )
    return "conflict";
  return rule === parsed.data ? "saved" : "temporary";
}

async function listening(path: string) {
  try {
    const s = await lstat(path);
    if (!s.isSocket() || s.uid !== process.getuid?.() || (s.mode & 0o777) !== 0o600) return false;
    return await new Promise<boolean>((resolve) => {
      const probe = createConnection(path);
      const finish = (ok: boolean) => {
        probe.destroy();
        resolve(ok);
      };
      probe.once("connect", () => finish(true));
      probe.once("error", () => finish(false));
      probe.setTimeout(1500, () => finish(false));
    });
  } catch {
    return false;
  }
}

export async function checkCompanion(root: string, read: ReadStatus = installed) {
  const notes: string[] = [];
  function stop(message: string) {
    notes.push(message);
    return { ok: false, notes };
  }
  const socket = join(root, "atlas-assistant.sock");
  let host: string;
  try {
    if (
      process.platform !== "linux" ||
      !process.getuid?.() ||
      !root.startsWith("/") ||
      (await realpath(root)) !== root ||
      Buffer.byteLength(socket) > 103
    )
      return stop("Use a regular Linux account and a short, private Atlas folder without links.");
    const workspace = await setupWorkspace(root);
    const setup = await loadProviderSetup(root, false);
    if (setup.issue && setup.issue !== "absent")
      return stop("Check the permissions and format of assistant-providers.json in Voice and privacy.");
    const env = setup.values;
    if (env.ATLAS_ASSISTANT_WORKSPACE && env.ATLAS_ASSISTANT_WORKSPACE !== workspace.id)
      return stop(
        "The selected workspace does not match the device settings. Check the workspace ID in Voice and privacy.",
      );
    try {
      host = companionConfig(env).host;
    } catch {
      return stop(
        "Set the workspace ID, private Tailscale address and owner login in assistant-providers.json. See the Assistant guide.",
      );
    }
  } catch {
    return stop(
      "Open Atlas locally and select a workspace first. Check that the data folder is private (0700).",
    );
  }
  notes.push("Private settings match the selected workspace.");
  const open = await listening(socket);
  notes.push(
    open
      ? "The private socket is listening."
      : "Start Atlas with ./atlas --companion and keep the workspace open.",
  );
  try {
    const status = machine.safeParse(await read("machine"));
    if (!status.success) return stop("Could not verify the local Tailscale status format.");
    if (status.data.BackendState !== "Running" || !status.data.Self.Online)
      return stop("Connect this computer to Tailscale, then check again.");
    if (status.data.Self.DNSName.toLowerCase().replace(/\.$/, "") !== host.split(":")[0])
      return stop("The private hostname does not match this computer’s Tailscale name.");
    switch (verifyRoute(await read("serve"), host, socket)) {
      case "public":
        return stop("Stop here. Funnel is enabled for this address. Use a private Serve address only.");
      case "missing":
        return stop(
          "No private HTTPS route on this port. Follow the dedicated Tailscale Serve step in the Assistant guide.",
        );
      case "conflict":
        return stop(
          "This port has a different or shared route. Use a dedicated HTTPS address whose only route is / to the Atlas socket. Leave existing apps untouched.",
        );
      case "unknown":
        return stop("Could not verify the private Serve configuration format.");
      case "temporary":
        notes.push("The route matches only while its Serve terminal stays open.");
        break;
      case "saved":
        notes.push("The saved private HTTPS route matches the Atlas socket.");
        break;
    }
  } catch {
    return stop(
      "Could not read Tailscale status. Check /usr/bin/tailscale and access to local Serve status.",
    );
  }
  if (open)
    notes.push(
      "Host checks passed. Verify the phone separately in Your devices. Check the owner login, pairing and last verified time.",
    );
  return { ok: open, notes };
}
