import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { build } from "esbuild";
import { sources, finishBuild } from "./build-state.mjs";
import { makeGuide } from "./guides.mjs";
import { cp, mkdir, writeFile, readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";

const root = process.cwd() + sep;
const inputs = sources();
const web = "dist/web";
await mkdir(web, { recursive: true });
await writeFile(web + "/guides.json", JSON.stringify(await makeGuide()));
const options = {
  bundle: true,
  metafile: true,
  legalComments: "inline",
  minify: true,
  charset: "utf8",
  define: { "process.env.NODE_ENV": '"production"' },
};
const client = await build({
  ...options,
  entryPoints: ["src/app.tsx"],
  outdir: web,
  splitting: true,
  write: false,
  chunkNames: "part-[hash]",
  external: ["/fonts/*", "/atlas/*"],
  platform: "browser",
  format: "esm",
  target: "es2022",
});
// The public URLs are content-addressed. The runtime has two stable, audited
// filenames so an upgrade never serves an old module or scans an asset directory.
// app.css already includes every style, including the deferred workspace.
const parts = {};
for (const out of client.outputFiles) {
  const name = out.path.slice(root.length).split(sep).join("/");
  if (name === web + "/app.js" || name === web + "/app.css") {
    await writeFile(out.path, out.contents);
  } else if (name.endsWith(".js")) {
    const path = name.slice(web.length + 1);
    const category = client.metafile.outputs[name].entryPoint ? "workspace" : "shared";
    if (!/^part-[A-Z0-9]{8}\.js$/.test(path) || parts[category])
      throw Error("Unexpected browser part " + name);
    parts[category] = path;
    await writeFile(web + "/" + category + ".js", out.contents);
  }
}
if (!parts.shared || !parts.workspace) throw Error("Missing browser module");
// This page has its own entry point and no workspace boot path.
const mobile = await build({
  ...options,
  entryPoints: ["src/assistant/Mobile.tsx"],
  outfile: "dist/companion.mjs",
  platform: "browser",
  external: ["/fonts/*", "/atlas/*"],
  format: "esm",
  target: "es2022",
});
await mkdir("dist/chatgpt", { recursive: true });
for(const file of ["manifest.json","popup.html","popup.js","background.js","page.js"]){
  await cp("src/assistant/extension/"+file, "dist/chatgpt/"+file);
}
await cp("src/assistant/bridge-host.mjs","dist/bridge-host.mjs");
const server = await build({
  ...options,
  define: { ...options.define, __ATLAS_MODULES__: JSON.stringify(parts) },
  entryPoints: ["src/server.ts"],
  outfile: "dist/server.mjs",
  platform: "node",
  format: "esm",
  target: "node22",
});
const assistantSetup = await build({
  ...options,
  entryPoints: ["src/assistant/setup-cli.ts"],
  outfile: "dist/assistant-setup.mjs",
  platform: "node",
  format: "esm",
  target: "node22",
});
const readers = await build({
  ...options,
  entryPoints: ["src/integrations/local-worker.ts"],
  outfile: "dist/local-worker.mjs",
  platform: "node",
  format: "esm",
  target: "node22",
});
const calendar = await build({
  ...options,
  entryPoints: ["src/calendar-worker.ts"],
  outfile: "dist/calendar-worker.mjs",
  platform: "node",
  format: "esm",
  target: "node22",
});
const wearable = await build({
  ...options,
  entryPoints: ["src/wearable-sync.ts"],
  outfile: "dist/wearable-sync.mjs",
  platform: "node",
  format: "esm",
  target: "node22",
});
// Each downloaded helper travels independently of the desktop app.
async function helper(entry, output, label) {
  const packed = await build({
    ...options,
    entryPoints: [entry],
    outfile: web + "/" + output,
    platform: "node",
    format: "esm",
    target: "node22",
    banner: {
      js: "/*! Atlas Dashboard " + label + "\n" + (await readFile("LICENSE", "utf8")) +
        "\nZod\n" + (await readFile("node_modules/zod/LICENSE", "utf8")) + "\n*/",
    },
  });
  for (const input of Object.keys(packed.metafile.inputs)) {
    if (input.startsWith("node_modules/") && !input.startsWith("node_modules/zod/"))
      throw Error("Review helper license before distribution");
  }
  return Object.keys(packed.metafile.inputs);
}
const companion = await helper("src/mcp/main.ts", "atlas-mcp.mjs", "MCP helper");
const recorder = await helper("src/integrations/recorder.ts", "atlas-usage.mjs", "usage recorder");
const packages = new Set();
for (const input of [
  ...Object.keys(client.metafile.inputs),
  ...Object.keys(server.metafile.inputs),
  ...Object.keys(assistantSetup.metafile.inputs),
  ...Object.keys(mobile.metafile.inputs),
  ...Object.keys(calendar.metafile.inputs),
  ...Object.keys(readers.metafile.inputs),
  ...Object.keys(wearable.metafile.inputs),
  ...companion,
  ...recorder,
]) {
  if (!resolve(input).startsWith(root)) throw Error("Unexpected input outside project");
  const parts = input.split("/");
  if (parts[0] === "node_modules")
    packages.add(parts[1].startsWith("@") ? parts.slice(1, 3).join("/") : parts[1]);
}
const notices = [
  "Atlas Dashboard — bundled dependencies",
  "See LICENSE for the Atlas Dashboard and Paperclip MIT notices and BRANDING.md for the Atlas artwork terms. See web/fonts/inter/OFL.txt and web/fonts/rajdhani/OFL.txt for the bundled font licenses.",
];
for (const pkg of [...packages].sort()) {
  const path = "node_modules/" + pkg;
  const info = JSON.parse(await readFile(path + "/package.json", "utf8"));
  notices.push(pkg + " " + info.version + "\n" + (await readFile(path + "/LICENSE", "utf8")));
}
await writeFile("dist/NOTICES.txt", notices.join("\n\n"));
await cp("public", web, { recursive: true });
// Only static application files. The server never compresses private JSON.
for (const name of [
  "app.js",
  "shared.js",
  "workspace.js",
  "app.css",
  "atlas/horizon.svg",
  "guides.json",
  "fonts/rajdhani/Rajdhani-SemiBold.ttf",
]) {
  const file = web + "/" + name;
  const bytes = await readFile(file);
  await writeFile(
    file + ".br",
    brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 10 } }),
  );
  await writeFile(file + ".gz", gzipSync(bytes, { level: 9 }));
}
finishBuild(inputs);
console.log("Bundled", [...packages].sort().join(", "));
