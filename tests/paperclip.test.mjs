import test from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";

const { paperclip } = await moduleAt("src/integrations/paperclip.ts");
const target = randomUUID(),
  config = { id: randomUUID(), source: "paperclip", target, minutes: 0, enabled: true, label: "QA company" };
const org = [
  {
    id: "sensitive-01",
    name: "Team lead",
    role: "cto",
    status: "running",
    adapterConfig: { SECRET: "omit" },
    reports: [{ id: "sensitive-02", name: "Release", role: "engineer", status: "idle", reports: [] }],
  },
];
const rows = [
  {
    agentId: "sensitive-02",
    provider: "local",
    model: "QA",
    biller: "internal",
    billingType: "api",
    costCents: 415,
    inputTokens: 561,
    cachedInputTokens: 124,
    outputTokens: 20,
  },
];
test("Paperclip selects a single organization, excludes configurations, separates optional costs and rejects cross-company records", async () => {
  const log = [];
  const get = async (url) => {
    const u = new URL(url);
    log.push(u);
    assert.equal(u.origin, "http://127.0.0.1:3101");
    assert(u.pathname.startsWith("/api/companies/" + target + "/"));
    if (u.pathname.endsWith("/org")) return org;
    assert(u.pathname.endsWith("/costs/by-agent-model"));
    assert.equal(Date.parse(u.searchParams.get("to")) - Date.parse(u.searchParams.get("from")), 2592000000);
    return rows;
  };
  const context = { config: { paperclipPort: 3101 }, target, get, warnings: [] };
  const basic = await paperclip(context);
  assert.equal(log.length, 1);
  assert.equal(basic.company.costs, undefined);
  const members = basic.company.members;
  assert.equal(members[1].parent, members[0].id);
  assert.equal(basic.summary, "2 agents · 1 running");
  const full = await paperclip({ ...context, config: { ...context.config, paperclipCost: true } });
  assert.equal(log.length, 3);
  assert.equal(full.company.costs.rows[0].name, "Release");
  assert.equal(full.company.costs.rows[0].cents, 415);
  assert.doesNotMatch(JSON.stringify(full), /sensitive|SECRET|omit/);
  await assert.rejects(
    paperclip({ ...context, get: async () => [{ ...org[0], companyId: randomUUID() }] }),
    /company/,
  );
  await assert.rejects(paperclip({ ...context, get: async () => [org[0], org[0]] }), /unique/);
  const warnings = [];
  const partial = await paperclip({
    ...context,
    warnings,
    config: { paperclipCost: true },
    get: async (u) => (u.endsWith("/org") ? org : [{ ...rows[0], companyId: randomUUID() }]),
  });
  assert.equal(partial.company.costs, undefined);
  assert.equal(warnings.length, 1);
});
test("Paperclip cannot target a custom host, collect secrets, or use the preview", async (t) => {
  const old = process.env.ATLAS_USER_HOME,
    prev = process.env.ATLAS_PREVIEW;
  const { send, root } = await isolated(t);
  t.after(() => {
    for (const [n, v] of [
      ["ATLAS_USER_HOME", old],
      ["ATLAS_PREVIEW", prev],
    ])
      if (v === undefined) delete process.env[n];
      else process.env[n] = v;
  });
  process.env.ATLAS_USER_HOME = root;
  const requests = [];
  t.mock.method(globalThis, "fetch", async (u, o) => {
    requests.push(u);
    assert.equal(o.method, "GET");
    assert.equal(o.redirect, "error");
    assert(!o.headers.Authorization);
    return u.endsWith("/org") ? Response.json(org) : new Response(null, { status: 403 });
  });
  process.env.ATLAS_PREVIEW = "1";
  await send("connections", { action: "connect", config }, 403);
  delete process.env.ATLAS_PREVIEW;
  await send("connections", { action: "connect", config, token: "invalid" }, 400);
  for (const bad of [
    { target: "https://test.example.org" },
    { target: target + "/../x" },
    { paperclipPort: 8000 },
    { source: "jira", paperclipCost: true },
  ])
    await send("connections", { action: "connect", config: { ...config, ...bad } }, 400);
  const saved = await send("connections", { action: "connect", config });
  assert.equal(saved.sources[0].error, null);
  assert.equal(requests.length, 1);
  await send("connections", { action: "edit", config: { ...config, paperclipPort: 3101 } }, 409);
  const more = await send("connections", { action: "edit", config: { ...config, paperclipCost: true } });
  assert.equal(requests.length, 3);
  assert.equal(more.sources[0].data.company.members.length, 2);
  assert.equal(more.sources[0].data.warnings.length, 1);
});
