import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { inspect } from "./chatgpt";
import type { ChatWatch } from "./contracts";
import { referenceFile, updateDate, type Reference, type ListCheck } from "./references";

// Only an owner-managed, bounded, regular file in this workspace. The browser
// and provider cannot choose its path. Reject replacement during a read.
async function readList(dir: string) {
  const path = join(dir, "assistant-chat-list.json");
  try {
    if ((await realpath(path)) !== resolve(path)) return "invalid";
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = await file.stat({ bigint: true });
      if (
        !before.isFile() ||
        Number(before.uid) !== process.getuid?.() ||
        before.nlink !== 1n ||
        (before.mode & 0o077n) !== 0n ||
        before.size < 1n ||
        before.size > 131072n
      )
        return "invalid";
      const bytes = Buffer.alloc(Number(before.size) + 1);
      const n = (await file.read(bytes, 0, bytes.length, 0)).bytesRead;
      const after = await file.stat({ bigint: true });
      if (n !== Number(before.size) || after.ctimeNs !== before.ctimeNs || after.nlink !== 1n)
        return "invalid";
      const parsed = referenceFile.parse(
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, n))),
      );
      if (parsed.observed < Date.now() - 86400000) return "expired";
      return parsed;
    } finally {
      await file.close();
    }
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "invalid";
  }
}

// Never add a link or create a verified watch from a file. An anchor only
// corroborates a known local account, it cannot authenticate the file's origin.
export async function refreshList(
  dir: string,
  home: string,
  workspace: string,
  refs: Reference[],
  active: ChatWatch[],
) {
  const work = refs.flatMap((r) => (r.retry?.list ? [{ r, owner: r.retry.owner, list: r.retry.list }] : []));
  if (!work.length) return;
  const anchors = active.filter((w) => work.some((x) => x.list.anchor === w.thread));
  const checked = Date.now();
  const record = (list: ListCheck, state: ListCheck["state"]) => {
    list.checked = checked;
    list.state = state;
  };
  for (const { list } of work) record(list, "account");
  if (!anchors.length) return;
  const data = await readList(dir);
  if (typeof data === "string") {
    for (const { list } of work) if (anchors.some((w) => w.thread === list.anchor)) record(list, data);
    return;
  }
  const rows = new Map(
    data.groups.flatMap((g) => g.chats.map((c) => [c.thread, { ...c, source: g.id }] as const)),
  );
  const valid = anchors.flatMap((w) => {
    const row = rows.get(w.thread);
    return row &&
      w.state === "matched" &&
      row.title === w.title &&
      // Project lists and the desktop catalogue can timestamp the same
      // exchange differently. The list must have been observed after the
      // local record. Its anchor date never replaces that record.
      data.observed >= w.updated &&
      (!w.source || w.source === row.source)
      ? [{ ...w, source: row.source }]
      : [];
  });
  if (!valid.length) return;
  const absent = new Set<string>();
  const bindings = await inspect(home, workspace, [...valid, ...work.map((x) => x.r)], absent);
  for (const { r, owner, list } of work) {
    const anchor = valid.find((w) => w.thread === list.anchor);
    const proof = bindings.get(list.anchor);
    if (
      !anchor ||
      !proof ||
      proof.owner !== owner ||
      proof.binding !== anchor.binding ||
      proof.updated < anchor.updated ||
      proof.updated > data.observed
    )
      continue;
    const candidate = rows.get(r.thread);
    // A conflicting, ambiguous or moved local record is never an absent row.
    if (
      !candidate ||
      candidate.source !== r.source ||
      candidate.title !== r.title ||
      (!absent.has(r.thread) && bindings.get(r.thread)?.owner !== owner)
    ) {
      record(list, "mismatch");
      continue;
    }
    if (
      data.observed < r.observed ||
      candidate.updated < r.updated ||
      (data.observed === r.observed && candidate.updated !== r.updated)
    ) {
      record(list, "older");
      continue;
    }
    updateDate(r, candidate.updated, data.observed);
    record(list, "matched");
  }
}
