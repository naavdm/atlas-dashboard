import { appendFile, access } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
const home = process.env.HOME;
globalThis.fetch = async (url, options) => {
  if (options.method !== "POST" || options.redirect !== "error") throw Error("Unexpected request");
  if (url === "https://api.openai.com/v1/live/sessions") {
    const input = JSON.parse(options.body);
    if (input.session.model !== "gpt-live-1.1" || input.transport.sdp !== "v=0 local") throw Error();
    await appendFile(join(home, "simulated-events"), "start\n");
    return Response.json({
      session: { id: "test_private_" + randomUUID(), model: input.session.model },
      transport: { type: "webrtc", sdp: "v=0 answer" },
    });
  }
  if (/^https:\/\/api\.openai\.com\/v1\/live\/sessions\/test_private_[a-f0-9-]+\/hangup$/.test(url)) {
    await appendFile(join(home, "simulated-events"), "hangup\n");
    const ok = await access(join(home, "can-close")).then(
      () => true,
      () => false,
    );
    return new Response(null, { status: ok ? 204 : 503 });
  }
  throw Error("Unexpected destination");
};
