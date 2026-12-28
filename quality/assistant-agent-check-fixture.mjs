// The checkpoint fixture restricts network access to the disposable test agent.
// Fail if the tool is advertised in an unshared or unexpected voice call.
await import("./assistant-checkpoint-fixture.mjs");
const simulated = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (url === "https://api.openai.com/v1/live/sessions") {
    const tools = JSON.parse(init.body).session.delegation.responses.tools;
    if (!tools.some((t) => t.name === "check_agent")) throw Error("Missing check tool");
  }
  return simulated(url, init);
};
