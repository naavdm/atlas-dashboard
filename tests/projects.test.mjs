import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

// Use the shipped GitHub client with a fake transport. Tests never need network credentials.
const {outputFiles} = await build({entryPoints:["src/github.ts"],bundle:true,write:false,platform:"node",format:"esm"});
const {checkGithub} = await import("data:text/javascript;base64,"+Buffer.from(outputFiles[0].contents).toString("base64"));

test("public GitHub summaries only use fixed endpoints and allowlisted response fields",async () => {
  const calls = [];
  const result = await checkGithub({repository:"example/test-kit"},async (url,options) => {
    calls.push(url);
    assert.equal(options.redirect,"error");
    assert.equal(options.headers.Authorization,undefined);
    return Response.json(url.includes("/releases?") ? [{tag_name:"v2",prerelease:true,body:"unused"}] :
      {default_branch:"develop",pushed_at:null,owner:{login:"unused"}});
  });
  assert.deepEqual(calls,["https://api.github.com/repos/example/test-kit","https://api.github.com/repos/example/test-kit/releases?per_page=1"]);
  assert.deepEqual(result,{branch:"develop",pushed:null,release:"v2",prerelease:true});
});

test("bad slugs never leave Atlas and remote failures are readable",async () => {
  for (const repository of ["https://example.com","name/..","repo/a?x=1","name/a/b","name/%2e","name/"]) {
    await assert.rejects(checkGithub({repository},() => assert.fail()),{status:400});
  }
  for(const [code,status] of [[404,404],[403,429],[500,502]]) {
    await assert.rejects(checkGithub({repository:"org/lib"},async () => new Response(null,{status:code})),{status});
  }
});
