import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { gitlabFixture } from "../tests/gitlab-fixture.mjs";

const lab = gitlabFixture();
const out = Response.json.bind(Response);
const date = "2024-02-20T14:08:00Z";

// All provider reads terminate here. Count every attempt, including a rejected one.
globalThis.fetch = async (raw, options = {}) => {
  appendFileSync(process.env.ATLAS_FIXTURE_READS, "read\n");
  const u = new URL(raw);
  assert.equal(options.method, "GET");
  assert.equal(options.body, undefined);
  assert.equal(options.redirect, "error");
  assert(!new Headers(options.headers).has("authorization"));
  if (u.origin === "https://gitlab.com") return lab.query(raw, options);
  if (u.origin === "https://api.bitbucket.org") {
    const prefix = "/2.0/repositories/team/client";
    if (u.pathname === prefix)
      return out({ full_name: "team/client", name: "client", mainbranch: { name: "main" } });
    if (u.pathname === prefix + "/pullrequests") return new Response(null, { status: 403 });
    if (u.pathname === prefix + "/commits")
      return out({ values: [{ hash: "b".repeat(40), date, message: "Update assets" }] });
  }
  if (u.origin === "https://api.github.com") {
    const prefix = "/repos/team/core";
    assert.ok(u.pathname.toLowerCase().startsWith(prefix));
    const alternate = u.pathname.slice(0, prefix.length) !== prefix;
    const route = u.pathname.slice(prefix.length);
    const target = "team/core";
    const issue = {
      id: 1001,
      number: 1,
      title: "Ship keyboard shortcuts",
      html_url: "https://github.com/" + target + "/issues/1",
    };
    if (!route) return out({ full_name: target, name: "core", default_branch: "main", stargazers_count: 0 });
    if (route === "/issues")
      return out(
        alternate
          ? [
              {
                ...issue,
                id: 1004,
                number: 4,
                title: "Alternate issue",
                html_url: "https://github.com/" + target + "/issues/4",
              },
            ]
          : [
              issue,
              {
                id: 1002,
                number: 2,
                title: "Review scrolling",
                pull_request: {},
                html_url: "https://github.com/" + target + "/pull/2",
              },
            ],
      );
    if (route === "/actions/runs")
      return out({
        workflow_runs: alternate
          ? []
          : [
              { id: 301, name: "Unit", status: "completed", conclusion: "success", head_branch: "main" },
              { id: 302, name: "Web", status: "completed", conclusion: "failure", head_branch: "main" },
              { id: 303, name: "Android", status: "in_progress", head_branch: "feature" },
            ],
      });
    if (route === "/milestones") return out([]);
    if (route === "/releases")
      return out(alternate ? [] : [{ id: 12, tag_name: "v1.2", published_at: date }]);
    if (route === "/commits")
      return out(alternate ? [] : [{ sha: "a".repeat(40), commit: { committer: { date } } }]);
  }
  throw new Error("Unexpected request to the repository fixture");
};
