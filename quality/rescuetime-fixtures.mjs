// Synthetic transport only. No fallback to a network, key store or account.
let checks = 0;
globalThis.fetch = async (url, opts) => {
  if (
    url !== "https://www.rescuetime.com/anapi/daily_summary_feed" ||
    opts.method !== "GET" || opts.body || opts.redirect !== "error"
  ) throw Error("No other requests permitted");
  const auth = opts.headers.Authorization;
  if (auth === "Bearer fixture_rejected") return new Response("private response", { status: 401 });
  if (auth === "Bearer fixture_empty") return Response.json([]);
  if (auth !== "Bearer fixture_activity") throw Error("No access");
  if (++checks === 2) throw Error("private response");
  const date = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  return Response.json([
    { date: date(1), total_hours: 5.25, productivity_pulse: 84, categories: ["private categories"] },
    { date: date(3), total_hours: 2, productivity_pulse: null, document: "private document" },
    { date: date(4), total_hours: 0.5, productivity_pulse: 0, id: "private id" },
    { date: date(5), total_hours: 1.25, productivity_pulse: 100 },
  ]);
};
