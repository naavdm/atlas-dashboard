// Inject two one-time disk failures in the disposable browser server.
// Do not alter unrelated modules, files, recovery points or credentials.
import { syncBuiltinESMExports } from "node:module";
import fs from "node:fs/promises";
import { basename } from "node:path";

const rename = fs.rename;
let stage = "layout";
fs.rename = async function (from, to) {
  if (
    (stage === "layout" && basename(to) === "layouts.json") ||
    (stage === "activation" && basename(from) === ".first-home-" + basename(to))
  ) {
    stage = stage === "layout" ? "activation" : "ready";
    throw Object.assign(new Error("synthetic filesystem diagnostics"), { code: "ENOSPC" });
  }
  return rename.call(this, from, to);
};
syncBuiltinESMExports();
