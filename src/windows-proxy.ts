import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
const run = promisify(execFile);

// Check the client end, never the Atlas listener or the server half.
// The PID must own this exact connection and run the Tailscale service.
export function ownsConnection(table: string, service: string, client: number, listener: number) {
  const pid = /^\s*PID\s*:\s*([1-9]\d*)\s*$/im.exec(service)?.[1];
  if (!pid) return false;
  return table.split("\n").some(row => {
    const f = row.trim().split(/\s+/);
    return f.length === 5 && f[0] === "TCP" && f[1] === "127.0.0.1:" + client &&
      f[2] === "127.0.0.1:" + listener && f[4] === pid;
  });
}
export async function windowsProxy(client: number, listener: number) {
  const system = join(process.env.SystemRoot!, "System32");
  const opts = { windowsHide: true, timeout: 5000, maxBuffer: 8 * 1024 * 1024 };
  const [table, service] = await Promise.all([
    run(join(system, "netstat.exe"), ["-ano", "-p", "tcp"], opts),
    run(join(system, "sc.exe"), ["queryex", "Tailscale"], opts),
  ]);
  return ownsConnection(table.stdout, service.stdout, client, listener);
}
