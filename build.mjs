import { build } from "esbuild";
import { cp, mkdir, writeFile, readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";

const root = process.cwd() + sep;
const web = "dist/web";
await mkdir(web, {recursive:true});
const options = {
  bundle:true, metafile:true, legalComments:"inline", minify:true, charset:"utf8",
  define:{"process.env.NODE_ENV":'"production"'},
};
const client = await build({...options, entryPoints:["src/app.tsx"], outfile:web+"/app.js",
  external:["/fonts/*", "/atlas/*"], platform:"browser", format:"esm", target:"es2022"});
const server = await build({...options, entryPoints:["src/server.ts"], outfile:"dist/server.mjs",
  platform:"node", format:"esm", target:"node22"});
const packages = new Set();
for (const input of [...Object.keys(client.metafile.inputs), ...Object.keys(server.metafile.inputs)]) {
  if (!resolve(input).startsWith(root)) throw Error("Unexpected input outside project");
  const parts = input.split("/");
  if (parts[0] === "node_modules") packages.add(parts[1].startsWith("@") ? parts.slice(1,3).join("/") : parts[1]);
}
const notices = ["Atlas Dashboard — bundled dependencies", "See LICENSE for the Atlas Dashboard and Paperclip MIT notices and BRANDING.md for the Atlas artwork terms. The Rajdhani font license is included in web/fonts/rajdhani/OFL.txt."];
for (const pkg of [...packages].sort()) {
  const path = "node_modules/" + pkg;
  const info = JSON.parse(await readFile(path + "/package.json", "utf8"));
  notices.push(pkg + " " + info.version + "\n" + await readFile(path + "/LICENSE", "utf8"));
}
await writeFile("dist/NOTICES.txt", notices.join("\n\n"));
await cp("public",web,{recursive:true});
console.log("Bundled", [...packages].sort().join(", "));
