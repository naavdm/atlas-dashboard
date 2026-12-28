import test from "node:test";
import { randomUUID as uuid } from "node:crypto";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";

const secret = "private_read_token";
const trelloKey = "private_application_key";
const config = (source, target) => ({ id: uuid(), label: "Work", source, target, enabled: true, minutes: 5 });
const last = (r) => r.sources.at(-1);
async function use(t, fn) {
  const { send, restart } = await isolated(t);
  const old = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert(!url.includes(secret) && !url.includes(trelloKey));
    assert.equal(options.redirect, "error");
    return fn(new URL(url), options);
  };
  t.after(() => {
    globalThis.fetch = old;
  });
  const call = async (cmd, status) => {
    const data = await send("connections", cmd, status);
    assert(!JSON.stringify(data).includes(secret) && !JSON.stringify(data).includes(trelloKey));
    return data;
  };
  return { call, restart, send };
}
test("Trello reads only open cards. Credentials are confined to the header and forgotten on restart", async (t) => {
  const c = config("trello", "BoardV11");
  const { call, restart } = await use(t, (url, opts) => {
    assert.equal(url.origin, "https://api.trello.com");
    assert.equal(
      opts.headers.Authorization,
      'OAuth oauth_consumer_key="' + trelloKey + '", oauth_token="' + secret + '"',
    );
    assert.equal(opts.method, "GET");
    if (url.pathname.endsWith("/lists")) return Response.json([{ id: "a", name: "Design" }]);
    return Response.json([
      { name: "task", id: "a", due: "2026-03-05T13:00:00Z", idList: "a" },
      { name: "Done", id: "b", dueComplete: true },
      { name: "Archived", id: "c", closed: true },
    ]);
  });
  const cmd = { action: "connect", config: c, token: trelloKey + ":" + secret };
  await call({ ...cmd, token: 'bad:invalid"' }, 400);
  const result = last(await call(cmd));
  assert.equal(result.error, null);
  assert.equal(result.data.items.length, 1);
  assert.equal(result.data.items[0].project, "Design");
  assert.equal(result.data.items[0].due, "2026-03-05");
  await restart();
  assert.equal(last(await call()).auth, "needed");
  assert.equal(last(await call(cmd)).auth, "session");
});
test("Jira uses a fixed assigned search and opaque nextPageToken, omits completed work and does not display rejected tokens", async (t) => {
  const c = config("jira", uuid());
  let error = 0;
  const { call } = await use(t, (url, opts) => {
    assert.equal(opts.headers.Authorization, "Bearer " + secret);
    assert.equal(url.pathname, "/ex/jira/" + c.target + "/rest/api/3/search/jql");
    assert.equal(url.origin, "https://api.atlassian.com");
    assert.equal(opts.method, "GET");
    assert.match(url.searchParams.get("jql"), /assignee = currentUser/);
    if (error) return new Response(secret, { status: error });
    const second = url.searchParams.get("nextPageToken");
    if (second) assert.equal(second, "&secret=+");
    return Response.json({
      isLast: !!second,
      nextPageToken: second ? undefined : "&secret=+",
      issues: [
        {
          id: second ? "2" : "1",
          key: "D-2",
          fields: {
            summary: "Request",
            duedate: "2026-05-01",
            project: { name: "App" },
            status: { name: "Next" },
          },
        },
        { id: "done", fields: { summary: "Another", status: { statusCategory: { key: "done" } } } },
      ],
    });
  });
  const cmd = { action: "connect", config: c, token: secret };
  const result = last(await call(cmd));
  assert.equal(result.error, null);
  assert.equal(result.data.items.length, 2);
  assert.notEqual(result.data.items[0].key, result.data.items[1].key);
  error = 403;
  assert.match(last(await call(cmd)).error, /denied/);
  error = 0;
  assert.equal(last(await call(cmd)).error, null);
});
test("Notion query has only data source, size and cursor. A field change forces a new check, errors on mismatch", async (t) => {
  const c = config("notion", uuid());
  const { call } = await use(t, (url, opts) => {
    assert.equal(opts.method, "POST");
    assert.equal(opts.headers.Authorization, "Bearer " + secret);
    assert.equal(url.href, "https://api.notion.com/v1/data_sources/" + c.target + "/query");
    assert.equal(opts.headers["Notion-Version"], "2026-12-01");
    const q = JSON.parse(opts.body);
    assert(Object.keys(q).every((k) => ["page_size", "start_cursor"].includes(k)));
    if (q.start_cursor) assert.equal(q.start_cursor, "opaque+");
    const done = !!q.start_cursor;
    return Response.json({
      has_more: !done,
      next_cursor: "opaque+",
      results: [
        {
          object: "page",
          id: done ? "x" : "y",
          properties: {
            Headline: { type: "title", title: [{ plain_text: done ? "Finished" : "In progress" }] },
            Complete: { type: "checkbox", checkbox: done },
            Date: { type: "date", date: { start: "2026-12-12" } },
            Private: { type: "rich_text", rich_text: [{ plain_text: secret }] },
          },
        },
        { object: "page", archived: true },
      ],
    });
  });
  const cmd = { action: "connect", config: c, token: secret };
  const result = last(await call(cmd));
  assert.equal(result.error, null);
  assert.equal(result.data.items.length, 2);
  assert.equal(result.data.items[0].due, null);
  const mapped = { ...c, dateField: "Date", doneField: "Complete" };
  const first = last(await call({ action: "edit", config: mapped }));
  assert.equal(first.data.items.length, 1);
  assert.equal(first.data.items[0].due, "2026-12-12");
  assert.equal(first.data.items[0].key, result.data.items[0].key);
  const bad = last(await call({ action: "edit", config: { ...mapped, doneField: "Wrong" } }));
  assert.match(bad.error, /property/);
  assert.equal(bad.data, null);
});
test("Bitbucket reads default branch, pull requests and commit summaries, and handles partial access", async (t) => {
  const c = config("bitbucket", "demo/my-project");
  let partial = false;
  const { call } = await use(t, (url, opts) => {
    assert.equal(url.origin, "https://api.bitbucket.org");
    assert.equal(opts.method, "GET");
    assert.equal(opts.headers.Authorization, undefined);
    if (url.pathname.endsWith("/pullrequests")) {
      if (partial) return new Response("denied", { status: 403 });
      return Response.json({
        values: [{ id: 2, title: "Review", destination: { branch: { name: "main" } } }],
      });
    }
    if (url.pathname.endsWith("/commits"))
      return Response.json({ values: [{ hash: "1234567", message: "Change\n" + secret }] });
    return Response.json({ name: "my-project", full_name: "demo/my-project", mainbranch: { name: "main" } });
  });
  const cmd = { action: "connect", config: c };
  const r = last(await call(cmd));
  assert.equal(r.error, null);
  assert.deepEqual(
    r.data.items.map((i) => i.kind),
    ["status", "review", "commit"],
  );
  partial = true;
  const result = last(await call(cmd));
  assert(result.data.warnings[0].includes("Pull requests"));
  assert.equal(result.data.items.length, 2);
  await call({ ...cmd, config: config("bitbucket", "owner/../.git") }, 400);
});
test("an expired session shows Reconnect and forgets its token. A new login can refresh again", async (t) => {
  const c = config("todoist", "");
  let expired = true,
    calls = 0;
  const { call } = await use(t, () => {
    calls++;
    return expired ? new Response(secret, { status: 401 }) : Response.json({ results: [] });
  });
  const cmd = { action: "connect", config: c, token: secret };
  const result = last(await call(cmd));
  assert.equal(result.auth, "needed");
  const count = calls;
  await call({ action: "refresh", id: c.id, force: false });
  assert.equal(calls, count);
  expired = false;
  const fresh = last(await call(cmd));
  assert.equal(fresh.error, null);
  assert.equal(fresh.auth, "session");
});
