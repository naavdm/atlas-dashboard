globalThis.fetch = async (url, options) => {
  if (new URL(url).hostname !== "tasks.googleapis.com" || options.method !== "GET")
    throw Error("unexpected request");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" });
  if (url.includes("users/@me/lists")) return Response.json({ items: [{ id: "one", title: "Design" }] });
  return Response.json({
    items: [{ id: "a", title: "Review type scale", due: today + "T00:00:00Z", status: "needsAction" }],
  });
};
