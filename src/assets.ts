import type { IncomingMessage, ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

export type Asset = { bytes: Buffer; type: string; version: string; br?: Buffer; gzip?: Buffer };
export async function assetFor(file: string, type: string, compress: boolean): Promise<Asset> {
  const bytes = await readFile(new URL("./web/" + file, import.meta.url));
  const version = createHash("sha256").update(bytes).digest("hex").slice(0, 24);
  if (
    !compress ||
    ![
      "app.js",
      "shared.js",
      "workspace.js",
      "app.css",
      "atlas/horizon.svg",
      "guides.json",
      "fonts/rajdhani/Rajdhani-SemiBold.ttf",
    ].includes(file)
  )
    return { bytes, type, version };
  const br = await readFile(new URL("./web/" + file + ".br", import.meta.url));
  const gzip = await readFile(new URL("./web/" + file + ".gz", import.meta.url));
  return { bytes, type, version, br, gzip };
}

function coding(accept: string) {
  const values = new Map<string, number>();
  for (const entry of accept.toLowerCase().split(",")) {
    const [name, quality] = entry.trim().split(/\s*;\s*q\s*=\s*/);
    const q = quality === undefined ? 1 : Number(quality);
    values.set(name, Number.isFinite(q) && q >= 0 && q <= 1 ? q : 0);
  }
  const br = values.get("br") ?? 0,
    gzip = values.get("gzip") ?? 0;
  const preferred = values.get("identity") ?? 0;
  return br > 0 && br >= gzip && br >= preferred ? "br" : gzip > 0 && gzip >= preferred ? "gzip" : undefined;
}

// This function is called only for a successful, authorized static asset GET.
// HTML, workspace API responses, errors and redirects always stay no-store.
export function sendAsset(
  req: IncomingMessage,
  res: ServerResponse,
  file: Asset,
  policy: Record<string, string>,
) {
  const url = req.url ?? "";
  const path = url.split("?")[0];
  const versioned = url === path + "?v=" + file.version;
  const immutable =
    versioned ||
    path.endsWith("-latin-v1.woff2") ||
    /^\/part-[A-Z0-9]{8}\.js$/.test(path) ||
    /^\/atlas\/home-twin-(?:confident|casual|arms-crossed)-breath-v1\.(?:webm|png)$/.test(path);
  // Only video is served in ranges. Its bytes never vary by content encoding,
  // so a browser can use a strong validator to reuse previously fetched ranges.
  const video = file.type === "video/webm";
  const entity = '"' + file.version + '"';
  const tag = video ? entity : "W/" + entity;
  const base = {
    ...policy,
    "Cache-Control": immutable ? "private, max-age=31536000, immutable" : "private, no-cache",
    "Content-Type": file.type,
    ETag: tag,
    Vary: "Accept-Encoding",
  };
  const match = req.headers["if-none-match"]?.split(",").some((s) => {
    const candidate = s.trim();
    return candidate === "*" || candidate === entity || candidate === "W/" + entity;
  });
  if (match) {
    res.writeHead(304, base);
    res.end();
    return;
  }
  if (video) {
    res.setHeader("Accept-Ranges", "bytes");
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    const size = file.bytes.length;
    const ifRange = req.headers["if-range"];
    if (range && (range[1] || range[2]) && (ifRange === undefined || ifRange === tag)) {
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
      if (start > end || start >= size || !Number.isSafeInteger(start)) {
        res.writeHead(416, { ...policy, "Content-Range": "bytes */" + size });
        res.end();
        return;
      }
      res.writeHead(206, {
        ...base,
        "Content-Range": "bytes " + start + "-" + end + "/" + size,
        "Content-Length": end - start + 1,
      });
      res.end(file.bytes.subarray(start, end + 1));
      return;
    }
  }
  const encoding = coding(req.headers["accept-encoding"] ?? "");
  const encoded = encoding && file[encoding];
  const bytes = encoded ?? file.bytes;
  if (encoded && encoding) res.setHeader("Content-Encoding", encoding);
  res.writeHead(200, { ...base, "Content-Length": bytes.length });
  res.end(bytes);
}
