import { lookup } from "node:dns/promises";
import { get } from "node:https";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { dayMs, maxCalendarBytes, type CalendarFailure } from "./shared/calendar";

export class FeedFailure extends Error {
  constructor(readonly reason: CalendarFailure, readonly retryAt?: number) {
    super(reason);
  }
}

export function feedUrl(source: string) {
  const value = source.replace(/^webcal:\/\//i, "https://");
  if (value.length > 4096 || !URL.canParse(value)) throw new FeedFailure("blocked");
  const url = new URL(value);
  if (
    url.protocol !== "https:" || url.port || url.username || url.password || url.hash ||
    !url.hostname.includes(".") || isIP(url.hostname.replace(/^\[|\]$/g, "")) ||
    /\.(?:local|localhost|internal|home|lan)\.?$/i.test(url.hostname)
  ) throw new FeedFailure("blocked");
  return url;
}

export function publicAddress(address: string) {
  const ip = ipaddr.parse(address);
  return ip.range() === "unicast" && (ip.kind() === "ipv4" || (ip.toByteArray()[0] & 0xe0) === 0x20);
}

// RFC 9110 §10.2.3. Never persist free-form headers. Bound absurd dates,
// and back off briefly on 429 even if no usable delay was supplied.
function retryAfter(status: number, header = "", now = Date.now()) {
  const hint = header.trim();
  const until = /^\d+$/.test(hint)
    ? now + Number(hint) * 1000
    : / GMT$/i.test(hint) ? Date.parse(hint) : NaN;
  if (until > now) return Math.min(until, now + 30 * dayMs);
  if (status === 429) return now + 60_000;
}

function classify(status: number, retryAt?: number): CalendarFailure {
  if (status === 429 || (status === 403 && retryAt)) return "limited";
  if (status === 401 || status === 403) return "access";
  if (status === 404 || status === 410) return "missing";
  if (status >= 300 && status < 400 && !retryAt) return "blocked";
  return "temporary";
}

// Pin each connection to a checked DNS answer and keep TLS verification against the original host.
async function requestFeed(source: string): Promise<string> {
  const signal = AbortSignal.timeout(8000);
  let url = feedUrl(source);
  for (let hop = 0; hop < 4; hop++) {
    signal.throwIfAborted();
    const addresses = await Promise.race([
      lookup(url.hostname, { all: true, order: "ipv4first" }),
      new Promise<never>((_, reject) =>
        signal.addEventListener("abort", () => reject(new FeedFailure("offline")), { once: true }),
      ),
    ]);
    if (!addresses.length) throw new FeedFailure("offline");
    if (!addresses.every((a) => publicAddress(a.address))) throw new FeedFailure("blocked");
    const { address, family } = addresses[0];
    const result = await new Promise<string | URL>((resolve, reject) => {
      const req = get(
        url,
        {
          agent: false, signal, family,
          lookup: (_host, _options, done) => done(null, address, family),
          headers: { Accept: "text/calendar, application/octet-stream", "Accept-Encoding": "identity" },
        },
        (res) => {
          const status = res.statusCode ?? 0;
          if (status !== 200) {
            const retryAt = retryAfter(status, res.headers["retry-after"]);
            res.destroy();
            if (!retryAt && [301, 302, 303, 307, 308].includes(status) && res.headers.location) {
              try {
                resolve(feedUrl(new URL(res.headers.location, url).href));
              } catch {
                reject(new FeedFailure("blocked"));
              }
            } else reject(new FeedFailure(classify(status, retryAt), retryAt));
            return;
          }
          if (Number(res.headers["content-length"]) > maxCalendarBytes) {
            res.destroy();
            reject(new FeedFailure("large"));
            return;
          }
          let length = 0;
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => {
            if ((length += chunk.length) > maxCalendarBytes) {
              reject(new FeedFailure("large"));
              res.destroy();
            } else chunks.push(chunk);
          });
          res.on("error", reject);
          res.on("end", () => {
            if (res.complete === false) return reject(new FeedFailure("offline"));
            const text = Buffer.concat(chunks).toString("utf8");
            if (/^\s*<(?:!doctype\s+html|html\b)/i.test(text)) return reject(new FeedFailure("page"));
            resolve(text);
          });
        },
      );
      req.on("error", reject);
    });
    if (typeof result === "string") return result;
    url = result;
  }
  throw new FeedFailure("blocked");
}

export async function downloadFeed(source: string) {
  try {
    return await requestFeed(source);
  } catch (error) {
    // Network exceptions can contain the hostname or the full subscription.
    throw error instanceof FeedFailure ? error : new FeedFailure("offline");
  }
}
