// Only loaded by the temporary browser-test server. Never delegate to a real fetch.
let task,
  done = false;
globalThis.fetch = async (url, options) => {
  if (url === "https://api.openai.com/v1/live/sessions") {
    const input = JSON.parse(options.body);
    if (
      input.session.audio.output.voice !== "stone" ||
      input.session.model !== "gpt-live-1.1" ||
      !input.session.delegation ||
      input.transport.sdp !== "v=0 test"
    )
      throw Error("Bad simulated offer");
    return Response.json({
      session: { id: "fake_call", model: input.session.model },
      transport: { type: "webrtc", sdp: "v=0 answer" },
    });
  }
  if (url === "https://api.openai.com/v1/live/sessions/fake_call/hangup")
    return new Response(null, { status: 204 });
  if (url.startsWith("http://127.0.0.1:4891/")) {
    const path = new URL(url).pathname;
    if (path === "/health")
      return Response.json({ profileId: "example", sessionAwareRuns: true, submissionReconciliation: true });
    if (path === "/v1/capabilities")
      return Response.json({
        cooperativeStop: true,
        goalRuns: {
          projectBoundSubmission: true,
          hardDeadline: true,
          maxRunMinutes: 60,
          targets: [{ sessionId: "example", projectRoot: "/example" }],
        },
      });
    if (path === "/v1/runs") {
      if (task) throw Error("Duplicate submission");
      task = JSON.parse(options.body);
      if (
        task.input !== "Check navigation" ||
        task.session_id !== "example" ||
        task.project_root !== "/example"
      )
        throw Error("Wrong scope");
      return Response.json({ accepted: true });
    }
    if (path === "/workspace/submissions/" + task?.request_id)
      return Response.json({
        request_id: task.request_id,
        session_id: "example",
        run_id: "run_test",
        status: done ? "completed" : "running",
        output: done ? "Navigation test passed" : undefined,
      });
    if (path === "/v1/runs/run_test/events") {
      return new Response(
        new ReadableStream({
          start(controller) {
            const emit = (event) =>
              controller.enqueue(
                new TextEncoder().encode(
                  "data: " + JSON.stringify({ event, run_id: "run_test", tool: "check_navigation" }) + "\n\n",
                ),
              );
            emit("tool.started");
            setTimeout(() => {
              done = true;
              emit("run.completed");
              controller.close();
            }, 4000);
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    }
  }
  throw Error("Real networking disabled in simulated call");
};
