// Isolated browser smoke tests use deterministic public repository responses by default.
// This preload is never part of a production build.
globalThis.fetch = async (url, options) => {
  const { hostname, pathname } = new URL(url);
  if (hostname !== "api.github.com" || options.method !== "GET" || options.headers?.Authorization)
    throw Error("Network disabled for this test");
  const target = pathname.split("/").slice(2, 4).join("/");
  const issue = (n) => ({
    id: 330000 + n,
    number: n,
    title: "Test issue " + n,
    html_url: "https://github.com/" + target + "/issues/" + n,
  });
  if (pathname.endsWith("/issues")) return Response.json([1, 2, 3, 4, 5].map(issue));
  if (pathname.endsWith("/actions/runs")) return Response.json({ workflow_runs: [] });
  if (pathname.endsWith("/releases")) return Response.json([]);
  if (pathname.endsWith("/milestones"))
    return Response.json([{ title: "Candidate", number: 3, id: 330003, open_issues: 3, closed_issues: 7 }]);
  if (pathname.endsWith("/commits")) return Response.json([]);
  return Response.json({
    full_name: target,
    name: target.split("/")[1],
    default_branch: "main",
    stargazers_count: 0,
  });
};
