// Test data only. Disallow the network in this server process.
globalThis.fetch = async (url, options) => {
  const { hostname: h, pathname: p } = new URL(url);
  const reply = Response.json;
  if (!["GET", "POST"].includes(options.method)) throw Error("unexpected request");
  if (h === "api.trello.com")
    return reply(
      p.endsWith("/lists")
        ? [{ id: "l", name: "Platform" }]
        : [{ id: "t", name: "Trello check", idList: "l" }],
    );
  if (h === "api.atlassian.com")
    return reply({ isLast: true, issues: [{ id: "j", fields: { summary: "Jira check" } }] });
  if (h === "api.notion.com")
    return reply({
      has_more: false,
      results: [
        {
          object: "page",
          id: "n",
          properties: {
            Title: { type: "title", title: [{ plain_text: "Notion check" }] },
            Done: { type: "checkbox", checkbox: false },
            Date: { type: "date", date: { start: "2026-12-16" } },
          },
        },
      ],
    });
  if (h === "api.todoist.com")
    return reply({
      results: p.endsWith("/projects")
        ? [{ id: "one", name: "New pilot" }]
        : [{ id: "item", content: "Todoist check", project_id: "one", priority: 4 }],
    });
  if (h === "tasks.googleapis.com")
    return reply({
      items: p.includes("users/@me/lists")
        ? [{ id: "one", title: "New pilot" }]
        : [{ id: "a", title: "Google check", status: "needsAction" }],
    });
  if (h === "graph.microsoft.com")
    return reply({
      value: p.endsWith("/lists")
        ? [{ id: "one", displayName: "New pilot" }]
        : [{ id: "a", title: "Microsoft check", status: "notStarted", importance: "high" }],
    });
  if (h === "api.clickup.com") return reply({ tasks: [{ id: "c", name: "ClickUp check" }] });
  if (h === "api.linear.app")
    return reply({ data: { viewer: { assignedIssues: { nodes: [{ id: "l", title: "Linear check" }] } } } });
  if (h === "app.asana.com") return reply({ data: [{ gid: "a", name: "Asana check" }] });
  if (h === "openrouter.ai") return reply({ data: { usage: 12.34, usage_monthly: 4.2 } });
  if (h === "api.bitbucket.org") {
    if (p.endsWith("/commits")) return reply({ values: [] });
    if (p.endsWith("pullrequests")) return reply({ values: [{ id: 2, title: "Bitbucket check" }] });
    return reply({ name: "atlas", full_name: "test/atlas" });
  }
  if (h === "gitlab.com") return reply(p.endsWith("/issues") ? [{ id: 342, title: "GitLab check" }] : []);
  throw Error("Provider not in this suite");
};
