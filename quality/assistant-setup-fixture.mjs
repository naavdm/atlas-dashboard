// The isolated Dashboard may contact only this test's local model fixture.
const request = globalThis.fetch;
globalThis.fetch = (url, options) => {
  if (
    url !== "http://127.0.0.1:" + process.env.ATLAS_TEST_PORT + "/v1/chat/completions" ||
    options.method !== "POST" ||
    options.redirect !== "error"
  )
    throw Error("Unexpected destination");
  return request(url, options);
};
