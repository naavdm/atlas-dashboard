// The receipt stays in the source checkout. Neither the local server nor the
// installers consume it. Inspect files directly so copying a tree or restoring
// older timestamps cannot make stale assets look current.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const receipt = "dist/build.json";
const inputs = [
  "build-state.mjs",
  "build.mjs",
  "guides.mjs",
  "desktop/CONNECTED.md",
  "host/README.md",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "README.md",
  "RELEASE_NOTES.md",
  "THIRD_PARTY.md",
  "BRANDING.md",
  "LICENSE",
];
function files(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((item) => {
    const file = folder + "/" + item.name;
    if (item.isDirectory()) return files(file);
    if (!item.isFile()) throw Error("Check unexpected link or special file in " + folder);
    return file === receipt ? [] : [file];
  });
}
function hashes(paths) {
  return Object.fromEntries(
    paths.sort().map((file) => [file, createHash("sha256").update(readFileSync(file)).digest("hex")]),
  );
}
export function sources() {
  return hashes([
    ...inputs,
    ...files("src"),
    ...files("public"),
    ...files("docs").filter((file) => file.endsWith(".md")),
  ]);
}
function compare(before, current) {
  const paths = new Set([...Object.keys(before ?? {}), ...Object.keys(current)]);
  for (const path of paths) {
    if (before?.[path] !== current[path])
      throw Error("Build changed at " + path + ". Run npm run build and try again.");
  }
}
export function finishBuild(before) {
  compare(before, sources());
  writeFileSync(receipt, JSON.stringify({ sources: before, outputs: hashes(files("dist")) }) + "\n");
}
export function verifyBuild() {
  let state;
  try {
    state = JSON.parse(readFileSync(receipt, "utf8"));
  } catch {
    throw Error("Missing build receipt. Run npm run build first.");
  }
  compare(state.sources, sources());
  compare(state.outputs, hashes(files("dist")));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) verifyBuild();
