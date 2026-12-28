// Several suites intentionally swap the desktop environment, worker sockets
// and provider transports. Isolate each module in its own Node process.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { verifyBuild } from "../build-state.mjs";
import { join } from "node:path";

verifyBuild();
const files = readdirSync("tests")
  .filter((name) => name.endsWith(".test.mjs"))
  .sort();
if (!files.length) throw Error("No tests discovered.");
let pass = 0,
  skip = 0;
const failed = [];
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ATLAS_")));
for (const file of files) {
  const result = spawnSync(process.execPath, ["--test-reporter=tap", join("tests", file)], {
    timeout: 180000,
    env,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  const count = Number(result.stdout?.match(/^# pass (\d+)$/m)?.[1]);
  const skipped = Number(result.stdout?.match(/^# skipped (\d+)$/m)?.[1]);
  if (result.status !== 0 || !Number.isFinite(count + skipped) || count + skipped === 0) {
    failed.push(file);
    console.error(
      "FAIL",
      file,
      result.error?.message || result.signal || "",
      result.stderr || "",
      result.stdout || "",
    );
    continue;
  }
  console.log("PASS", file, count, skipped ? "(" + skipped + " skipped)" : "");
  pass += count;
  skip += skipped;
}
console.log(pass, "passed,", skip, "skipped across", files.length, "files.");
if (failed.length) {
  console.error("Failed suites:", failed.join(", "));
  process.exitCode = 1;
}
