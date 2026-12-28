// Test-only reader responses. No provider connections leave the process.
import assert from "node:assert/strict";
let driveReads = 0;
globalThis.fetch = async (url, options) => {
  assert.equal(options.headers.Authorization, "Bearer isolated-drive-check");
  assert.equal(options.body, undefined);
  assert.equal(options.redirect, "error");
  if (url === "https://api.dropboxapi.com/2/users/get_space_usage") {
    assert.equal(options.method, "POST");
    return Response.json({
      used: 500000000,
      allocation: { ".tag": "team", used: 280000000000, allocated: 500000000000 },
    });
  }
  assert.equal(options.method, "GET");
  if (url === "https://graph.microsoft.com/v1.0/drives/b!datatest?$select=quota") {
    if (++driveReads === 2) return new Response(null, { status: 503 });
    return Response.json({
      quota: { used: driveReads === 1 ? 1500000000 : 2500000000, total: 5000000000, deleted: 5300 },
    });
  }
  assert.equal(url, "https://www.googleapis.com/drive/v3/about?fields=storageQuota");
  return Response.json({
    storageQuota: { usage: "4000000000", usageInDrive: "1000000000", usageInDriveTrash: "25000" },
  });
};
