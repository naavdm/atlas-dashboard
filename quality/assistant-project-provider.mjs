import { writeFile, readFile, rename } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
const file = (name) => join(process.env.ATLAS_USER_HOME, "local-" + name);
let opened = 0,
  ended = 0;
globalThis.fetch = async (url, options) => {
  if (url === "https://api.openai.com/v1/live/sessions") {
    const input = JSON.parse(options.body);
    assert.equal(++opened, 1);
    assert.equal(input.session.model, "gpt-live-1.1");
    assert.equal(input.session.audio.output.voice, "stone");
    assert.equal(input.transport.type, "webrtc");
    const offer = input.transport.sdp;
    assert(offer.includes("m=application") && offer.includes("m=audio"));
    await writeFile(file("offer.tmp"), offer, { mode: 0o600, flag: "wx" });
    await rename(file("offer.tmp"), file("offer"));
    for (let i = 0; i < 275; i++) {
      const answer = await readFile(file("answer"), "utf8").catch(() => "");
      if (answer) {
        assert(answer.includes(" 127.0.0.1 "));
        return Response.json({
          session: { id: "local_voice", model: input.session.model },
          transport: { type: "webrtc", sdp: answer },
        });
      }
      await wait(35);
    }
    throw Error("local test answer absent");
  }
  if (url === "https://api.openai.com/v1/live/sessions/local_voice/hangup") {
    assert.equal(++ended, 1);
    await writeFile(file("ended"), String(ended), { flag: "wx", mode: 0o600 });
    return new Response(null, { status: 204 });
  }
  throw Error("No other fetch is allowed in the loopback test.");
};
