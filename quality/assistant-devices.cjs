// The private reverse proxy and identity are simulated. No real network, device or provider.
const { run, assert, expect, preload } = require("./harness.cjs");
const { join } = require("node:path");
const { request } = require("node:http");
const { writeFile, readFile, stat } = require("node:fs/promises");
const host = "phone.atlas-test.ts.net:8831",
  origin = "https://" + host,
  login = "example@example.invalid";
run(
  async ({ p, b, companyId, root, get, post, ep, visit, button, label, shot, restart }) => {
    const socketPath = join(root, "atlas-assistant.sock");
    const project = (
      await post(ep("projects"), {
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
          milestones: [{ title: "Private launch", done: false }],
          links: [],
        },
      })
    ).projects[0].id;
    const api = ep("assistant");
    assert.equal((await get(api + "/devices")).origin, "");
    await writeFile(
      join(root, "assistant-providers.json"),
      JSON.stringify({
        ATLAS_ASSISTANT_WORKSPACE: companyId,
        ATLAS_ASSISTANT_DEVICE_HOST: host,
        ATLAS_ASSISTANT_DEVICE_LOGIN: login,
        WORKSPACE_ATLAS_REALTIME_API_KEY: "fixture-only",
      }),
      { mode: 0o600 },
    );
    await restart();
    assert.equal((await get(api + "/devices")).origin, origin);
    assert.equal((await stat(socketPath)).mode & 0o777, 0o600);
    function proxy(path, headers = {}, method = "GET", body) {
      return new Promise((resolve, reject) => {
        const req = request(
          {
            socketPath,
            path,
            headers: { host, "tailscale-user-login": login, ...headers },
            method,
            agent: false,
          },
          (res) => {
            const bytes = [];
            res.on("data", (b) => bytes.push(b));
            res.on("end", () =>
              resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(bytes) }),
            );
          },
        );
        req.once("error", reject);
        req.end(body);
      });
    }
    // Tailscale Serve v1.104.7 rewrites Host on Unix socket upstreams.
    const serve = { host: "localhost", "x-forwarded-host": host, "x-forwarded-proto": "https" };
    assert.equal((await proxy("/")).status, 200);
    assert.equal((await proxy("/", serve)).status, 200);
    for (const headers of [
      { host: "localhost" },
      { ...serve, host: "other.example.invalid" },
      { ...serve, "x-forwarded-host": host.split(":")[0] },
      { ...serve, "x-forwarded-host": [host, host] },
      { ...serve, "x-forwarded-host": host + ",other.example.invalid" },
      { ...serve, "x-forwarded-proto": "http" },
      { ...serve, "x-forwarded-proto": "" },
      { ...serve, "tailscale-user-login": "wrong@example.invalid" },
      { ...serve, origin: "https://other.invalid" },
      { ...serve, "sec-fetch-site": "cross-site" },
      { host, "x-forwarded-host": "mismatch.invalid", "x-forwarded-proto": "https" },
      { "tailscale-user-login": "other@example.invalid" },
      { "tailscale-user-login": "" },
      { origin: "https://other.invalid" },
      { "sec-fetch-site": "cross-site" },
    ])
      assert.equal((await proxy("/", headers)).status, 403);
    const a = api;
    assert.equal((await proxy(a)).status, 401);
    assert.equal(
      (await proxy("/device/challenge", { "content-type": "application/json" }, "POST", "{}")).status,
      403,
    );
    await visit("/#projects/Studio");
    await button("Atlas assistant").click();
    await button("Set up voice").click();
    await p.getByLabel(/Allow paid live calls/).check();
    await p.getByLabel(/Share selected context/).check();
    await label("Private profile").fill("Host-only introduction");
    await button("Save preferences").click();
    await expect(button("Talk to Atlas")).toBeVisible();
    await button("Voice and privacy").click();
    await p.getByText("Your devices", { exact: true }).click();
    await expect(label("Device name")).toBeVisible();

    const mobile = await b.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    const errors = [];
    let auth = "";
    await mobile.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin) {
        errors.push("unexpected remote origin");
        return route.abort();
      }
      const h = await req.allHeaders();
      const headers = { ...serve };
      for (const k of ["content-type", "authorization", "origin", "sec-fetch-site", "sec-fetch-mode"])
        if (h[k]) headers[k] = h[k];
      if (headers.authorization) auth = headers.authorization;
      try {
        const r = await proxy(url.pathname + url.search, headers, req.method(), req.postDataBuffer());
        const { connection, date, "keep-alive": keep, "content-length": length, ...forward } = r.headers;
        await route.fulfill({ status: r.status, headers: forward, body: r.body });
      } catch {
        await route.abort().catch(() => {});
      }
    });
    const phone = await mobile.newPage();
    phone.setDefaultTimeout(11000);
    phone.on("pageerror", (e) => errors.push(e.message));
    const choose = (name) => phone.getByRole("button", { name, exact: true });
    const capture = async (name) => {
      if (process.env.ATLAS_QA_EVIDENCE)
        await phone.screenshot({
          path: join(process.env.ATLAS_QA_EVIDENCE, "assistant-devices", name + ".png"),
        });
    };
    await phone.goto(origin);
    await expect(choose("Connect this device")).toBeEnabled();
    await capture("connect");
    await choose("Connect this device").click();
    const code = phone.getByLabel("Pairing code");
    await expect(code).toBeVisible({ timeout: 11000 });
    const enter = async (name, models = false) => {
      await label("Device name").fill(name);
      await label("Code from this device").fill(await code.textContent());
      if (models) await p.getByLabel(/Allow configured text/).check();
      await button("Approve device").click();
      await expect(button("Revoke " + name)).toBeVisible();
      await choose("Check approval").click();
      if (models) await choose("More details").click();
      await expect(choose("Conversation")).toBeVisible();
    };
    await enter("Test phone");
    await expect(p.getByText("Waiting for a verified connection")).toBeVisible();
    await button("Refresh device activity").click();
    await expect(p.getByText(/^Last verified /)).toBeVisible();
    await expect(p.getByText("./atlas --companion-check", { exact: true })).toBeVisible();
    await expect(choose("Talk to Atlas")).toHaveCount(0);
    assert(auth.startsWith("Bearer "));
    const authenticated = { authorization: auth };
    const read = await proxy(a, authenticated);
    assert.equal(read.status, 200);
    assert.equal(
      (await proxy(a, { ...authenticated, "tailscale-user-login": "other@example.invalid" })).status,
      401,
    );
    assert(!read.body.toString().includes("Host-only introduction"));
    assert.equal(read.headers["cache-control"], "private, no-store");
    for (const path of [
      "/api/companies",
      a + "/devices",
      ep("portable"),
      ep("projects"),
      "/api/workspace/atlas/owner/assistant/" + crypto.randomUUID(),
    ])
      assert.equal((await proxy(path, authenticated)).status, 403);
    const attempt = async (path, payload) =>
      proxy(
        path,
        { ...authenticated, origin, "content-type": "application/json" },
        "POST",
        JSON.stringify(payload),
      );
    assert.equal((await attempt(a + "/call", { type: "force" })).status, 403);
    assert.equal(
      (
        await attempt(a, {
          revision: 1,
          id: crypto.randomUUID(),
          command: { type: "clear", confirm: "ERASE" },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await attempt(a, {
          revision: 1,
          id: crypto.randomUUID(),
          command: { type: "work", action: "approve", id: crypto.randomUUID(), digest: "0".repeat(64) },
        })
      ).status,
      403,
    );
    await phone.getByLabel("Current project", { exact: true }).selectOption(project);
    await phone.getByLabel("Message action").selectOption("decision");
    await phone.getByLabel("Message", { exact: true }).fill("Review after the pilot");
    await choose("Send message").click();
    await expect(phone.getByRole("log")).toContainText("Review after the pilot");
    await phone.getByLabel("Message", { exact: true }).fill("Make Studio a main project");
    await choose("Send message").click();
    const priority = phone.locator(".aa-focus-changes");
    await expect(priority).toContainText("1 to review");
    await expect(priority).toContainText("Review proposals on the host Dashboard");
    await expect(choose("Apply priority")).toHaveCount(0);
    await expect(choose("Discard change")).toHaveCount(0);
    await expect(priority.getByText("Main · high · In progress")).toBeVisible();
    await capture("paired-priority");
    await priority.locator("summary").first().click();
    await capture("decision");
    await choose("Voice and privacy").click();
    await phone.getByLabel(/Follow new visuals/).check();
    await choose("Conversation").click();
    await button("Conversation").click();
    await expect(p.getByRole("log")).toContainText("Review after the pilot");
    const pending = p.locator(".aa-focus-changes");
    await expect(pending).toContainText("1 to review");
    await pending.locator("summary").first().click();
    await button("Discard change").click();
    await button("Confirm discard").click();
    await expect(pending).toHaveCount(0);
    await expect(priority).toContainText("In Projects", { timeout: 19000 });
    await button("Visual library").click();
    await button("Draw latest roadmap").click();
    await expect(phone.locator(".aa-chart")).toContainText("Private launch", { timeout: 19000 });
    await capture("follow");
    const before = await get(api);
    const liveFollower = (page) => page.getByRole("button", { name: "Stop following" });
    const zoom = (page) => page.locator(".aa-visual output");
    await button("Present live").click();
    await expect(button("Start presenting")).toBeVisible();
    await expect(liveFollower(phone)).toContainText("Following");
    await button("Start presenting").click();
    await expect(button("Stop presenting")).toBeVisible();
    await expect(liveFollower(phone)).toContainText("Live view");
    await button("Zoom in").click();
    await p.locator(".aa-flow-step").first().click();
    await expect(zoom(phone)).toHaveText("150%");
    await expect(phone.locator(".aa-flow-step").first()).toHaveAttribute("aria-pressed", "true");
    assert.equal((await get(api)).revision, before.revision);
    await capture("presentation");
    await shot("presenting");
    await choose("Zoom in").click();
    await expect(liveFollower(phone)).toHaveCount(0);
    await expect(zoom(phone)).toHaveText("200%");
    await button("Zoom out").click();
    await button("Stop presenting").click();
    await expect(button("Present live")).toBeVisible();
    await expect(zoom(phone)).toHaveText("200%");
    assert.equal((await get(api)).revision, before.revision);
    assert.equal(await choose("Delete visual").count(), 0);
    await phone.setViewportSize({ width: 844, height: 390 });
    await expect(phone.locator(".aa-chart")).toBeInViewport();
    await capture("landscape");
    await phone.goto("about:blank");
    await p.goto("about:blank");
    await restart();
    assert.equal((await proxy(a, authenticated)).status, 401);
    await phone.goto(origin);
    await expect(choose("Conversation")).toBeVisible();
    assert.notEqual(auth, authenticated.authorization);
    await expect(phone.getByRole("log")).toContainText("Review after the pilot");
    await visit("/");
    await button("Atlas assistant").click();
    await button("More details").click();
    await button("Voice and privacy").click();
    await p.getByText("Your devices", { exact: true }).click();
    await button("Revoke Test phone").click();
    await expect(button("Revoke Test phone")).toHaveCount(0);
    if (await choose("Refresh briefing").isVisible())
      await choose("Refresh briefing")
        .click({ timeout: 2000 })
        .catch(() => {});
    await expect(choose("Connect this device")).toBeVisible();
    assert(!(await phone.locator("body").innerText()).includes("Review after the pilot"));
    await phone.setViewportSize({ width: 390, height: 844 });
    await choose("Connect this device").click();
    await expect(code).toBeVisible({ timeout: 11000 });
    await enter("Voice phone", true);
    await expect(choose("Talk to Atlas")).toBeVisible();
    await shot("device-list");
    await phone.evaluate(() => {
      window.mock = { stopped: 0 };
      Object.defineProperty(navigator, "mediaDevices", {
        value: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => window.mock.stopped++ }] }) },
      });
      window.RTCPeerConnection = class {
        createDataChannel() {
          return (window.mock.channel = { readyState: "open", send() {} });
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
          window.mock.channel.onmessage({
            data: JSON.stringify({ type: "session.started", session: { model: "gpt-live-1.1" } }),
          });
        }
      };
    });
    await phone.getByLabel("Current project", { exact: true }).selectOption(project);
    await choose("Visual library").click();
    await phone.locator(".aa-visual-item").first().click();
    await expect(zoom(phone)).toHaveText("100%");
    await p.getByLabel(/Follow new visuals/).check();
    await button("Conversation").click();
    await choose("Talk to Atlas").click();
    await expect(phone.locator(".aa-brand")).toContainText("Listening");
    const session = (await get(api)).call;
    assert(session);
    await choose("Present live").click();
    await choose("Start presenting").click();
    await expect(choose("Stop presenting")).toBeVisible();
    await choose("Zoom in").click();
    await expect(zoom(p)).toHaveText("150%");
    await expect(liveFollower(p)).toContainText("Live view");
    assert.equal((await get(api)).call, session);
    await expect(choose("End call")).toBeVisible();
    await capture("speaking");
    await shot("desktop-follow");
    await button("Voice and privacy").click();
    await p.getByText("Your devices", { exact: true }).click();
    await button("Revoke Voice phone").click();
    await expect.poll(async () => (await get(api)).call).toBe("");
    await expect(choose("Connect this device")).toBeVisible({ timeout: 20000 });
    assert.equal(await phone.evaluate(() => window.mock.stopped), 1);
    const after = await get(api);
    const signal = await get(api + "/wait/" + after.revision + "/" + after.callVersion + "/first");
    assert.equal(signal.screen.cursor, "idle");
    console.log(
      "PASS bidirectional live view over the private socket, zoom, focus, local takeover, no history churn and revocation during one simulated call.",
    );
    assert(!JSON.stringify(await get(api)).includes(auth));
    const disk = await readFile(join(root, "assistant-devices.json"), "utf8");
    assert.deepEqual(JSON.parse(disk).devices, []);
    assert.deepEqual(errors, []);
    await mobile.close();
    console.log(
      "Paired real browser keys over the private socket, verified device permissions, desktop and phone continuity, restart and live call revocation with simulated proxy, media and provider.",
    );
  },
  { env: { ATLAS_COMPANION: "1", NODE_OPTIONS: preload("assistant-live-fixture.mjs") } },
);
