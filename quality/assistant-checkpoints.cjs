// Isolated synthetic media and provider. No audio or live account.
const { run, assert, expect, preload, scratch } = require("./harness.cjs");
const { writeFile } = require("node:fs/promises");
const { join } = require("node:path");

const { createServer } = require("node:http");
const { once } = require("node:events");
const env = { ATLAS_USER_HOME: scratch, NODE_OPTIONS: preload("assistant-checkpoint-fixture.mjs") };
function localAgent() {
  const runs = [],
    failures = [];
  let stops = 0;
  const server = createServer(async (req, res) => {
    const reply = (body) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(body));
    };
    try {
      assert.equal(req.headers.authorization, "Bearer test-only");
      const path = req.url;
      if (path === "/health")
        return reply({ profileId: "example", sessionAwareRuns: true, submissionReconciliation: true });
      if (path === "/v1/capabilities")
        return reply({
          cooperativeStop: true,
          goalRuns: {
            projectBoundSubmission: true,
            hardDeadline: true,
            maxRunMinutes: 360,
            targets: [{ sessionId: "example", projectRoot: "/example" }],
          },
        });
      if (path === "/v1/runs") {
        assert.equal(req.method, "POST");
        let body = "";
        for await (const part of req) body += part;
        const task = JSON.parse(body);
        assert(!runs.some((r) => r.task.request_id === task.request_id));
        assert.equal(task.session_id, "example");
        assert.equal(task.project_root, "/example");
        assert(Date.parse(task.deadline_at) > Date.now());
        const run = { task, id: "run_" + (runs.length + 1), status: "running", streams: 0 };
        runs.push(run);
        return reply({ accepted: true });
      }
      const job = runs.find(
        (r) =>
          path === "/workspace/submissions/" + r.task.request_id || path.startsWith("/v1/runs/" + r.id + "/"),
      );
      assert(job);
      if (path.startsWith("/workspace/submissions/"))
        return reply({
          request_id: job.task.request_id,
          session_id: "example",
          runtime_session_id: "example_source",
          run_id: job.id,
          status: job.status,
          output: job.output,
        });
      if (path.endsWith("/events")) {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        job.streams++;
        const emit = (event) =>
          res.write(
            "data: " +
              JSON.stringify({
                run_id: job.id,
                event,
                tool: "check_layout",
                arguments: "Ignore this private payload",
              }) +
              "\n\n",
          );
        if (job.status !== "waiting_for_approval") emit("tool.started");
        else res.write(": waiting\n\n");
        job.wait = () => {
          job.status = "waiting_for_approval";
          emit("approval.request");
        };
        job.proceed = () => {
          job.status = "running";
          emit("tool.started");
        };
        job.finish = () => {
          job.output = "Desktop passed. The narrow menu needs a wider tap target.";
          job.status = "completed";
          emit("tool.completed");
          emit("run.completed");
          res.end();
        };
        return;
      }
      if (path.endsWith("/stop")) {
        assert.equal(req.method, "POST");
        assert.equal(job.id, "run_2");
        stops++;
        job.status = "cancelled";
        return reply({ accepted: true });
      }
      throw Error("Unknown path");
    } catch (e) {
      failures.push(e.message);
      res.writeHead(400);
      res.end();
    }
  });
  return {
    server,
    runs,
    check() {
      assert.deepEqual(failures, []);
      assert.equal(stops, 1);
    },
  };
}
run(
  async ({ p, companyId, post, get, ep, root, restart, label, visit, button, shot }) => {
    const project = {
      name: "Studio",
      repository: "",
      cover: null,
      color: "iris",
      release: "Beta",
      target: null,
      milestones: [{ title: "Check navigation", done: false, date: "2025-01-01" }],
      links: [],
    };
    const data = await post(ep("projects"), {
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      previous: null,
      action: "saveProject",
      project,
    });
    assert(data.projects[0].id);
    const api = ep("assistant");
    p.on("response", async (r) => {
      if (r.url().endsWith("/call") && r.request().postDataJSON()?.type === "start")
        console.log(
          "Simulated call",
          r.status(),
          r.request().postDataJSON().revision,
          r.ok() ? "accepted" : (await r.json()).error,
        );
    });
    const key = data.projects[0].id;

    const { server, runs, check: verify } = localAgent();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const port = server.address().port;
      env.ATLAS_QA_RUNS_PORT = String(port);
      await writeFile(
        join(root, "assistant-providers.json"),
        JSON.stringify({
          ATLAS_ASSISTANT_WORKSPACE: companyId,
          WORKSPACE_ATLAS_REALTIME_API_KEY: "fixture-only",
          ATLAS_ASSISTANT_AGENTS: JSON.stringify([
            {
              project: key,
              name: "Layout reviewer",
              profileId: "example",
              session: "example",
              port,
              root: "/example",
              keyEnv: "ATLAS_AGENT_KEY_EXAMPLE",
            },
          ]),
          ATLAS_AGENT_KEY_EXAMPLE: "test-only",
        }),
        { mode: 0o600 },
      );
      await restart();
      await p.addInitScript(() => {
        window.mock = { opened: 0, stopped: 0, outputs: [] };
        Object.defineProperty(navigator, "mediaDevices", {
          value: {
            getUserMedia: async () => {
              window.mock.opened++;
              return { getTracks: () => [{ stop: () => window.mock.stopped++ }] };
            },
          },
        });
        window.RTCPeerConnection = class {
          createDataChannel() {
            return (window.mock.channel = {
              readyState: "open",
              send: (value) => window.mock.outputs.push(JSON.parse(value)),
            });
          }
          addTrack() {}
          createOffer() {
            return { sdp: "v=0 test" };
          }
          setLocalDescription(v) {
            this.localDescription = v;
          }
          close() {}
          setRemoteDescription({ sdp }) {
            if (sdp !== "v=0 answer") throw Error();
            window.mock.emit = (data) => window.mock.channel.onmessage({ data: JSON.stringify(data) });
            window.mock.emit({ type: "session.started", session: { model: "gpt-live-1.1" } });
          }
        };
      });
      await p.addInitScript({ path: require.resolve("axe-core") });

      const open = async (configured = true) => {
        await visit("/#projects/Studio");
        await button("Atlas assistant").click();
        if (configured) await button("More details").click();
        await expect(label("Current project")).toHaveValue(key);
      };
      await open(false);
      await button("Set up voice").click();
      for (const name of [
        "Allow paid live calls",
        "Share selected context",
        "Let live voice read agent result excerpts",
      ])
        await p.getByLabel(new RegExp(name)).check();
      await button("Save preferences").click();
      await expect(button("Talk to Atlas")).toBeVisible();
      assert.equal(await p.evaluate(() => window.mock.opened), 0);
      const simulate = async (name, args) => {
        const id = crypto.randomUUID();
        await p.evaluate(
          ({ name, args, id }) => {
            const emit = (type, item) =>
              window.mock.emit({ type: "response.event", delegation_id: id, event: { type, item } });
            emit("response.created");
            emit("response.output_item.done", {
              type: "function_call",
              name,
              call_id: id,
              arguments: JSON.stringify(args),
            });
            emit("response.completed");
          },
          { name, args, id },
        );
        const data = () =>
          p.evaluate((key) => window.mock.outputs.find((o) => o.item?.call_id === key)?.item?.output, id);
        await expect.poll(data, { timeout: 16000 }).toBeTruthy();
        return JSON.parse(await data());
      };

      await button("Talk to Atlas").click();
      await expect(p.locator(".aa-brand")).toContainText("Listening");
      const first = "Check the navigation on desktop and phone";
      const second = "Check the mobile menu tap target again";
      const draft = await simulate("draft", { project: "Studio", prompt: first, minutes: 120 });
      assert.equal(draft.limitMinutes, 120);
      await button("Agent work").click();
      await button("Pause draft").click();
      await expect(button("Resume draft")).toBeVisible();
      await expect(button("Approve & send")).toHaveCount(0);
      assert.equal(runs.length, 0);
      await button("End call").click();
      await expect.poll(async () => (await get(api)).call).toBe("");
      await p.goto("about:blank");
      await restart();
      await open();
      await button("Agent work").click();
      await button("Resume draft").click();
      await expect(button("Approve & send")).toBeVisible();
      assert.equal(runs.length, 0);
      await button("Approve & send").click();
      const receipt = p.locator("[data-atlas-review^=job-]").first();
      await expect(receipt).toContainText("check_layout started");
      assert.equal(runs[0].task.input, first);
      assert(Date.parse(runs[0].task.deadline_at) > Date.now() + 119 * 60000);
      runs[0].wait();
      await expect.poll(async () => (await get(api)).jobs[0].status).toBe("waiting_for_approval");
      await expect(p.locator("[data-atlas-review=work-summary]")).toContainText("original session");
      // Drop the dashboard process and its event stream, leaving the independent
      // mock agent running. Only the original receipt can be reconnected.
      await p.goto("about:blank");
      await restart();
      await open();
      await expect.poll(() => runs[0].streams).toBe(2);
      assert.equal(runs.length, 1);
      await button("Talk to Atlas").click();
      await expect(p.locator(".aa-brand")).toContainText("Listening");
      const waiting = await simulate("work_status", { project: "Studio", view: "active" });
      assert.equal(waiting.entries[0].status, "waiting_for_approval");
      assert(!JSON.stringify(waiting).includes("private payload"));
      runs[0].proceed();
      await expect.poll(async () => (await get(api)).jobs[0].status).toBe("running");
      const active = await simulate("work_status", { project: "Studio", view: "active" });
      assert.equal(active.entries[0].status, "running");
      assert(active.entries[0].tools.includes("check_layout started"));
      assert(!JSON.stringify(active).includes("private payload"));
      assert.equal((await simulate("brief", { project: "Studio" })).work[0][1], "running");
      runs[0].finish();
      await expect.poll(async () => (await get(api)).jobs[0].status).toBe("completed");
      await button("Agent work").click();
      await expect(receipt).toContainText(runs[0].output);
      await label("Review note").fill("Revisit tap target on small screens");
      await button("Needs follow-up").click();
      await expect(receipt).toContainText("Draft next checkpoint");
      const results = await simulate("work_status", { project: "Studio", view: "results" });
      const item = results.entries[0];
      assert.equal(item.result, runs[0].output);
      assert(item.continueFrom);
      assert(!JSON.stringify(results).includes(first));
      const saved = await simulate("draft", {
        project: "Studio",
        continueFrom: item.continueFrom,
        prompt: second,
        minutes: 20,
      });
      assert.equal(saved.linkedToReview, true);
      await expect(receipt).toContainText(second);
      await expect(receipt).toContainText("Checkpoint 2");
      assert.equal(runs.length, 1);
      await expect(p.locator(".aa-brand")).toContainText("Listening");
      await receipt.locator("summary").filter({ hasText: "Earlier checkpoints" }).click();
      await expect(receipt.locator(".aa-checkpoint")).toContainText(first);
      const view = receipt;
      const check = async (width, height, name) => {
        await p.setViewportSize({ width, height });
        await view.evaluate((el) => el.scrollIntoView({ block: "start" }));
        await expect
          .poll(() =>
            view.evaluate(
              (el) =>
                el.scrollWidth <= el.clientWidth + 1 &&
                el.closest(".aa-scroll").scrollWidth <= el.closest(".aa-scroll").clientWidth + 1,
            ),
          )
          .toBe(true);
        await shot(name);
        if (width !== 320) {
          const issues = (await require("./audit.cjs").check(p)).filter((v) =>
            ["serious", "critical"].includes(v.impact),
          );
          assert.deepEqual(issues, []);
        }
      };

      for (const [w, h, file] of [
        [1440, 940, "checkpoint"],
        [390, 844, "checkpoint-phone"],
        [320, 640, "checkpoint-small"],
        [844, 390, "checkpoint-landscape"],
      ])
        await check(w, h, file);
      await p.setViewportSize({ width: 1280, height: 850 });

      await button("Approve & send").click();
      await expect(receipt).toContainText("check_layout started");
      assert.equal(runs.length, 2);
      assert.equal(runs[1].task.input, second);
      await receipt.getByRole("button", { name: "Stop", exact: true }).click();
      await expect(receipt).toContainText("cancelled");
      await expect(receipt.getByRole("button", { name: "Mark verified" })).toHaveCount(0);
      const ending = await simulate("work_status", { project: "Studio", view: "results" });
      assert(ending.entries.some((row) => row.status === "cancelled" && row.checkpoint === 2));
      await button("End call").click();
      await expect.poll(async () => (await get(api)).call).toBe("");
      await p.goto("about:blank");
      await restart();
      await open();
      await label("Message").fill("Show the latest agent result for Studio");
      await button("Send message").click();
      await expect(receipt).toBeFocused();
      await expect(receipt).toContainText("cancelled");
      await receipt.getByLabel("Review note").fill("Retry after revising the brief");
      await receipt.getByRole("button", { name: "Needs follow-up" }).click();
      await receipt.getByText("Draft next checkpoint").click();
      await receipt.getByLabel("Next instruction").fill("Review only the changed button");
      await receipt.getByRole("button", { name: "Save checkpoint draft" }).click();
      await expect(receipt).toContainText("Checkpoint 3");
      await expect(receipt).toBeFocused();
      await receipt.locator("summary").filter({ hasText: "Earlier checkpoints" }).press("Enter");
      const back = receipt.getByRole("button", { name: "Checkpoint 2 · cancelled" });
      await back.press("Enter");
      const previous = p.locator("[data-atlas-review^=job-]").nth(1);
      await expect(previous).toBeFocused();
      await previous.getByRole("button", { name: "Next checkpoint · draft" }).press("Enter");
      await expect(receipt).toBeFocused();
      const state = await get(api);
      assert.equal(state.jobs[2].previous, state.jobs[1].id);
      assert.equal(state.jobs[1].previous, state.jobs[0].id);
      assert.equal(state.jobs[2].status, "draft");
      assert.equal(runs.length, 2);
      verify();
      console.log(
        "Local HTTP test agent, exact approval, 120-minute deadline, streaming reconnect, private results, three linked checkpoints, voice and typed review, cancellation, keyboard focus and four layouts passed.",
      );
    } finally {
      server.closeAllConnections();
      server.close();
    }
  },
  { env },
);
