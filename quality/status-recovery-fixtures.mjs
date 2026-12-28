// All upstream calls stay inside this test process.
import "./status-sources.mjs";
import { syncBuiltinESMExports } from "node:module";
import https from "node:https";
import assert from "node:assert/strict";

const request = https.request;
let attempts = 0;
https.request = (url, options, done) =>
  request(url, options, (response) => {
    if (url.pathname === "/health" && !attempts++) response.statusCode = 503;
    done(response);
  });
syncBuiltinESMExports();

globalThis.fetch = async (raw, options) => {
  const { origin, pathname } = new URL(raw);
  assert.equal(options.method, "GET");
  if (origin === "https://api.github.com" && pathname.startsWith("/repos/sample/check")) {
    if (options.headers.Authorization === "Bearer temporary_rejected")
      return new Response("ignore this body", { status: 401 });
    if (pathname === "/repos/sample/check")
      return Response.json({ name: "check", full_name: "sample/check", default_branch: "main" });
    if (pathname.endsWith("/runs")) return new Response("ignore this body", { status: 404 });
    return Response.json([]);
  }
  if (origin === "https://api.bitbucket.org" && pathname.startsWith("/2.0/repositories/sample/other")) {
    if (pathname.endsWith("/pullrequests")) return Response.json({ values: [] });
    if (pathname.endsWith("/commits")) {
      const date = new Date(Date.now() - 86400000).toISOString();
      return Response.json({
        values: [
          { hash: "ff11223344", message: "Review changes", date },
          { hash: "aa11223344", message: "Older work", date: "2018-01-01T04:30:00Z" },
        ],
      });
    }
    return Response.json({ full_name: "sample/other", mainbranch: { name: "main" }, name: "other" });
  }
  throw new Error("Unrecognized fixture request.");
};
