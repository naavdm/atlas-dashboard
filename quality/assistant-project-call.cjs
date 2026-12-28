// Run from the built Atlas source root. Never use a personal profile here.
// The test owns both endpoints. It never uses the physical microphone.
const { resolve, join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { sample, events } = require("./assistant-codex-sample.cjs");
const bin = resolve("dist/server.mjs");
const { run, assert, expect, scratch } = require("./harness.cjs");
const env = { ATLAS_USER_HOME: scratch };
const { appendFile, writeFile, readFile, rename } = require("node:fs/promises");
const { chromium } = require("@playwright/test");
const preloader = "--import=" + pathToFileURL(join(__dirname, "assistant-project-provider.mjs")).href;
env.NODE_OPTIONS = preloader;
const offlineMode = (process.env.ATLAS_QA_BROWSER || "chromium") === "chromium";
run(
  async ({ p, companyId, post, get, ep, root, stop, start, visit, button }) => {
    const remote = await chromium.launch({ args: ["--allow-loopback-in-peer-connection"] });
    try {
      const peer = await remote.newPage();
      await peer.setContent("<button>Start local fixture</button>");
      await peer.evaluate(() => {
        document.querySelector("button").onclick = () => {
          const h = (window.testRTC = { outputs: [], states: [], events: [], ac: new AudioContext() });
          h.ac.resume();
          h.silence = () => {
            const context = h.ac;
            const dest = context.createMediaStreamDestination(),
              source = context.createConstantSource();
            source.offset.value = 0;
            source.connect(dest);
            source.start();
            h.outputs.push({ dest, source });
            return dest.stream;
          };
        };
      });
      await peer.locator("button").click();
      const project = {
        name: "Studio",
        repository: "",
        cover: null,
        color: "iris",
        release: "Beta",
        target: null,
        milestones: [{ title: "Check navigation", done: false }],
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

      await writeFile(
        join(root, "assistant-providers.json"),
        JSON.stringify({
          ATLAS_ASSISTANT_WORKSPACE: companyId,
          WORKSPACE_ATLAS_REALTIME_API_KEY: "fixture-only",
        }),
        { mode: 0o600 },
      );
      await stop();
      env.ATLAS_CODEX_LINKS = "1";
      await start(bin);
      let studioChat, libraryChat;
      const id = data.projects[0].id;
      const second = await post(ep("projects"), {
        requestId: crypto.randomUUID(),
        expectedRevision: 1,
        previous: null,
        action: "saveProject",
        project: { ...project, name: "Library" },
      });
      const other = second.projects.find((l) => l.name === "Library").id;
      studioChat = await sample(scratch, id, "Launch notes", "Badge approved.");
      libraryChat = await sample(scratch, other, "Research", "Index prepared.");
      await sample(scratch, id, "Private chat", "Excluded material.");
      const review = await post(api + "/codex/links", {
        type: "verify",
        revision: (await get(api)).revision,
        links: [
          { ...studioChat.link, name: "Studio" },
          { ...libraryChat.link, name: "Library" },
        ],
      });
      assert.deepEqual(review.matched, [studioChat.link.thread, libraryChat.link.thread]);
      const saved = await post(api + "/codex/links", { type: "save", ticket: review.ticket });
      assert.equal(saved.count, 2);
      await stop();
      env.ATLAS_CODEX_LINKS = "0";
      await start(bin);
      const snapshot = await get(api);
      assert.equal(snapshot.config.setup.codexLinks.mode, "closed");
      assert(!snapshot.settings.readCodex && !snapshot.settings.shareCodex);
      assert.deepEqual(snapshot.config.destinations, []);

      const file = (name) => join(scratch, "local-" + name);
      await p.addInitScript(() => {
        window.testRTC = { requests: 0 };
        const h = window.testRTC;
        h.outputs = [];
        h.silence = () => {
          const context = h.ac;
          const dest = context.createMediaStreamDestination(),
            source = context.createConstantSource();
          source.offset.value = 0;
          source.connect(dest);
          source.start();
          h.outputs.push({ dest, source });
          return dest.stream;
        };
        const Native = window.Audio;
        window.Audio = class extends Native {
          constructor(...a) {
            super(...a);
            h.audio = this;
          }
        };
        const mic = {
          getUserMedia: async () => {
            if (++h.requests !== 1) throw Error("Unexpected access");
            h.ac = new AudioContext();
            await h.ac.resume();
            h.send = h.silence();
            h.track = h.send.getAudioTracks()[0];
            return h.send;
          },
        };
        Object.defineProperty(navigator, "mediaDevices", { value: mic });
        h.mediaStubbed = navigator.mediaDevices.getUserMedia === mic.getUserMedia;
      });
      await visit("/#projects/Studio");
      await button("Atlas assistant").click();
      await button("Set up voice").click();
      for (const text of ["Allow paid live calls", "Share selected context", "Save private call"])
        await p.getByLabel(new RegExp(text)).check();
      await p.getByLabel(/Check linked Codex chats locally/).check();
      await p.getByLabel(/Share saved reply excerpts/).check();
      await button("Save preferences").click();
      const seen = [];
      p.on("request", (r) => {
        if (r.url().endsWith(api + "/call")) seen.push(r.postDataJSON().type);
      });
      assert(await p.evaluate(() => window.testRTC?.mediaStubbed === true));
      if (!(await p.evaluate(() => typeof window.RTCPeerConnection === "function")))
        throw Error("Native transport unavailable in this engine");
      await button("Talk to Atlas").click();
      const load = (name) => readFile(file(name), "utf8").catch(() => "");
      console.log(
        "Browser transport present",
        await p.evaluate(() => typeof window.RTCPeerConnection === "function"),
      );
      await expect.poll(() => load("offer"), { timeout: 8000 }).toContain("m=audio");
      const answer = await peer.evaluate(
        async (offer) => {
          const h = window.testRTC;
          const peer = (h.peer = new RTCPeerConnection({ iceServers: [] }));
          h.invoke = (name, id, args) => {
            const event = (type, item) =>
              h.emit({ type: "response.event", delegation_id: id, event: { type, item } });
            event("response.created");
            event("response.output_item.done", {
              type: "function_call",
              name,
              call_id: id,
              arguments: JSON.stringify(args),
            });
            event("response.completed");
          };
          peer.onconnectionstatechange = () => h.states.push(peer.connectionState);
          peer.ontrack = (e) => (h.received = e.track);
          peer.ondatachannel = (e) => {
            const wire = (h.wire = e.channel);
            h.emit = (data) => wire.send(JSON.stringify(data));
            wire.onmessage = (e) => h.events.push(JSON.parse(e.data));
            const start = () => h.emit({ type: "session.started", session: { model: "gpt-live-1.1" } });
            if (wire.readyState === "open") start();
            else wire.onopen = start;
          };
          // Only destinations on this host. Browser ICE addresses remain concealed.
          const strip = (s) =>
            s
              .split("\r\n")
              .filter((l) => !l.startsWith("a=candidate:") && !l.startsWith("a=end-of-candidates"))
              .join("\r\n");
          await peer.setRemoteDescription({ type: "offer", sdp: strip(offer) });
          const silence = h.silence();
          peer.addTrack(silence.getAudioTracks()[0], silence);
          await peer.setLocalDescription(await peer.createAnswer());
          if (peer.iceGatheringState !== "complete")
            await new Promise((resolve) => {
              peer.onicegatheringstatechange = () => {
                if (peer.iceGatheringState === "complete") resolve();
              };
              setTimeout(resolve, 2400);
            });
          const lines = peer.localDescription.sdp.split("\r\n");
          const clean = [];
          for (let line of lines) {
            if (line.startsWith("a=candidate:")) {
              let parts = line.split(" ");
              if (parts[2].toLowerCase() !== "udp" || parts[7] !== "host" || parts[4].includes(":")) continue;
              parts[4] = "127.0.0.1";
              line = parts.join(" ");
            }
            if (/^c=IN IP/.test(line)) line = "c=IN IP4 127.0.0.1";
            clean.push(line);
          }
          return clean.join("\r\n");
        },
        await load("offer"),
      );
      const destinations = answer.split("\r\n").filter((l) => l.startsWith("a=candidate:"));
      assert(destinations.length > 0 && destinations.every((l) => l.split(" ")[4] === "127.0.0.1"));
      console.log("Only loopback UDP destinations.", destinations.length);
      await writeFile(file("answer.tmp"), answer, { mode: 0o600, flag: "wx" });
      await rename(file("answer.tmp"), file("answer"));
      const status = async () => ({
        ...(await peer.evaluate(async () => {
          const h = window.testRTC;
          const stats = [...(await h.peer.getStats()).values()];
          return {
            packets: stats
              .filter((x) => ["outbound-rtp", "inbound-rtp"].includes(x.type))
              .map((x) => [x.type, x.packetsSent || x.packetsReceived || 0]),
            state: h.peer.connectionState,
            history: h.states,
            channel: h.wire?.readyState,
            received: h.received?.readyState,
            outputs: h.events.length,
            inbound: stats.some((s) => s.type === "inbound-rtp" && s.packetsReceived > 0),
            outbound: stats.some((s) => s.type === "outbound-rtp" && s.packetsSent > 0),
          };
        })),
        ...(await p.evaluate(() => {
          const h = window.testRTC;
          return {
            requests: h.requests,
            audio: h.audio?.srcObject?.getAudioTracks()?.[0]?.readyState,
            silent: h.audio?.muted,
            active: h.track?.enabled,
            input: h.track?.readyState,
          };
        })),
      });
      try {
        await expect.poll(status, { timeout: 9100 }).toMatchObject({
          state: "connected",
          channel: "open",
          audio: "live",
          received: "live",
          requests: 1,
          inbound: true,
          outbound: true,
        });
        await expect(p.locator(".aa-brand")).toContainText("Listening");
        const first = await status();
        const sum = (r) => r.packets.reduce((n, x) => n + x[1], 0);
        assert(sum(first) > 1);
        console.log("Native browser data channel and silent audio packets confirmed in both directions.");
        await peer.evaluate(() => {
          const h = window.testRTC;
          h.emit({ type: "session.input_transcript.delta", delta: "Show my roadmap." });
          h.invoke("present", "show-1", { project: "Studio" });
        });
        await expect(p.locator(".aa-chart")).toContainText("Check navigation");
        await expect.poll(status).toMatchObject({ outputs: 2 });
        assert.equal(
          await p.evaluate((url) => fetch(url, { cache: "no-store" }).then((r) => r.status), api),
          200,
        );
        if (offlineMode) {
          await p.context().setOffline(true);
          assert.equal(
            await p.evaluate(
              async (url) =>
                fetch(url, { cache: "no-store" }).then(
                  () => true,
                  () => false,
                ),
              api,
            ),
            false,
          );
          console.log("The browser lost HTTP access to the Dashboard.");
        } else {
          await p.evaluate(() => window.dispatchEvent(new Event("offline")));
          console.log("Dispatched simulated offline and online events.");
        }
        await expect(p.locator(".aa-recovery")).toContainText("Microphone muted");
        assert.deepEqual([(await status()).active, (await status()).silent], [false, true]);
        await peer.evaluate(() => window.testRTC.invoke("present", "never-execute", { project: "Studio" }));
        await p.waitForTimeout(360);
        await expect
          .poll(async () =>
            peer.evaluate(async () => {
              const stats = [...(await window.testRTC.peer.getStats()).values()];
              return stats.some(
                (s) => s.type === "data-channel" && s.messagesReceived >= 2 && s.messagesSent >= 8,
              );
            }),
          )
          .toBe(true);
        if (offlineMode) await p.context().setOffline(false);
        else await p.evaluate(() => window.dispatchEvent(new Event("online")));
        await expect(p.locator(".aa-brand")).toContainText("Listening");
        await expect
          .poll(status)
          .toMatchObject({ active: true, silent: false, outputs: 2, state: "connected", requests: 1 });
        await peer.evaluate(() => {
          const h = window.testRTC;
          h.invoke("catch_up", "ask-2", { project: "Studio" });
          h.emit({ type: "session.output_transcript.delta", delta: "Time to review navigation." });
        });
        await expect.poll(status).toMatchObject({ outputs: 4 });
        const actions = await peer.evaluate(() =>
          window.testRTC.events
            .filter((e) => e.item?.call_id)
            .map((e) => [
              e.item.call_id,
              JSON.parse(e.item.output)?.activeProjects === 1,
              !!e.item.output?.includes("error"),
            ]),
        );
        assert.deepEqual(
          actions.map((a) => a[0]),
          ["show-1", "ask-2"],
        );
        assert(actions[1][1]);
        assert(!actions.some((a) => a[2]));
        const brief = async (name, callID, expected) => {
          const before = (await status()).outputs;
          await peer.evaluate(
            ([project, id]) => window.testRTC.invoke("brief", id, { project }),
            [name, callID],
          );
          await expect.poll(status).toMatchObject({ outputs: before + 2 });
          const data = await peer.evaluate(
            (id) => JSON.parse(window.testRTC.events.find((e) => e.item?.call_id === id).item.output),
            callID,
          );
          assert.equal(data.codex.linked, 1);
          assert.equal(data.codex.unconfirmed, 0);
          assert.equal(data.codex.recent[0].excerpt, expected);
          assert.deepEqual(data.codex.recent[0].tools, ["Command · completed"]);
          assert.deepEqual(data.destinations, []);
          assert.doesNotMatch(
            JSON.stringify(data),
            /private command|unrelated hidden text|Excluded material|private result/i,
          );
          assert(!JSON.stringify(data).includes(studioChat.link.cwd));
          // The first brief should keep the active roadmap open. The
          // latest reply must still be there when we return to the chat.
          if (callID === "studio-3") {
            await expect(p.locator(".aa-chart")).toContainText("Check navigation");
            await button("Back to conversation").click();
          }
          await expect(p.getByRole("region", { name: "Saved Codex replies" })).toContainText(expected);
          await expect(
            p.getByRole("region", { name: "Saved Codex replies" }).locator("a").first(),
          ).toHaveAttribute(
            "href",
            "codex://threads/" + (name === "Studio" ? studioChat : libraryChat).link.thread,
          );
        };
        await brief("Studio", "studio-3", "Badge approved.");
        await brief("Library", "library-4", "Index prepared.");
        await appendFile(studioChat.log, events(studioChat.link.thread, "Second review ready.", 1735690510));
        await brief("Studio", "studio-5", "Second review ready.");
        await appendFile(studioChat.log, events(studioChat.link.thread, "Third review ready.", 1735690660));
        await brief("Studio", "studio-6", "Third review ready.");
        assert.equal(seen.filter((t) => t === "codex").length, 4);
        assert.equal((await get(api)).jobs.length, 0);
        console.log(
          "Four verified live lookups across two projects, fresh reply, scoped source links, no queue or dispatch.",
        );
        // A positive packet counter alone cannot prove resumption. Require
        // both directions to advance again after the second successful tool.
        const resumed = await status();
        const flowing = (a, b) =>
          ["inbound-rtp", "outbound-rtp"].every((k) => {
            const read = (x) => x.packets.find((r) => r[0] === k)?.[1];
            return read(b) > read(a);
          });
        await expect.poll(async () => flowing(resumed, await status())).toBe(true);
        const after = await status();
        assert(flowing(resumed, after));
        console.log("Audio packets after the new lookup", resumed.packets, after.packets);
        console.log("Packets before and after the interruption", first.packets, after.packets);
        assert.equal(after.history.filter((x) => x === "connected").length, 1);
        assert.equal((await get(api)).visuals.length, 1);
        // The simulated provider writes its marker before returning HTTP 204.
        // Confirm that the Dashboard also acknowledged closing and saving this call.
        const receipt = p.waitForResponse(
          (r) => r.url().endsWith(api + "/call") && r.request().postDataJSON().type === "end",
        );
        await button("End call").click();
        const ended = await receipt;
        assert.equal(ended.status(), 200);
        assert.equal((await ended.json()).ended, true);
        console.log("Dashboard acknowledged hangup.");
        await expect.poll(() => load("ended")).toBe("1");
        await expect.poll(async () => (await get(api)).call).toBe("");
        const result = await get(api);
        assert.equal(result.usage.calls, 1);
        assert.equal(result.lines.filter((l) => l.text === "Show my roadmap.").length, 1);
        assert.equal(result.lines.filter((l) => l.text === "Time to review navigation.").length, 1);
        assert.equal(seen.filter((t) => t === "start").length, 1);
        assert.equal(seen.filter((t) => t === "end").length, 1);
        assert.equal((await status()).input, "ended");
        assert.equal((await status()).requests, 1);
        console.log(
          "Local browser peers, live audio packets from silence, roadmap, mute, ignored interrupted request, catch-up, both transcript lines, single start and end passed.",
        );
      } catch (e) {
        console.log(await status(), seen);
        throw e;
      } finally {
        await peer.evaluate(async () => {
          window.testRTC.peer.close();
          await window.testRTC.ac.close();
        });
      }
    } finally {
      await remote.close();
    }
  },
  { initialServer: bin, env },
);
