import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { VoiceConnection, voiceHealth } = await moduleAt("src/assistant/connection.ts");
const { delegations } = await moduleAt("src/assistant/voice.ts");

const settle = () => new Promise((r) => setImmediate(r));
const reply = { remaining: 60 };
function setup(answers = []) {
  const requests = [],
    states = [],
    ended = [];
  const timers = new Map();
  let time = 0;
  const schedule = (delay, fn) => {
    const key = Symbol();
    timers.set(key, { at: time + delay, fn });
    return () => timers.delete(key);
  };
  const clock = { now: () => time, after: schedule };
  const link = new VoiceConnection(
    {
      check: async (signal, activity) => {
        requests.push({ time, signal, activity });
        return answers.length ? answers.shift() : reply;
      },
      show: (status, remaining) => states.push({ status, remaining, time }),
      end: (why) => ended.push(why),
    },
    clock,
  );
  async function advance(ms) {
    await settle();
    const target = time + ms;
    for (;;) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > target) break;
      timers.delete(next[0]);
      time = next[1].at;
      next[1].fn();
      await settle();
    }
    time = target;
  }
  link.begin();
  return {
    link,
    requests,
    states,
    ended,
    advance,
    sleep: (n) => {
      time += n;
    },
    timers,
  };
}
test("a single missed check recovers the existing lease and never replays speech activity", async () => {
  const { link, requests, states, ended, advance, timers } = setup([reply, "retry", reply]);
  await settle();
  link.activity();
  await advance(5000);
  assert.equal(link.status, "recovering");
  assert(!link.usable());
  link.activity();
  await advance(999);
  assert(!link.usable());
  await advance(1);
  assert(link.usable());
  await advance(5000);
  assert.deepEqual(
    requests.map((r) => [r.time, r.activity]),
    [
      [0, false],
      [5000, true],
      [6000, false],
      [11000, false],
    ],
  );
  assert.deepEqual(
    states.map((s) => s.status),
    ["live", "recovering", "live", "live"],
  );
  link.close();
  assert.equal(timers.size + ended.length, 0);
});
test("bounded retries leave room for the host's abandonment guard", async () => {
  const { link, requests, ended, advance, timers } = setup([reply, ...Array(9).fill("retry")]);
  await advance(20999);
  assert.deepEqual(
    requests.map((r) => r.time),
    [0, 5000, 6000, 8000, 12000, 16000, 20000],
  );
  assert.equal(ended.length, 0);
  await advance(1);
  assert.equal(ended.length, 1);
  link.hold("offline", false);
  await advance(70000);
  assert(!link.usable());
  assert.equal(ended.length, 1);
  assert.equal(timers.size, 0);
});
test("a delayed successful reply cannot overrule loss of the audio connection or a manual hangup", async () => {
  let finish, late;
  const hold = new Promise((r) => {
      finish = r;
    }),
    cancel = new Promise((r) => {
      late = r;
    });
  const { link, requests, states, advance, timers } = setup([hold, cancel]);
  link.hold("transport", true);
  assert(requests[0].signal.aborted);
  link.hold("offline", true);
  link.hold("transport", false);
  finish(reply);
  await advance(1300);
  assert(!link.usable());
  assert.equal(requests.length, 1);
  link.hold("offline", false);
  assert.equal(requests.length, 2);
  assert(!link.usable());
  link.close();
  late(reply);
  await advance(60000);
  assert(requests[1].signal.aborted);
  assert(!states.some((d) => d.status === "live"));
  assert.equal(timers.size, 0);
});
test("stalled host checks abort promptly and stale acknowledgements cannot unmute", async () => {
  let finish;
  const { link, requests, advance, ended } = setup([
    new Promise((r) => {
      finish = r;
    }),
    "retry",
    reply,
  ]);
  await advance(4000);
  assert(!link.usable());
  assert(requests[0].signal.aborted);
  await advance(1000);
  finish(reply);
  await settle();
  assert(!link.usable());
  await advance(2000);
  assert(link.usable());
  assert.deepEqual(
    requests.map((r) => r.time),
    [0, 5000, 7000],
  );
  assert(!ended.length);
  link.close();
});
test("repeated loss reports and partial recovery cannot move the deadline", async () => {
  const { link, ended, advance, requests } = setup();
  await advance(100);
  link.hold("transport", true);
  await advance(10000);
  link.hold("transport", true);
  link.hold("offline", true);
  link.hold("transport", false);
  await advance(7999);
  assert.equal(ended.length, 0);
  await advance(1);
  link.hold("offline", false);
  assert.equal(ended.length, 1);
  assert.equal(requests.length, 1);
});
test("a hidden call has a shorter deadline even after network status changes", async () => {
  const { link, advance, ended } = setup();
  await advance(500);
  link.hold("background", true);
  await advance(13000);
  link.hold("offline", true);
  assert.equal(link.status, "background");
  link.hold("background", false);
  assert.equal(link.status, "recovering");
  await advance(2000);
  assert.equal(ended.length, 1);
});
test("device sleep cannot restore an expired session or process activity before the timer resumes", async () => {
  const { link, sleep, ended, requests, timers } = setup();
  await settle();
  sleep(30000);
  link.activity();
  assert(!link.usable());
  assert.equal(ended.length, 1);
  assert.equal(requests.length, 1);
  assert.equal(timers.size, 0);
});
test("late replies after the remaining silence or call allowance never restore audio", async () => {
  const { link, ended, advance } = setup([{ remaining: 6 }, "retry", reply]);
  await advance(5100);
  assert(!link.usable());
  await advance(900);
  assert.equal(ended.length, 1);
  assert(!link.usable());
});
test("session refusal fails closed immediately, while only transient errors are eligible for another check", async () => {
  const { link, requests, advance, ended } = setup(["ended"]);
  await advance(5000);
  assert.equal(requests.length, 1);
  assert.equal(ended.length, 1);
  assert(!link.usable());
  for (const status of [401, 403, 404, 409, 422, 500])
    assert.equal(await voiceHealth(() => Response.json({}, { status })), "ended");
  for (const status of [408, 502, 503, 504])
    assert.equal(await voiceHealth(() => Response.json({}, { status })), "retry");
  for (const remaining of [0, null, "60", 61, -1, 3.8])
    assert.equal(await voiceHealth(() => Response.json({ remaining })), "ended");
  assert.equal(await voiceHealth(() => Promise.reject(new TypeError("fetch failed"))), "retry");
  assert.equal(await voiceHealth(() => Promise.reject(Error("Connection changed."))), "ended");
  assert.equal(await voiceHealth(() => new Response("<html>sign in</html>")), "ended");
  assert.deepEqual(await voiceHealth(() => Response.json({ remaining: 16 })), { remaining: 16 });
});
test("an interrupted tool batch cannot replay work or speak a stale result after reconnecting", async () => {
  let complete;
  const calls = [],
    sent = [];
  const received = delegations(
    (packet) => sent.push(packet),
    async (name) => {
      calls.push(name);
      return new Promise((r) => {
        complete = r;
      });
    },
  );
  const event = (type, name) =>
    received({
      type: "response.event",
      delegation_id: "work",
      event: { type, item: name && { type: "function_call", name, arguments: "{}", call_id: name } },
    });
  const send = async () => {
    await event("response.created");
    await event("response.output_item.done", "first");
    await event("response.output_item.done", "second");
    return event("response.completed");
  };
  const initial = send();
  await settle();
  assert(received.busy());
  received.interrupt();
  complete("late result");
  await initial;
  await send();
  assert.deepEqual(calls, ["first"]);
  assert(!received.busy());
  assert.deepEqual(sent, []);
  await event("response.created");
  await event("response.output_item.done", "third");
  received.interrupt();
  await event("response.completed");
  assert(!received.busy());
  assert.deepEqual(calls, ["first"]);
});
