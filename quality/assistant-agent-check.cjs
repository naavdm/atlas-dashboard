const { run, expect, assert, preload } = require("./harness.cjs");
const { once } = require("node:events");
const { createServer } = require("node:http");
const { writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const env = { NODE_OPTIONS: preload("assistant-agent-check-fixture.mjs") };

run(
  async ({ companyId, p, root, ep, get, post, visit, restart, button, label, shot }) => {
    const reads = [];
    let destination = "/private/fixture";
    const data = await post(ep("projects"), {
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      previous: null,
      action: "saveProject",
      project: {
        name: "Studio",
        repository: "",
        cover: null,
        color: "iris",
        release: "Beta",
        target: null,
        milestones: [{ title: "Check navigation", done: false }],
        links: [],
      },
    });
    const project = data.projects[0].id;
    const api = ep("assistant");
    const listener = createServer((req, res) => {
      reads.push([req.method, req.url]);
      if (
        req.headers.authorization !== "Bearer fixture-agent" ||
        req.method !== "GET" ||
        !["/health", "/v1/capabilities"].includes(req.url)
      ) {
        res.writeHead(403);
        res.end();
        return;
      }
      const payload =
        req.url === "/health"
          ? {
              profileId: "fixture_profile",
              sessionAwareRuns: true,
              submissionReconciliation: true,
            }
          : {
              cooperativeStop: true,
              goalRuns: {
                hardDeadline: true,
                projectBoundSubmission: true,
                maxRunMinutes: 12,
                targets: [{ sessionId: "fixture_session", projectRoot: destination }],
              },
            };
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ ...payload, note: "Never show this private response" }));
    });
    listener.listen(0, "127.0.0.1");
    await once(listener, "listening");
    try {
      const port = listener.address().port;
      env.ATLAS_QA_RUNS_PORT = String(port);
      await writeFile(
        join(root, "assistant-providers.json"),
        JSON.stringify({
          ATLAS_ASSISTANT_WORKSPACE: companyId,
          WORKSPACE_ATLAS_REALTIME_API_KEY: "fixture-only",
          ATLAS_ASSISTANT_AGENTS: JSON.stringify([
            {
              project,
              name: "Layout reviewer",
              profileId: "fixture_profile",
              session: "fixture_session",
              root: destination,
              port,
              keyEnv: "ATLAS_AGENT_KEY_EXAMPLE",
            },
          ]),
          ATLAS_AGENT_KEY_EXAMPLE: "fixture-agent",
        }),
        { mode: 0o600 },
      );
      await restart();
      await p.addInitScript(() => {
        window.mock = { opened: 0, outputs: [] };
        Object.defineProperty(navigator, "mediaDevices", {
          value: {
            getUserMedia: async () => {
              window.mock.opened++;
              return { getTracks: () => [{ stop() {} }] };
            },
          },
        });
        window.RTCPeerConnection = class {
          createDataChannel() {
            return (window.mock.channel = {
              readyState: "open",
              send: (v) => window.mock.outputs.push(JSON.parse(v)),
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
          setRemoteDescription() {
            window.mock.emit = (data) => window.mock.channel.onmessage({ data: JSON.stringify(data) });
            window.mock.emit({ type: "session.started", session: { model: "gpt-live-1.1" } });
          }
        };
      });
      await p.addInitScript({ path: require.resolve("axe-core") });
      await visit("/#projects/Studio");
      await button("Atlas assistant").click();
      await expect(label("Current project")).toHaveValue(project);
      await button("Agent work").click();
      const region = p.getByRole("region", { name: "Agent connection" });
      await expect(region).toContainText("Layout reviewer");
      const before = await get(api);
      assert.equal(reads.length, 0);
      await button("Check agent").click();
      await expect(region).toContainText("Matched");
      await expect(region).toContainText("Up to 12 minutes");
      const layout = async (width, height, name) => {
        await p.setViewportSize({ width, height });
        await region.evaluate((el) => el.scrollIntoView({ block: "start" }));
        await expect
          .poll(() =>
            region.evaluate((el) =>
              [el, el.closest(".aa-options"), el.closest(".aa-scroll")].every(
                (e) => e.scrollWidth <= e.clientWidth + 1,
              ),
            ),
          )
          .toBe(true);
        await shot(name);
      };
      await layout(1440, 940, "desktop");
      await layout(390, 844, "portrait");
      await layout(844, 390, "landscape");
      const violations = (await require("./audit.cjs").check(p)).filter((q) =>
        q.nodes.some((n) => n.target.some((t) => String(t).includes("aa-agent-check"))),
      );
      assert.deepEqual(violations, []);
      const pair = [
        ["GET", "/health"],
        ["GET", "/v1/capabilities"],
      ];
      assert.deepEqual(reads, pair);
      const after = await get(api);
      assert.equal(after.jobs.length, 0);
      assert.equal(before.revision, after.revision);
      assert.equal(await p.evaluate(() => window.mock.opened), 0);
      await button("Use 12 min for this draft").click();
      await expect(label("Minutes")).toHaveValue("12");
      destination = "/different";
      await button("Check again").click();
      await expect(region).toContainText("Unverified");
      await expect(region).toContainText("Check the original session");
      await layout(390, 844, "mismatch");
      await p.setViewportSize({ width: 1440, height: 940 });
      destination = "/private/fixture";
      await button("Check again").click();
      await expect(region).toContainText("Matched");
      await label("Request for Layout reviewer").fill("Review the mobile layout");
      await button("Create draft").click();
      await expect(button("Approve & send")).toBeVisible();
      assert.equal((await get(api)).jobs[0].minutes, 12);
      assert.equal(reads.length, 6);
      // Even after the earlier success, a destination change must stop approval.
      destination = "/different";
      await button("Approve & send").click();
      await expect.poll(async () => (await get(api)).jobs[0].status).toBe("blocked");
      assert.equal(reads.length, 8);
      await button("Back to conversation").click();
      await button("Set up voice").click();
      const checks = label("Let live voice check project agents");
      await expect(checks).not.toBeChecked();
      await expect(checks).toBeDisabled();
      await p.getByLabel(/Allow paid live calls/).check();
      await p.getByLabel(/Share selected context/).check();
      await checks.check();
      await button("Save preferences").click();
      await button("Hands-free mode").click();
      await button("Talk to Atlas").click();
      await expect(p.locator(".aa-brand")).toContainText("Listening");
      assert.equal(reads.length, 8);
      destination = "/private/fixture";
      await p.evaluate(() => {
        const emit = (type, item) =>
          window.mock.emit({ type: "response.event", delegation_id: "check", event: { type, item } });
        emit("response.created");
        emit("response.output_item.done", {
          type: "function_call",
          name: "check_agent",
          call_id: "review",
          arguments: JSON.stringify({ project: "Studio" }),
        });
        emit("response.completed");
      });
      const output = () =>
        p.evaluate(() => window.mock.outputs.find((o) => o.item?.call_id === "review")?.item?.output);
      await expect.poll(output).toBeTruthy();
      const result = JSON.parse(await output());
      assert.equal(result.maxMinutes, 12);
      assert.doesNotMatch(JSON.stringify(result), /fixture|different|private response/);
      assert.equal((await get(api)).jobs.length, 1);
      await expect(button("End call")).toBeVisible();
      await button("End call").click();
      await expect(button("I’m parked")).toBeEnabled();
      assert.deepEqual(reads, Array(5).fill(pair).flat());
      console.log("Agent connection passed.");
    } finally {
      listener.closeAllConnections();
      listener.close();
    }
  },
  { env },
);
