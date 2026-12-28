// Synthetic calendar origin. No DNS, HTTPS or provider traffic leaves this test.
import { syncBuiltinESMExports } from "node:module";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
import https from "node:https";
import dns from "node:dns/promises";
import assert from "node:assert/strict";

const day = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" }).replaceAll("-", "");
const feed = (title) => [
  "BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:mock-entry", "SUMMARY:" + title,
  "DTSTART;VALUE=DATE:" + day, "END:VEVENT", "END:VCALENDAR",
].join("\r\n");
const calls = new Map();
dns.lookup = async (host) => {
  assert.equal(host, "calendar.example.org");
  return [{ address: "93.184.216.34", family: 4 }];
};
https.get = (url, options, reply) => {
  const request = new EventEmitter();
  queueMicrotask(() => {
    assert.equal(url.origin, "https://calendar.example.org");
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.headers.Cookie, undefined);
    assert.equal(options.agent, false);
    const count = (calls.get(url.pathname) ?? 0) + 1;
    calls.set(url.pathname, count);
    const [statusCode, title] = {
      "/original": count === 1 ? [200, "First agenda"] : [403],
      "/expired": [410],
      "/slow": count === 1 ? [200, "Second agenda"] : [429],
      "/renewed": count === 2 ? [503] : [200, "Restored agenda"],
    }[url.pathname];
    const res = Readable.from([Buffer.from(title ? feed(title) : "Provider details stay private")]);
    res.statusCode = statusCode;
    res.headers = statusCode === 429 ? { "retry-after": "1200" }
      : statusCode === 503 ? { "retry-after": "3" } : {};
    reply(res);
  });
  return request;
};
syncBuiltinESMExports();
globalThis.fetch = async () => { throw Error("Network disabled for this test"); };
