// Check the small first-run entry, deferred tools, and interrupted upgrades.
// Only isolated local data, no network external to the test server.
const { run, assert, expect } = require("./harness.cjs");
const moduleName = /\/part-[A-Z0-9]{8}\.js$/;
const companyPath = "/api/companies";

async function firstRun() {
  await run(
    async ({ p, url, visit, ready, button }) => {
      const loaded = new Set();
      let reads = 0;
      p.on("request", (r) => {
        if (moduleName.test(r.url())) loaded.add(r.url());
        if (r.url() === url + companyPath) reads++;
      });
      await visit();
      await expect(button("Restore backup")).toBeVisible();
      assert.equal(reads, 1);
      assert.equal(loaded.size, 1);
      let cancel;
      const pending = new Promise((done) => {
        cancel = done;
      });
      await p.route(moduleName, async (route) => {
        await pending;
        await route.continue();
      });
      await button("Restore backup").click();
      try {
        await expect(p.getByRole("dialog", { name: "Opening Atlas" })).toBeVisible();
        await button("Cancel").click();
        await expect(button("Restore backup")).toBeVisible();
      } finally {
        cancel();
      }
      await p.keyboard.press("F1");
      await expect(p.getByRole("dialog", { name: "Atlas guide" })).toBeVisible();
      await p.keyboard.press("Escape");
      await button("Restore backup").click();
      const modal = p.getByRole("dialog", { name: "Restore from backup" });
      await expect(modal).toBeVisible();
      await p.keyboard.press("Escape");
      await expect(modal).toBeHidden();
      assert.equal(loaded.size, 2);
      assert.equal(reads, 1);
      await ready();
    },
    { empty: true },
  );
}

async function brokenPart() {
  await run(async ({ p, url, ready, button }) => {
    // A cached page may request a retired workspace module during a local upgrade.
    const html = await (await fetch(url)).text();
    const modules = Array.from(
      html.matchAll(/rel="modulepreload" href="(\/part-[A-Z0-9]{8}\.js)"/g),
      (m) => m[1],
    );
    assert.equal(modules.length, 2);
    await p.route(url + modules[1], (r) => r.abort());
    await p.goto(url);
    await expect(button("Try again")).toBeVisible({ timeout: 5000 });
    await expect(p.locator("#root")).toHaveAttribute("inert", "");
    await p.unroute(url + modules[1]);
    await button("Try again").click();
    await p.waitForLoadState("domcontentloaded");
    await ready();
    await expect(p.locator(".atlas-home").first()).toBeVisible();
  });
}

async function damagedEntry(entry) {
  await run(
    async ({ p, url, ready, button }) => {
      await p.route(entry, (r) => r.abort());
      await p.goto(url);
      await expect(button("Try again")).toBeVisible({ timeout: 5000 });
      await p.unroute(entry);
      await button("Try again").click();
      await ready();
      await expect(button("Restore backup")).toBeVisible();
    },
    { empty: true },
  );
}

async function brokenRead() {
  await run(
    async ({ p, url, visit, ready, button, shot }) => {
      const route = url + companyPath;
      let attempts = 0,
        documents = 0;
      p.on("request", (r) => {
        if (r.resourceType() === "document") documents++;
      });
      await p.route(route, (r) => (++attempts === 1 ? r.abort() : r.fulfill({ json: [{ id: "bad-data" }] })));
      await visit();
      await expect(p.getByRole("heading", { name: "Can’t reach your workspace" })).toBeVisible();
      await expect(button("Restore backup")).toHaveCount(0);
      await button("Try again").click();
      await expect(button("Try again")).toBeEnabled();
      await expect(p.getByRole("heading", { name: "Can’t reach your workspace" })).toBeVisible();
      await shot("offline");
      await p.unroute(route);
      await button("Try again").click();
      await expect(p.locator(".atlas-home").first()).toBeVisible();
      await ready();
      assert.equal(documents, 1);
      assert.equal(attempts, 2);
    },
    { viewport: { width: 390, height: 844 } },
  );

  await run(
    async ({ p, url, visit, ready, button, post, get }) => {
      await visit();
      await post("/api/workspace/setup", { name: "Created elsewhere", starter: "overview" }, 201);
      await button("Skip setup").click();
      await expect(p.getByRole("heading", { name: "A workspace already exists" })).toBeVisible();
      await button("Open Home").click();
      await expect(p.locator(".atlas-home").first()).toBeVisible();
      await ready();
      assert.equal((await get(companyPath))[0].name, "Created elsewhere");
    },
    { empty: true },
  );
}

async function unavailableTool() {
  await run(
    async ({ p, url, visit, button }) => {
      await visit();
      await p.route(moduleName, (r) => r.abort(), { times: 1 });
      await button("Restore backup").click();
      await expect(button("Reload Atlas")).toBeVisible();
      await button("Close").click();
      await expect(button("Restore backup")).toBeVisible();
      assert.deepEqual(await (await fetch(url + companyPath)).json(), []);
    },
    { empty: true },
  );
}

(async () => {
  await firstRun();
  await brokenPart();
  await damagedEntry(/\/app\.js\?v=/);
  await damagedEntry(/\/app\.css\?v=/);
  await unavailableTool();
  await brokenRead();
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
