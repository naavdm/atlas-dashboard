// Synthetic transport only. No external traffic or credentials.
const now = Date.now();
globalThis.fetch = async (raw, options) => {
  const { origin, pathname } = new URL(raw);
  if (options.method !== "GET") throw Error("Unexpected write");
  const stamp = (mins) => new Date(now - mins * 60000).toISOString();
  if (origin === "https://api.track.toggl.com" && pathname === "/api/v9/me/time_entries") {
    return Response.json([
      {
        id: 1,
        workspace_id: 2,
        project_name: "Workshop",
        duration: 3600,
        start: stamp(180),
        stop: stamp(120),
        description: "private title",
      },
      { id: 2, workspace_id: 2, project_name: "Edition", duration: 3600, start: stamp(150), stop: stamp(90) },
      { id: 3, workspace_id: 2, project_name: "Unfinished", duration: -1, start: stamp(20), stop: null },
    ]);
  }
  if (origin === "https://wakatime.com" && pathname === "/api/v1/users/current/summaries") {
    return Response.json({
      data: [
        {
          range: { date: "2026-03-09" },
          grand_total: { total_seconds: 7200 },
          projects: [
            { name: "Workshop", total_seconds: 5400 },
            { name: "Edition", total_seconds: 1800 },
          ],
        },
        {
          range: { date: "2026-03-10" },
          grand_total: { total_seconds: 1800 },
          projects: [{ name: "Workshop", total_seconds: 1800 }],
        },
      ],
    });
  }
  if (origin === "https://euc1.clockify.me" && options.headers["X-Api-Key"] === "fixture_token") {
    const workspaceId = "aabbccddeeff123456789012",
      userId = "112233445566778899001122";
    if (pathname === "/api/v1/user") return Response.json({ id: userId });
    if (pathname === "/api/v1/workspaces/" + workspaceId + "/user/" + userId + "/time-entries")
      return Response.json([
        {
          id: "abcdef1234567890abcdef12",
          userId,
          workspaceId,
          type: "REGULAR",
          timeInterval: { start: stamp(60), end: stamp(30) },
          project: { name: "Review" },
          description: "private title",
        },
      ]);
  }
  throw Error("Network disabled");
};
