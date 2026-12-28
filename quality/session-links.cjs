// A disposable agent file is replaced at the same path. No real account,
// raw source IDs, external services or original dashboard data are used.
const { run, expect, assert, scratch } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { randomUUID: id } = require("node:crypto");
const { join } = require("node:path");
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync } = require("node:fs");
const home = mkdtempSync(join(scratch, "session-link-"));
mkdirSync(join(home, ".atlas-agents"));
const file = join(home, ".atlas-agents", "daily.json");
run(
  async ({ p, visit, button, post, get, ep, shot, restart }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    async function connect(label) {
      const at = new Date(Date.now() - 1000).toISOString();
      writeFileSync(
        file,
        JSON.stringify({
          version: 1,
          agent: label,
          status: "Idle",
          at,
          usage: [
            {
              id: "day",
              session: "alpha",
              provider: "Test",
              model: "Studio",
              at,
              total: 95,
              input: 50,
              output: 45,
            },
          ],
        }),
      );
      const { sources } = await post(ep("connections"), {
        action: "connect",
        expectedRevision: null,
        config: { id: id(), label, source: "agentFeed", target: "daily", enabled: true, minutes: 0 },
      });
      assert.equal(sources[0].error, null);
      return sources[0];
    }
    const old = await connect("Earlier reader");
    const session = old.data.usage[0].session;
    const legacy = { id: id(), project: "Earlier project", source: "agentFeed", session };
    const link = {
      id: id(),
      source: "agentFeed",
      project: "Previous account",
      session: "other",
      origin: old.config.id,
    };
    const set = [legacy, link, { ...link, session: "test", id: id() }];
    for (const [rev, data] of set.entries())
      await post(ep("planner"), {
        requestId: id(),
        expectedRevision: rev,
        change: { action: "assignments", data },
      });
    await post(ep("connections"), {
      action: "remove",
      id: old.config.id,
      expectedRevision: old.configRevision,
    });
    await restart();
    const next = await connect("New reader");
    assert.equal(next.data.usage[0].session, session);
    await visit("/#usage");
    const csv = async () => {
      await p.locator(".usage-tools > summary").click();
      const [download] = await Promise.all([p.waitForEvent("download"), button("Export CSV").click()]);
      return readFileSync(await download.path(), "utf8");
    };
    await button("Review 3 inactive session links").waitFor();
    await expect(p.locator(".usage-tools").getByText("Export CSV")).toBeEnabled();
    const clean = await csv();
    assert(clean.includes("New reader"));
    assert(!clean.includes(legacy.project));
    assert(!clean.includes(link.project));
    await button("Review 3 inactive session links").click();
    const rules = p.getByRole("dialog", { name: "Saved session links" });
    const checkAt = async (width, height, name) => {
      await p.setViewportSize({ width, height });
      await p.waitForTimeout(180);
      const dialog = p.locator("dialog[open]").last();
      assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      assert.deepEqual(
        (await check(p)).filter((e) => ["critical", "serious"].includes(e.impact)),
        [],
      );
      if (name) await shot(name);
    };
    await checkAt(320, 680);
    await checkAt(390, 844, "review-links");
    const adopt = p.getByRole("button", { name: /^Use for New reader/ });
    await adopt.click();
    await checkAt(390, 844, "confirm-link");
    await button("Cancel").click();
    assert.equal((await get(ep("planner"))).revision, 3);
    await adopt.click();
    await button("Confirm assignment").click();
    await expect(rules).toContainText("Saved link assigned");
    assert.equal(
      (await get(ep("planner"))).assignments.find((a) => a.data.id === legacy.id).data.origin,
      next.config.id,
    );
    const wipe = p.getByRole("button", { name: "Remove 2 links for this source" }).first();
    await wipe.click();
    await button("Cancel").click();
    assert.equal((await get(ep("planner"))).assignments.length, 3);
    await wipe.click();
    await button("Remove these links").click();
    await expect(rules).toContainText("Removed from this workspace");
    await checkAt(1440, 940);
    await rules.getByRole("button", { name: "Close dialog" }).click();
    await expect(button("Review 3 inactive session links")).toHaveCount(0);
    assert((await csv()).includes(legacy.project));
    await restart();
    await post(ep("connections"), { action: "refresh", id: next.config.id, force: true });
    await visit("/#usage");
    await expect(p.locator(".usage-tools").getByText("Export CSV")).toBeEnabled();
    assert((await csv()).includes(legacy.project));
    const portable = await get(ep("portable"));
    assert.equal(portable.planner.assignments.length, 1);
    assert(!JSON.stringify(portable.planner.assignments).includes(link.project));
    console.log(
      "Inactive assignments require review. Same file and session stayed separate. Explicit reassignment, cancel, scoped removal, export and restart passed.",
    );
  },
  { env: { ATLAS_USER_HOME: home } },
);
