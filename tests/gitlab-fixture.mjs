// In-memory provider for Node and the isolated browser harness. No requests
// leave this mock. The sentinel should never appear in dashboard responses.
import assert from "node:assert/strict";
export const hidden = "gitlab-private-fixture-value";
export function gitlabFixture(state = {}) {
  const calls = [];
  const query = async (raw, options = {}) => {
    const url = new URL(raw);
    const params = url.searchParams;
    assert.equal(url.origin, "https://gitlab.com");
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(options.body, undefined);
    assert.equal(raw.includes(hidden), false);
    assert.equal(new Headers(options.headers).get("PRIVATE-TOKEN"), state.private ? hidden : null);
    const path = "/api/v4/projects/";
    const id = state.id ?? 874221;
    const target = state.path ?? "team/app";
    const route = path + encodeURIComponent(target);
    const project = state.verified === false ? route : path + id;
    const endpoint = url.pathname;
    const reject = (status) =>
      new Response(hidden, { status, headers: status === 429 ? { "Retry-After": "1200" } : {} });
    if (endpoint === route) {
      calls.push("project");
      if (state.failure) return reject(state.failure);
      return Response.json({ id, path_with_namespace: state.actualPath ?? target, name: hidden });
    }
    const meta = { project_id: state.owner ?? id, description: hidden };
    if (endpoint === project + "/issues" && !params.has("milestone")) {
      calls.push("issues");
      assert.equal(params.get("state"), "opened");
      assert.equal(params.get("per_page"), "50");
      if (state.issuesDenied) return reject(403);
      return Response.json([{ ...meta, title: "Examine release docs", id: 7001, iid: 18 }]);
    }
    if (endpoint === project + "/merge_requests") {
      calls.push("reviews");
      assert.equal(params.get("state"), "opened");
      assert.equal(params.get("per_page"), "25");
      if (state.reviewsDenied) return reject(404);
      return Response.json([
        { ...meta, title: "Review update", id: 7002, iid: 9, target_project_id: state.reviewOwner ?? id },
      ]);
    }
    if (endpoint === project + "/repository/commits") {
      calls.push("commits");
      assert.equal(params.get("per_page"), "8");
      if (state.commitsDenied) return reject(403);
      return Response.json([
        {
          id: "ab12".repeat(10),
          title: hidden,
          author_email: hidden,
          message: hidden,
          committed_date: "2026-03-01T22:45:00-03:00",
          created_at: "2026-03-01",
        },
      ]);
    }
    assert.equal(endpoint, project + "/issues");
    assert.equal(params.get("milestone"), state.filter ?? "Any");
    assert.equal(params.get("scope"), "all");
    assert.equal(params.get("issue_type"), "issue");
    assert.equal(params.get("order_by"), "created_at");
    assert.equal(params.get("sort"), "desc");
    assert.equal(params.get("per_page"), "100");
    const page = Number(params.get("page"));
    assert(Number.isInteger(page) && page >= 1 && page <= 5);
    calls.push("proof:" + page);
    if (state.historyDenied) return reject(state.historyDenied);
    const count = state.total ?? 4;
    const pages = Math.ceil(count / 100);
    const link = (part, at) => {
      const row = new URL(url);
      row.searchParams.set("id", String(id));
      row.searchParams.set("state", "all");
      row.searchParams.set("with_labels_details", "false");
      row.searchParams.set("page", String(at));
      return "<" + row.href + '>; rel="' + part + '"';
    };
    const headers = {
      "x-page": String(page),
      "x-total": String(count),
      "x-total-pages": String(pages),
      "x-per-page": "100",
      "x-next-page": page < pages ? String(page + 1) : "",
      ...(count
        ? {
            link: [
              page < pages && link("next", page + 1),
              page > 1 && link("prev", page - 1),
              link("first", 1),
              link("last", pages),
            ]
              .filter(Boolean)
              .join(", "),
          }
        : {}),
    };
    let rows = [];
    for (let k = (page - 1) * 100; k < Math.min(page * 100, count); k++) {
      const group = state.groups && k % 2;
      const milestone = {
        id: (state.milestone ?? 521012) + (group ? 1 : 0),
        iid: 4,
        title: state.title ?? "Launch",
        ...(group ? { group_id: 35, project_id: null } : { project_id: id }),
        description: hidden,
      };
      rows.push({
        ...meta,
        milestone,
        id: 891203 + k,
        iid: k + 1,
        title: hidden,
        issue_type: "issue",
        created_at: new Date(Date.UTC(2026, 2, 1) - k * 1000).toISOString(),
        state: k < (state.closed ?? 3) ? "closed" : "opened",
      });
    }
    state.mutate?.({ rows, headers, page });
    return Response.json(rows, { headers });
  };
  return { calls, query };
}
