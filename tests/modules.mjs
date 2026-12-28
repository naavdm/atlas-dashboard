import { build } from "esbuild";

// Execute the same shared TypeScript code as the browser without a separate build artifact.
export async function moduleAt(entry) {
  const out = await build({
    entryPoints: [entry],
    write: false,
    bundle: true,
    platform: "node",
    target: "node22",
    format: "esm",
  });
  return import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].contents).toString("base64"));
}
