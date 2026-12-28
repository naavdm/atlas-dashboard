import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, copyFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { finishBuild, sources, verifyBuild } from "../build-state.mjs";
test("never run tests or packaging against stale source, guides, or generated files", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-build-")),
    base = process.cwd();
  t.after(async () => {
    process.chdir(base);
    await rm(dir, { recursive: true, force: true });
  });
  for (const name of ["docs", "src", "public", "dist", "host", "desktop"]) await mkdir(join(dir, name));
  for (const name of [
    "build-state.mjs",
    "build.mjs",
    "guides.mjs",
    "host/README.md",
    "desktop/CONNECTED.md",
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "README.md",
    "RELEASE_NOTES.md",
    "THIRD_PARTY.md",
    "BRANDING.md",
    "LICENSE",
  ])
    await copyFile(name, join(dir, name));
  process.chdir(dir);
  await writeFile("docs/guide.md", "Guide");
  await writeFile("src/app.tsx", "A");
  await writeFile("dist/render.js", "A");
  assert.throws(verifyBuild, /Missing build receipt/);
  const known = sources();
  finishBuild(known);
  verifyBuild();
  await writeFile("src/app.tsx", "B");
  assert.throws(verifyBuild, /src\/app.tsx/);
  assert.throws(() => finishBuild(known), /src\/app.tsx/);
  await writeFile("src/app.tsx", "A");
  await writeFile("docs/guide.md", "New guide");
  assert.throws(verifyBuild, /docs\/guide.md/);
  await writeFile("docs/guide.md", "Guide");
  await writeFile("dist/render.js", "Partial");
  assert.throws(verifyBuild, /dist\/render.js/);
  await writeFile("dist/render.js", "A");
  await writeFile("src/extra.ts", "B");
  assert.throws(verifyBuild, /src\/extra.ts/);
});
