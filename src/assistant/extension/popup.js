const el = (id) => document.getElementById(id);
let expected;
async function request(action) {
  const r = await chrome.runtime.sendMessage({ type: "popup", action, expected, write: el("allow").checked });
  if (!r?.ok) throw Error(r?.error || "Reopen this panel and check the connection.");
  return r;
}
async function status() {
  const info = await request("inspect");
  expected = info.target;
  el("detail").textContent = expected
    ? expected.title + " · " + expected.thread.slice(-8)
    : "Open an existing ChatGPT chat first.";
  el("pair").disabled = !expected || info.linked;
  el("forget").hidden = !info.linked;
  el("allow").disabled = !expected || info.linked;
  el("allow").checked = !!info.write;
  if (info.linked)
    el("result").textContent =
      "Offered. In the host Dashboard, choose a project and open Agent work → Browser chats.";
}
const fail = (e) => (el("result").textContent = e.message);
el("pair").onclick = async () => {
  el("pair").disabled = true;
  try {
    if (!(await chrome.permissions.request({ origins: ["https://chatgpt.com/*"] })))
      throw Error("Access to chatgpt.com was declined.");
    await request("offer");
    await status();
  } catch (e) {
    el("pair").disabled = false;
    fail(e);
  }
};
for (const id of ["forget", "disconnect"])
  el(id).onclick = async () => {
    try {
      await request(id);
      el("result").textContent = "Access removed here. Check any outstanding receipts in Atlas.";
      await status();
    } catch (e) {
      fail(e);
    }
  };
status().catch(fail);
