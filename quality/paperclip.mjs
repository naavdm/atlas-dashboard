import assert from "node:assert/strict";
globalThis.fetch = async (url, options) => {
  const u = new URL(url);
  assert.equal(u.origin, "http://127.0.0.1:3101");
  assert(!options.headers.Authorization);
  assert.equal(options.method, "GET");
  if (u.pathname.endsWith("/org"))
    return Response.json([
      {
        id: "a1",
        name: "Team lead",
        role: "cto",
        status: "running",
        reports: [{ id: "a2", name: "Compiler", role: "engineer", status: "idle", reports: [] }],
      },
    ]);
  if (u.pathname.endsWith("/costs/by-agent-model"))
    return Response.json([
      {
        agentId: "a2",
        model: "QA",
        provider: "local",
        billingType: "api",
        biller: "internal",
        costCents: 137,
        inputTokens: 765,
        cachedInputTokens: 120,
        outputTokens: 75,
      },
    ]);
  throw Error("Unexpected request");
};
