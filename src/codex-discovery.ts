import { access, constants, realpath, stat } from "node:fs/promises";
import { basename, posix, win32 } from "node:path";
import { clearTimeout, setTimeout } from "node:timers";

function local(file: string, windows: boolean) {
  if (!file || file.length > 4096 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(file)) return false;
  return windows ? /^[a-zA-Z]:[\\/][^:*?"<>|]*$/.test(file) : /^\/(?!\/)/.test(file);
}

// Build a short list of exact names. Never invoke a shell or enumerate folders.
export function codexLocations(
  env: NodeJS.ProcessEnv = process.env,
  windows = process.platform === "win32",
  arch: string = process.arch,
) {
  const path = windows ? win32 : posix;
  const name = windows ? "codex.exe" : "codex";
  const home = env.ATLAS_USER_HOME;
  const candidates = new Map<string, string>();
  function add(root: string | undefined, ...parts: string[]) {
    if (!root || !local(root, windows)) return;
    const file = path.join(root, ...parts, name);
    const key = windows ? file.toLowerCase() : file;
    if (!candidates.has(key)) candidates.set(key, file);
  }
  for (const dir of (env.PATH || "").split(path.delimiter, 64)) add(dir);
  add(home, ".local", "bin");
  add(home, ".codex", "bin");
  add(home, ".cargo", "bin");
  add(home, ".volta", "bin");
  if (windows) {
    add(home, "scoop", "shims");
    add(env.LOCALAPPDATA, "Programs", "Codex");
    // npm's .cmd shim cannot be launched as an executable. Offer the
    // platform package's native binary when present.
    if (arch === "x64" || arch === "arm64") {
      const target = (arch === "arm64" ? "aarch64" : "x86_64") + "-pc-windows-msvc";
      const roaming = env.APPDATA && path.join(env.APPDATA, "npm");
      const base = ["node_modules", "@openai", "codex"];
      for (const root of [roaming, env.npm_config_prefix]) {
        add(root, ...base, "vendor", target, "codex");
        add(root, ...base, "node_modules", "@openai", "codex-win32-" + arch, "vendor", target, "codex");
      }
    }
  } else {
    add(home, ".npm-global", "bin");
    add(env.npm_config_prefix, "bin");
    add("/usr/local/bin");
    add("/usr/bin");
  }
  return [...candidates.values()];
}

// Even an absolute PATH entry can be an offline mount. Stop waiting for
// metadata and offer manual selection without blocking the native dialog.
export async function inspectCodex(file: unknown, timeout = 2500) {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      metadata(file),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), timeout);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function metadata(file: unknown) {
  const windows = process.platform === "win32";
  if (typeof file !== "string" || !local(file, windows) ||
      basename(file).toLowerCase() !== (windows ? "codex.exe" : "codex")) return;
  try {
    const target = await realpath(file);
    if (!local(target, windows) || (windows && !target.toLowerCase().endsWith(".exe"))) return;
    const info = await stat(target, { bigint: true });
    if (!info.isFile()) return;
    await access(target, constants.X_OK);
    return { file, target, identity: [info.dev, info.ino, info.size, info.ctimeNs].join(":") };
  } catch {
    return;
  }
}

export async function findCodex(locations = codexLocations()) {
  const found = new Map<string, NonNullable<Awaited<ReturnType<typeof inspectCodex>>>>();
  const until = performance.now() + 2500;
  for (let i = 0; i < locations.length && found.size < 4; i += 8) {
    const remaining = until - performance.now();
    if (remaining <= 0) break;
    const batch = await Promise.all(locations.slice(i, i + 8).map((file) => inspectCodex(file, remaining)));
    for (const item of batch) {
      if (item && !found.has(item.identity)) found.set(item.identity, item);
      if (found.size === 4) break;
    }
  }
  return [...found.values()];
}
