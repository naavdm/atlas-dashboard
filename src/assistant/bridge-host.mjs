// Optional Chrome native messaging relay. Only the local socket handles browser data.
// This process does not load a Dashboard provider file, tokens or history.
import { createConnection } from "node:net";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { lstat, realpath, mkdir, readFile, writeFile } from "node:fs/promises";
import { endianness } from "node:os";
const root = join(homedir(), ".atlas-local"),
  path = join(root, "atlas-chatgpt.sock");
const targets = {
  testing: "google-chrome-for-testing",
  chromium: "chromium",
  chrome: "google-chrome",
  brave: "BraveSoftware/Brave-Browser",
};
const name = "local.atlas.chatgpt";
const quote = (v) => "'" + v.replaceAll("'", "'\\''") + "'";
async function safeDir(p) {
  const s = await lstat(p);
  if (!s.isDirectory() || s.uid !== process.getuid() || (s.mode & 0o022) !== 0 || (await realpath(p)) !== p)
    throw Error();
}
async function unique(p, contents, mode) {
  try {
    await writeFile(p, contents, { mode, flag: "wx" });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
    const s = await lstat(p);
    if (
      !s.isFile() ||
      s.nlink !== 1 ||
      s.uid !== process.getuid() ||
      (s.mode & 0o777) !== mode ||
      (await readFile(p, "utf8")) !== contents
    )
      throw Error();
  }
}
async function start() {
  if (process.platform !== "linux" || process.getuid() === 0 || endianness() !== "LE") throw Error();
  await safeDir(root);
  if (((await lstat(root)).mode & 0o077) !== 0) throw Error();
  const [arg, browser, id] = process.argv.slice(2);
  if (arg === "--install") {
    if (!Object.hasOwn(targets, browser) || !/^[a-p]{32}$/.test(id)) throw Error();
    const hostFile = fileURLToPath(import.meta.url);
    await safeDir(dirname(hostFile));
    const folder = join(homedir(), ".config", targets[browser], "NativeMessagingHosts");
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await safeDir(folder);
    const bin = join(root, "chatgpt-host-" + id);
    await unique(
      bin,
      "#!/bin/sh\nexec " + quote(process.execPath) + " " + quote(hostFile) + ' "$@"\n',
      0o700,
    );
    await unique(
      join(folder, name + ".json"),
      JSON.stringify(
        {
          name,
          description: "Atlas private ChatGPT relay",
          path: bin,
          type: "stdio",
          allowed_origins: ["chrome-extension://" + id + "/"],
        },
        null,
        2,
      ) + "\n",
      0o600,
    );
    console.log("Registered the selected extension. Configure the matching browser ID in Atlas.");
    return;
  }
  const extension = /^chrome-extension:\/\/([a-p]{32})\/$/.exec(arg)?.[1];
  const stat = await lstat(path);
  if (!extension || !stat.isSocket() || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0)
    throw Error();
  const socket = createConnection(path);
  const done = () => process.exit(0);
  socket.on("error", done).on("close", done);
  process.stdin.on("error", done).on("end", done);
  process.stdout.on("error", done);
  socket.once("connect", () => {
    const header = Buffer.from(JSON.stringify({ type: "browser", extension })),
      len = Buffer.alloc(4);
    len.writeUInt32LE(header.length);
    socket.write(Buffer.concat([len, header]));
    socket.pipe(process.stdout);
    process.stdin.pipe(socket);
  });
}
start().catch(() => {
  console.error("Atlas browser connection unavailable. Check the launcher, registration and private folder.");
  process.exitCode = 1;
});
