import assert from "node:assert/strict";
let permission = "Tasks.Read",
  extra = false,
  polls = 0;
globalThis.fetch = async (url, options) => {
  const u = new URL(url);
  if (u.hostname === "login.microsoftonline.com") {
    const params = new URLSearchParams(options.body);
    if (u.pathname.endsWith("/devicecode")) {
      polls = 0;
      extra = params.get("client_id") === "00000000-0000-4000-8000-000000000046";
      permission = params.get("scope").includes("Tasks.Read")
        ? "Tasks.Read"
        : params.get("scope").includes("Files.Read")
          ? "Files.Read"
          : "Calendars.ReadBasic";
      return Response.json({
        user_code: "TEST-ONLY",
        device_code: "secret-placeholder",
        verification_uri: "https://microsoft.com/devicelogin",
        interval: 1,
        expires_in: 900,
      });
    }
    assert.equal(params.get("device_code"), "secret-placeholder");
    if (!polls++) return Response.json({ error: "authorization_pending" }, { status: 400 });
    return Response.json({
      access_token: "private-fixture",
      refresh_token: "refresh-fixture",
      scope: permission + (extra ? " Tasks.ReadWrite" : " offline_access User.Read"),
      token_type: "Bearer",
      expires_in: 3600,
    });
  }
  if (u.hostname === "graph.microsoft.com") {
    assert.equal(options.headers.Authorization, "Bearer private-fixture");
    if (permission === "Files.Read") {
      assert.equal(u.pathname, "/v1.0/drives/b!datatest");
      assert.equal(u.searchParams.get("$select"), "quota");
      assert.equal(options.method, "GET");
      return Response.json({ quota: { used: 1000, total: 4000, remaining: 3000 } });
    }
    return Response.json({ value: [] });
  }
  throw Error("Unexpected request");
};
