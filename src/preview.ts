import { createHash } from "node:crypto";
import { stat, lstat, mkdir } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";

// A private QA preview is opt-in. The normal launcher stays on loopback.
// The socket sits inside a directory accessible only to its owner. Only a
// trusted Tailscale Serve process may supply the identity header. No TCP
// transport can opt into this authentication check by sending a header.
export async function previewSocket() {
  const address = process.env.ATLAS_PREVIEW_HOST;
  const identity = process.env.ATLAS_PREVIEW_OWNER_HASH;
  if (!address && !identity) return;
  const info = await stat(process.cwd());
  const socket = join(process.cwd(), "atlas-preview.sock");
  if (
    process.env.ATLAS_PREVIEW !== "1" ||
    process.versions.electron ||
    process.platform !== "linux" ||
    !address ||
    !/^[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9-]{0,62}\.ts\.net:[1-9]\d{3,4}$/.test(address) ||
    Number(address.split(":")[1]) > 65535 ||
    !identity ||
    !/^[a-f0-9]{64}$/.test(identity) ||
    socket.length > 100 ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o077) !== 0
  )
    throw Error(
      "Preview requires a private Linux working directory, a valid owner and a private Tailscale address.",
    );
  const folder = join(process.cwd(), "preview-data");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const data = await lstat(folder);
  if (!data.isDirectory() || data.uid !== info.uid || (data.mode & 0o077) !== 0)
    throw Error("Preview workspace must be an owner-only directory.");
  return {
    address,
    socket,
    folder,
    accepts(req: IncomingMessage) {
      const login = req.headers["tailscale-user-login"];
      return (
        !req.socket.remoteAddress &&
        typeof login === "string" &&
        login.length > 0 &&
        login.length <= 512 &&
        createHash("sha256").update(login).digest("hex") === identity
      );
    },
  };
}
