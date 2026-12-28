// Runs in the extension's isolated world, only for one linked conversation.
// No cookies, account APIs, hidden transcripts or page-provided commands.
export async function inspectPage(target, action) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const hash = async (text) =>
    Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), (x) =>
      x.toString(16).padStart(2, "0"),
    ).join("");
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const visible = (e) =>
    e instanceof HTMLElement &&
    !!e.getClientRects().length &&
    !e.closest(
      "[hidden],[aria-hidden=true],details,[inert],[data-message-role=reasoning],[data-testid*=reasoning]",
    ) &&
    getComputedStyle(e).visibility === "visible" &&
    getComputedStyle(e).display !== "none";
  const all = (selector, root = document) => Array.from(root.querySelectorAll(selector)).filter(visible);
  const title = () =>
    document.title
      .replace(/^ChatGPT\s*[-–·]\s*/i, "")
      .replace(/\s*[-–·]\s*ChatGPT$/i, "")
      .trim();
  const exact = () =>
    location.origin === "https://chatgpt.com" &&
    location.pathname.match(/^(?:\/g\/[a-zA-Z0-9_-]+)?\/c\/([a-f0-9-]+)\/?$/)?.[1] === target.thread &&
    title() === target.title;
  const valid = async () => {
    const { grants } = await chrome.storage.local.get("grants");
    return (
      exact() &&
      grants?.[target.thread]?.grant === target.grant &&
      (!action.prompt || grants[target.thread].write)
    );
  };
  const one = (a) => (a.length === 1 ? a[0] : undefined);
  const composer = () =>
    one(
      all("#prompt-textarea,#mobile-composer-prompt").filter(
        (e) => (e.isContentEditable || e.tagName === "TEXTAREA") && !e.disabled,
      ),
    );
  const text = (e) => (e.tagName === "TEXTAREA" ? e.value : e.innerText).replace(/\r\n/g, "\n");
  const id = (e) => e?.closest("[data-message-id]")?.getAttribute("data-message-id") || "";
  function current() {
    if (
      !exact() ||
      !composer() ||
      all("button,a").some((e) => /^(Log in|Sign up)( for free)?$/i.test(e.textContent.trim()))
    )
      throw Error();
    const messages = all('[data-message-author-role="user"],[data-message-author-role="assistant"]');
    const user = messages.findLastIndex((e) => e.dataset.messageAuthorRole === "user");
    if (user < 0 || messages.length > user + 2) throw Error();
    const last = messages[user],
      reply = messages[user + 1];
    const body = one(all(".whitespace-pre-wrap,[data-message-content]", last));
    const answer = reply && one(all(".markdown,[data-message-content]", reply));
    const busy = all("button").some(
      (e) =>
        e.dataset.testid === "stop-button" ||
        /^(Stop generating|Stop response|Stop streaming)$/i.test(e.getAttribute("aria-label") || ""),
    );
    if (!body || !uuid.test(id(last)) || messages.filter((e) => id(e) === id(last)).length !== 1)
      throw Error();
    const priorUser = id(messages[user - 2]),
      priorReply = id(messages[user - 1]);
    if (
      (priorUser && messages[user - 2]?.dataset.messageAuthorRole !== "user") ||
      (priorReply && messages[user - 1]?.dataset.messageAuthorRole !== "assistant")
    )
      throw Error();
    const ready =
      !busy &&
      answer &&
      uuid.test(id(reply)) &&
      messages.filter((e) => id(e) === id(reply)).length === 1 &&
      answer.innerText.trim() &&
      !answer.querySelector(
        "details,[data-message-role=reasoning],[data-testid*=reasoning],[aria-hidden=true],[hidden]",
      );
    return {
      user: id(last),
      text: text(body),
      priorUser,
      priorReply,
      reply: ready ? id(reply) : "",
      output: ready ? text(answer) : "",
      state: busy ? "generating" : ready ? "idle" : "unknown",
    };
  }
  const observed = async () => {
    const s = current();
    if (s.state === "idle") {
      await wait(300);
      if (JSON.stringify(s) !== JSON.stringify(current())) throw Error();
    }
    const { text: message, output, ...rest } = s;
    const [userHash, replyHash] = await Promise.all([hash(message), hash(output)]);
    if (!(await valid()) || JSON.stringify(s) !== JSON.stringify(current())) throw Error();
    return { ...rest, userHash, replyHash, output: output.slice(0, 8000), truncated: output.length > 8000 };
  };
  if (!(await valid())) throw Error();
  if (globalThis.__atlasWatch) globalThis.__atlasWatch();
  let timer = 0,
    stopped = false,
    previous = "";
  const observer = new MutationObserver(() => {
    if (!exact()) {
      detach();
      return;
    }
    if (timer) return;
    timer = setTimeout(() => {
      timer = 0;
      try {
        const s = current(),
          fingerprint = JSON.stringify([s.user, s.reply, s.state, s.state === "idle" ? s.output : ""]);
        if (previous !== fingerprint && !stopped) {
          previous = fingerprint;
          void chrome.runtime.sendMessage({ type: "changed", grant: target.grant }).catch(() => {
            previous = "";
          });
        }
      } catch {
        /* Navigation and partial layouts are never evidence of a reply. */
      }
    }, 600);
  });
  function revoked(changes, area) {
    if (
      area === "local" &&
      changes.grants &&
      changes.grants.newValue?.[target.thread]?.grant !== target.grant
    )
      detach();
  }
  function detach() {
    stopped = true;
    clearTimeout(timer);
    observer.disconnect();
    chrome.storage.onChanged.removeListener(revoked);
  }
  chrome.storage.onChanged.addListener(revoked);
  globalThis.__atlasWatch = detach;
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["aria-label", "data-testid", "data-message-id"],
  });
  const snap = await observed();
  previous = JSON.stringify([snap.user, snap.reply, snap.state, current().output]);
  if (!action.prompt) return snap;
  if (
    snap.state !== "idle" ||
    snap.user !== action.base.user ||
    snap.reply !== action.base.reply ||
    snap.replyHash !== action.base.replyHash ||
    snap.userHash !== action.base.userHash
  )
    throw Error();
  const stamp = JSON.stringify(current());
  const input = composer();
  const clean = () =>
    !all(
      '[data-testid*="attachment"],[data-testid*="file-preview"],[data-testid="remove-file"],[data-testid="composer-file"]',
    ).length && !Array.from(document.querySelectorAll('input[type="file"]')).some((i) => i.files?.length);
  // A blank rich text paragraph may have a layout newline. Reject actual text,
  // non-editable mentions, attachments and chips, even those invisible in innerText.
  const empty = (e) =>
    e.tagName === "TEXTAREA" ? !e.value : !e.textContent && !e.querySelector(":not(p,br)");
  if (!input || !empty(input) || !clean() || !(await valid()) || composer() !== input || !empty(input))
    throw Error();
  if (stopped || stamp !== JSON.stringify(current())) throw Error();
  if (input.tagName === "TEXTAREA") {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(input, action.prompt);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  } else {
    input.focus();
    if (!document.execCommand("insertText", false, action.prompt)) throw Error();
  }
  await wait(130);
  const send = () =>
    one(
      all('button[data-testid="send-button"]').filter(
        (e) => !e.disabled && e.getAttribute("aria-disabled") !== "true",
      ),
    );
  if (
    !(await valid()) ||
    !(await chrome.runtime.sendMessage({ type: "commit", grant: target.grant, job: action.job })) ||
    stopped ||
    input !== composer() ||
    JSON.stringify(current()) !== stamp ||
    text(input) !== action.prompt ||
    !clean() ||
    !send()
  )
    throw Error();
  send().click();
  // Only a new, exactly matched user turn can become a receipt. Never retry a click.
  for (let i = 0; i < 36; i++) {
    await wait(180);
    if (!exact()) throw Error();
    try {
      if (current().user !== snap.user) return await observed();
    } catch {}
  }
  throw Error();
}
