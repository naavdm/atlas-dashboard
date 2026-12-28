import { createHash } from "node:crypto";
import { LocalError, digest } from "../files";
import type { BrowserChat, Observation } from "./browser-types";
import { head } from "./browser-types";
import type { Job } from "./contracts";
import { safe } from "./context";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
export const notConnected = () =>
  new LocalError(409, "Verify this browser chat and read its latest reply before continuing.");
export const browserDigest = (j: Pick<Job, "project" | "prompt" | "browser">) => {
  const b = j.browser!;
  return digest([
    j.project,
    b.grant,
    b.thread,
    b.title,
    b.base.user,
    b.base.reply,
    b.base.userHash,
    b.base.replyHash,
    j.prompt,
  ]);
};
export function browserDraft(chat: BrowserChat, prompt: string) {
  if (!chat.write || !chat.head || !chat.head.reply || chat.state !== "idle") throw notConnected();
  if (
    prompt.length > 3000 ||
    /^[!/]|[\p{Cf}\u0000-\u0009\u000B-\u001F]/u.test(prompt) ||
    safe(prompt) !== prompt
  )
    throw new LocalError(400, "Review this message. Use plain text up to 3,000 characters.");
  const browser = { thread: chat.thread, grant: chat.grant, title: chat.title, base: chat.head };
  return { browser, digest: browserDigest({ project: chat.project, prompt, browser }) };
}
export function event(j: Job, note: string) {
  j.events = [...j.events, new Date().toISOString() + " · " + note].slice(-32);
}
export function recordBrowser(chat: BrowserChat, result?: Observation, job?: Job) {
  chat.checked = Date.now();
  delete chat.output;
  delete chat.head;
  delete chat.truncated;
  chat.state = "unavailable";
  if (result) {
    const { user, reply, userHash, replyHash, output } = result;
    chat.head = head.parse({ user, reply, userHash, replyHash });
    chat.state = result.state;
    if (result.state === "idle") {
      if (!reply || !output.trim() || (!result.truncated && sha(output) !== replyHash))
        chat.state = "unknown";
      else if (
        safe(output) !== output ||
        /<\/?(?:analysis|reasoning|thinking|scratchpad|think)\b|\b(?:api[ _-]?key|password|access[ _-]?token|authorization|client[ _-]?secret|secret|bearer)\s*[:=]?\s+\S+/i.test(
          output,
        )
      )
        chat.state = "withheld";
      else {
        chat.output = output;
        chat.truncated = result.truncated;
      }
    }
  }
  if (!job?.browser) return;
  const receipt = job.browser;
  const matched =
    result &&
    result.user !== receipt.base.user &&
    result.priorUser === receipt.base.user &&
    result.priorReply === receipt.base.reply &&
    result.userHash === sha(job.prompt) &&
    (!receipt.turn || result.user === receipt.turn);
  const previous = job.status;
  if (!result || !matched) {
    job.status = "uncertain";
    if (previous !== "uncertain")
      event(job, "No matching turn confirmed. Verify the original chat before doing anything else.");
    return;
  }
  if (!receipt.turn) {
    receipt.turn = result.user;
    event(job, "Exact prompt observed immediately after the reviewed turn.");
  }
  if (chat.state === "idle" && chat.output && result.reply !== receipt.base.reply) {
    receipt.answer = result.reply;
    receipt.partial = chat.truncated;
    job.output = chat.output;
    job.status = "completed";
    event(
      job,
      chat.truncated
        ? "Matched a visible reply. Open the source for the full text."
        : "Matched the visible reply for this exact user turn.",
    );
  } else if (chat.state === "generating") {
    job.status = "running";
    if (previous !== "running") event(job, "ChatGPT shows generation in progress.");
  } else {
    job.status = "uncertain";
    if (previous !== "uncertain")
      event(
        job,
        chat.state === "withheld"
          ? "Reply withheld by the privacy filter. Check ChatGPT."
          : "Waiting for a verifiable reply. Do not send again.",
      );
  }
}
