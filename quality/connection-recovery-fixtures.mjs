// Synthetic transports only, no live credentials or provider requests.
let attempts = 0;
globalThis.fetch = async (raw, options) => {
  const { origin, pathname } = new URL(raw);
  if (options.method !== "GET") throw Error("Unexpected write");
  if (origin === "https://api.github.com" && pathname.startsWith("/repos/sample/forge")) {
    if (pathname === "/repos/sample/forge")
      return Response.json({
        full_name: "sample/forge",
        name: "forge",
        default_branch: "main",
        stargazers_count: 0,
      });
    if (pathname.endsWith("/runs")) return Response.json({ workflow_runs: [] });
    return Response.json([]);
  }
  if (origin === "https://wakatime.com" && pathname === "/api/v1/users/current/summaries") {
    const key = Buffer.from(options.headers.Authorization.slice(6), "base64").toString();
    if (key === "fixture_rejected") return new Response("private response", { status: 401 });
    if (key !== "fixture_temporary") throw Error("Unexpected test token");
    if (++attempts === 1)
      return new Response("private response", { status: 429, headers: { "retry-after": "4" } });
    return Response.json({
      data: [{ range: { date: "2026-03-01" }, grand_total: { total_seconds: attempts * 60 }, projects: [] }],
    });
  }
  throw Error("Network disabled");
};
