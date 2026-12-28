// An isolated Google transport. A normal test never contacts an account.
globalThis.fetch = async (url, options) => {
  const dest = new URL(url);
  if (
    dest.origin === "https://oauth2.googleapis.com" &&
    dest.pathname === "/token" &&
    options.method === "POST"
  ) {
    const p = new URLSearchParams(options.body),
      code = p.get("code");
    if (
      p.get("client_secret") !== "google-client-fixture" ||
      p.get("grant_type") !== "authorization_code" ||
      !p.has("code_verifier")
    )
      throw Error("unexpected request");
    if (!["google", "googleCalendar", "googleDrive"].includes(code)) throw Error("unknown test callback");
    return Response.json({
      token_type: "Bearer",
      expires_in: 3600,
      scope:
        "https://www.googleapis.com/auth/" +
        (code === "google"
          ? "tasks.readonly"
          : code === "googleDrive"
            ? "drive.metadata.readonly"
            : "calendar.events.readonly"),
      access_token: "isolated-token-" + code,
      refresh_token: "isolated-renew-" + code,
    });
  }
  if (options.method !== "GET") throw Error("read-only services");
  if (
    dest.hostname === "tasks.googleapis.com" &&
    options.headers.Authorization === "Bearer isolated-token-google"
  ) {
    if (dest.pathname.endsWith("/users/@me/lists"))
      return Response.json({ items: [{ id: "list", title: "Isolated" }] });
    return Response.json({
      items: [{ id: "test", title: "Fixture linked by consent", status: "needsAction" }],
    });
  }
  if (
    dest.hostname === "www.googleapis.com" &&
    dest.pathname.endsWith("/primary/events") &&
    options.headers.Authorization === "Bearer isolated-token-googleCalendar"
  ) {
    const dt = (n) => ({ dateTime: new Date(Date.now() + 3600000 * n).toISOString() });
    return Response.json({
      items: [{ id: "event", summary: "Isolated consent calendar", start: dt(1), end: dt(2) }],
    });
  }
  if (
    dest.href === "https://www.googleapis.com/drive/v3/about?fields=storageQuota" &&
    options.headers.Authorization === "Bearer isolated-token-googleDrive"
  )
    return Response.json({ storageQuota: { usage: "21", limit: "400" } });
  throw Error("Unexpected provider");
};
