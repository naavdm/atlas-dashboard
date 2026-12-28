let open = true;
globalThis.fetch = async (url, params) => {
  const u = new URL(url);
  if (u.host !== "api.todoist.com" || params.method !== "GET") throw Error("Unexpected request");
  if (u.pathname.endsWith("/projects")) return Response.json({ results: [] });
  if (u.pathname.endsWith("/tasks")) {
    const results = open
      ? [
          {
            id: "task",
            content: "Review a draft",
            due: { date: "2027-01-02T09:30:00" },
            duration: { amount: 45, unit: "minute" },
            labels: ["writing", "design"],
          },
        ]
      : [];
    open = false;
    return Response.json({ results });
  }
  if (u.pathname.endsWith("/by_completion_date"))
    return Response.json({ items: [{ id: "task", completed_at: u.searchParams.get("until") }] });
  throw Error("Unexpected request");
};
