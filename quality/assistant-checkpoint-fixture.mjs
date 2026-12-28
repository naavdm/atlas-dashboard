// The private test server can contact only the test's own loopback listener.
// Voice calls are answered by the same synthetic transport as assistant-live.
const realFetch = globalThis.fetch;
await import("./assistant-live-fixture.mjs");
const voice = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  const port = process.env.ATLAS_QA_RUNS_PORT;
  if (/^\d{4,5}$/.test(port) && String(url).startsWith("http://127.0.0.1:" + port + "/"))
    return realFetch(url, options);
  if (String(url).startsWith("https://api.openai.com/v1/live/sessions")) return voice(url, options);
  throw Error("Unexpected request outside the checkpoint fixture");
};
