import { gitlabFixture } from "../tests/gitlab-fixture.mjs";
globalThis.fetch = gitlabFixture({ filter: "Launch" }).query;
