#!/usr/bin/env node
import { spawn, execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { once } from "node:events";

process.umask(0o077);
const [cmd, value, portArg] = process.argv.slice(2);
const root = process.env.ATLAS_HOST_DIR || join(homedir(), ".local/share/atlas-host");
const file = join(root, "devices.json");
const server = fileURLToPath(new URL("../dist/server.mjs", import.meta.url));
const fail = message => { console.error(message); process.exit(1); };
if (process.platform !== "linux" || !root.startsWith("/")) fail("Atlas Host requires a private Linux data directory.");
if (cmd === "init") mkdirSync(root, { mode: 0o700, recursive: true });
if (!existsSync(root)) fail("Run init first.");
const info = lstatSync(root);
if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077)) fail("Use a private host directory.");
const ts = (...args) => JSON.parse(execFileSync("tailscale", [...args, "--json"], {timeout: 8000, maxBuffer: 8e6}));
const config = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
const initial = JSON.stringify(config);
function save(c) {
  const lock = file + ".edit";
  writeFileSync(lock, "", {flag:"wx",mode:0o600});
  try {
    const current = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
    if (JSON.stringify(current) !== initial) throw Error("Device access changed. Check status and retry.");
  const temp = file + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(c, null, 2), {flag: "wx", mode: 0o600});
  renameSync(temp, file);
  } finally { unlinkSync(lock); }
}
function discover() {
  const status = ts("status"), self = status.Self;
  const login = status.User[self.UserID]?.LoginName;
  if (!login || status.BackendState !== "Running" || !self.ID || !self.DNSName.endsWith(".ts.net."))
    fail("Sign in to Tailscale on the host first.");
  const owner = createHash("sha256").update(login).digest("hex");
  const domain = self.DNSName.slice(0,-1);
  if (config && (config.owner !== owner || config.devices[0].id !== self.ID || config.address.split(":")[0] !== domain))
    fail("Host or Tailscale owner changed. Check the original host first.");
  const peers = Object.values(status.Peer || {}).filter(p => p.UserID === self.UserID && p.ID);
  const device = p => ({id: p.ID, name: p.HostName});
  return { owner, domain, self: device(self), select(name) {
    const matches = peers.filter(p => p.HostName.toLowerCase() === name?.toLowerCase());
    if (matches.length !== 1) fail("Select one unambiguous device owned by the host account.");
    return device(matches[0]);
  }};
}
function status(c) {
  console.log("https://" + c.address + "/");
  for (const [i, d] of c.devices.entries()) console.log(i === 0 ? "Host" : "Approved", d.name);
}
if (cmd === "init") {
  if (config) fail("This host has already been initialized.");
  const { owner, domain, self, select } = discover();
  const port = Number(portArg || 8461);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) fail("Invalid port.");
  const c = {owner, address: domain + ":" + port, devices: [self, ...(value ? [select(value)] : [])]};
  save(c);
  status(c);
} else if (!config) fail("Run init first.");
else if (cmd === "status") status(config);
else if (cmd === "allow" || cmd === "revoke") {
  if (!value) fail("Specify a computer name.");
  if (cmd === "allow") {
    const peer = discover().select(value);
    if (config.devices.some(d => d.id === peer.id || d.name.toLowerCase() === value.toLowerCase()))
      fail("Device already approved. Revoke the old entry first if the device has changed.");
    config.devices.push(peer);
  } else {
    const index = config.devices.findIndex(d => d.name.toLowerCase() === value.toLowerCase());
    if (index < 1) fail("Only approved client devices can be revoked.");
    config.devices.splice(index, 1);
  }
  save(config);
  status(config);
} else if (cmd === "run") {
  discover();
  const port = config.address.split(":")[1];
  const routes = ts("serve", "status");
  for (const rule of [routes, ...Object.values(routes.Foreground ?? {})]) {
    if (rule.TCP?.[port] || rule.Web?.[config.address] || rule.AllowFunnel?.[config.address])
      fail("Port already reserved. Existing routes have been left untouched.");
  }
  // The kernel assigns a free, loopback-only port. The service supervisor
  // holds a workspace lock. The Serve route lives only as long as this process.
  const worker = spawn("flock", ["-n", "-F", join(root, "host.lock"), process.execPath, server], {
    cwd: root, env: { PATH: process.env.PATH, HOME: root, ATLAS_HOST: "1", ATLAS_PORT: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  let proxy, stopping = false;
  function stop(code) {
    if (stopping) return;
    stopping = true;
    process.exitCode = code;
    proxy?.kill("SIGINT");
    worker.kill("SIGTERM");
  }
  worker.once("exit", () => stop(1));
  process.once("SIGTERM", () => stop(0));
  process.once("SIGINT", () => stop(0));
  const msg = await Promise.race([once(worker.stdout,"data").then(([s]) => String(s)), once(worker,"exit").then(()=>"")]);
  const local = /^Atlas Host ready on (\d+)$/.exec(msg.trim())?.[1];
  if (!local || stopping) stop(1);
  else {
    proxy = spawn("tailscale", ["serve", "--https=" + port, "http://127.0.0.1:" + local], {stdio:"inherit"});
    proxy.once("exit", () => stop(1));
    await delay(500);
    if (!stopping) console.log("Atlas Host listening at https://" + config.address + "/");
  }
} else fail("Use init [desktop] [port], status, allow <device>, revoke <device> or run.");
