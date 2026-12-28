import { inspectPage } from "./page.js";
const site = "https://chatgpt.com/*";
const target = (tab, identityOnly = false) => {
  try {
    const url = new URL(tab.url);
    const thread = url.pathname.match(
      /^(?:\/g\/[a-zA-Z0-9_-]+)?\/c\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/?$/,
    )?.[1];
    const title = (tab.title || "")
      .replace(/^ChatGPT\s*[-–·]\s*/i, "")
      .replace(/\s*[-–·]\s*ChatGPT$/i, "")
      .trim();
    if (
      !tab.incognito &&
      thread &&
      url.origin === "https://chatgpt.com" &&
      !url.username &&
      !url.password &&
      (identityOnly || (title.length && title.length <= 180 && !/[\p{Cc}\p{Cf}<>]/u.test(title)))
    )
      return { thread, title };
  } catch {}
};
const current = async () => target((await chrome.tabs.query({ currentWindow: true, active: true }))[0]);
let port,
  workspace = "",
  ready,
  attached = new Set();
const grants = async () => (await chrome.storage.local.get("grants")).grants || {};
const authorized = async () => await chrome.permissions.contains({ origins: [site] });
const post = (obj) => {
  if (port && workspace) port.postMessage(obj);
};
async function announce() {
  const list = Object.values(await grants())
    .filter((t) => t.workspace === workspace)
    .map(({ workspace, ...rest }) => rest);
  post({ type: "register", list });
}
const working = new Set();
const retry = new Set();
const attempts = new Map();
async function hint(t) {
  if (t && workspace && t.workspace === workspace && attached.has(t.grant)) {
    if (working.has(t.grant)) retry.add(t.grant);
    else post({ type: "hint", grant: t.grant });
  }
}
async function run(msg, source) {
  const { id, grant, prompt, base, job } = msg;
  let result;
  if (working.has(grant)) {
    if (!prompt) retry.add(grant);
    return source.postMessage({ type: "result", id });
  }
  working.add(grant);
  try {
    const t = Object.values(await grants()).find((g) => g.grant === grant && g.workspace === workspace);
    if (!t || !attached.has(grant) || !(await authorized()) || (prompt && !t.write)) throw Error();
    const tabs = async () =>
      (await chrome.tabs.query({ url: site })).filter((tab) => target(tab, true)?.thread === t.thread);
    let opened = await tabs();
    if (!opened.length && msg.open) {
      await chrome.tabs.create({ url: "https://chatgpt.com/c/" + t.thread, active: false });
      for (let i = 0; i < 35; i++) {
        await new Promise((r) => setTimeout(r, 250));
        opened = await tabs();
        if (opened.length === 1 && opened[0].status === "complete" && target(opened[0])?.title === t.title)
          break;
      }
    }
    if (opened.length !== 1 || target(opened[0])?.title !== t.title) throw Error();
    const tabId = opened[0].id;
    if (prompt) {
      if (!job || !base || prompt.length > 3000) throw Error();
      const key = "attempt:" + job;
      if ((await chrome.storage.local.get(key))[key]) throw Error();
      await chrome.storage.local.set({ [key]: true });
      attempts.set(job, { source, tabId, grant, thread: t.thread });
    }
    if (source !== port || !attached.has(grant) || (await tabs()).length !== 1) throw Error();
    const rows = await chrome.scripting.executeScript({
      target: { tabId },
      func: inspectPage,
      args: [t, prompt ? { prompt, base, job } : {}],
    });
    const after = await tabs();
    if (
      after.length !== 1 ||
      after[0].id !== tabId ||
      target(after[0])?.title !== t.title ||
      rows.length !== 1 ||
      (await grants())[t.thread]?.grant !== grant
    )
      throw Error();
    result = rows[0].result;
  } catch {
    /* Withhold page errors, page text and account state. A send failure is ambiguous. */
  } finally {
    if (job) attempts.delete(job);
    working.delete(grant);
    if (source === port) source.postMessage({ type: "result", id, ...(result ? { result } : {}) });
    if (retry.delete(grant) && attached.has(grant)) post({ type: "hint", grant });
  }
}
async function clearObservers() {
  const tabs = await chrome.tabs.query({ url: site });
  const allowed = await grants();
  for (const tab of tabs) {
    const t = allowed[target(tab)?.thread];
    if (t && !attached.has(t.grant))
      await chrome.scripting
        .executeScript({ target: { tabId: tab.id }, func: () => globalThis.__atlasWatch?.() })
        .catch(() => {});
  }
}
function detach(source, reconnect) {
  if (!source || source !== port) return;
  workspace = "";
  port = undefined;
  ready = undefined;
  attached.clear();
  source.disconnect();
  void clearObservers().catch(() => {});
  if (reconnect)
    void grants().then((list) => {
      if (Object.keys(list).length && !port) chrome.alarms.create("reconnect", { delayInMinutes: 1 });
    });
}
function connect() {
  if (ready) return ready;
  ready = new Promise((resolve, reject) => {
    const source = chrome.runtime.connectNative("local.atlas.chatgpt");
    port = source;
    const timer = setTimeout(() => {
      if (source === port && !workspace) detach(source, true);
      reject(Error());
    }, 4500);
    source.onMessage.addListener(async (m) => {
      if (source !== port) return;
      if (m.type === "welcome") {
        clearTimeout(timer);
        workspace = m.workspace;
        await announce();
        resolve(workspace);
      } else if (m.type === "attached") {
        const previous = attached;
        attached = new Set(m.grants);
        if ([...previous].some((grant) => !attached.has(grant))) void clearObservers();
        if (!m.grants.some((grant) => !previous.has(grant))) return;
        const saved = await grants();
        const tabs = await chrome.tabs.query({ url: site });
        for (const tab of tabs) {
          const g = saved[target(tab)?.thread];
          if (g && !previous.has(g.grant)) void hint(g);
        }
      } else if (m.type === "request" && workspace) void run(m, source);
    });
    source.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      clearTimeout(timer);
      detach(source, true);
      reject(Error());
    });
  });
  return ready;
}
async function restart() {
  if (!port && (await authorized()) && Object.keys(await grants()).length) await connect().catch(() => {});
}
chrome.runtime.onStartup.addListener(restart);
chrome.runtime.onInstalled.addListener(restart);
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "reconnect") void restart();
});
chrome.tabs.onUpdated.addListener(async (id, change, tab) => {
  if (change.status !== "complete" && !change.title && !change.url) return;
  const t = target(tab);
  if (t) await hint((await grants())[t.thread]);
});
chrome.permissions.onRemoved.addListener(async (perms) => {
  if (perms.origins?.includes(site)) {
    await chrome.storage.local.remove("grants");
    detach(port, false);
  }
});
let updating = Promise.resolve();
async function popup(m) {
  const t = await current(),
    list = await grants();
  if (m.action === "inspect") return { target: t, linked: !!list[t?.thread], write: list[t?.thread]?.write };
  if (m.action === "disconnect") {
    await chrome.storage.local.remove("grants");
    detach(port, false);
    return {};
  }
  if (!t || t.thread !== m.expected?.thread || t.title !== m.expected?.title) throw Error();
  if (m.action === "offer") {
    const scope = await connect();
    if (!(await authorized()) || list[t.thread] || Object.keys(list).length >= 64) throw Error();
    list[t.thread] = { ...t, workspace: scope, grant: crypto.randomUUID(), write: m.write === true };
  } else if (m.action === "forget") delete list[t.thread];
  else throw Error();
  await chrome.storage.local.set({ grants: list });
  if (Object.keys(list).length) await announce();
  else detach(port, false);
  return {};
}
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (m.type === "popup" && sender.url === chrome.runtime.getURL("popup.html")) {
    updating = updating
      .then(() => popup(m))
      .then(
        (data) => reply({ ok: true, ...data }),
        () =>
          reply({
            ok: false,
            error:
              "Check the Dashboard, browser registration and current chat. Reopen this panel to try again.",
          }),
      );
    return true;
  }
  if (m.type === "commit" && sender.frameId === 0 && sender.tab) {
    const attempt = attempts.get(m.job);
    if (
      !attempt ||
      attempt.source !== port ||
      !attached.has(attempt.grant) ||
      attempt.grant !== m.grant ||
      sender.tab.id !== attempt.tabId ||
      target(sender.tab)?.thread !== attempt.thread
    ) {
      reply(false);
      return;
    }
    attempts.delete(m.job);
    void Promise.all([grants(), chrome.tabs.query({ url: site })]).then(
      ([list, tabs]) => {
        const same = tabs.filter((t) => target(t, true)?.thread === attempt.thread);
        reply(
          port === attempt.source &&
            attached.has(attempt.grant) &&
            list[attempt.thread]?.grant === attempt.grant &&
            list[attempt.thread].write &&
            same.length === 1 &&
            same[0].id === attempt.tabId,
        );
      },
      () => reply(false),
    );
    return true;
  }
  if (m.type === "changed" && sender.frameId === 0 && sender.tab) {
    const t = target(sender.tab);
    if (t)
      void grants().then((list) => {
        if (list[t.thread]?.grant === m.grant) void hint(list[t.thread]);
      });
  }
});
