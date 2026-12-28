// The service running this test cannot send requests outside the fixture.
globalThis.fetch = async (url, options) => {
  if (options.method !== "GET") throw Error("Read access only");
  if (url.startsWith("http://127.0.0.1:5678/"))
    return Response.json({
      data: [
        { id: 1, workflowId: "release20", status: "success", startedAt: "2026-02-01T04:05:06Z" },
        { id: 2, workflowId: "release20", status: "error", startedAt: "2026-02-02T03:04:05Z" },
      ],
    });
  if (url === "http://127.0.0.1:8123/api/states/automation.charging")
    return Response.json({
      entity_id: "automation.charging",
      state: "off",
      attributes: { friendly_name: "Evening charge", last_triggered: "2026-01-21T18:20:00Z" },
    });
  throw Error("Unsupported request");
};
