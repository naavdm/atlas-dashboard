// Test transport only. Every unrecognized request fails locally.
let texts = 0,
  starts = 0;
globalThis.fetch = async (url, options) => {
  if (url === "http://127.0.0.1:4891/v1/chat/completions") {
    if (++texts > 1) throw Error("unexpected model request");
    return Response.json({
      choices: [{ message: { content: "Draft outline available" } }],
      usage: { total_tokens: 417 },
    });
  }
  if (url === "https://api.openai.com/v1/live/sessions") {
    if (++starts > 1 || JSON.parse(options.body).transport.sdp !== "v=0 test")
      throw Error("Unconfirmed test start");
    return Response.json({
      session: { id: "fake_call", model: "gpt-live-1.1" },
      transport: { type: "webrtc", sdp: "v=0 answer" },
    });
  }
  if (url === "https://api.openai.com/v1/live/sessions/fake_call/hangup")
    return new Response(null, { status: 204 });
  throw Error("Unexpected request");
};
