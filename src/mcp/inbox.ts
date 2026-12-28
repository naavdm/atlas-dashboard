// Optional, explicitly scoped companion. No direct access to an Atlas workspace,
// account credentials or the network. The agent cannot supply paths or channel IDs.
import { createHash, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  fsyncSync,
} from "node:fs";
import { z } from "zod";
import { agentFile } from "../integrations/agent";
import { inboxName, projectSnapshot, type ProjectSnapshot } from "../shared/agent-context";

const digest = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const maxFile = 4_000_000;
const maxSnapshot = 160_000;
type Feed = z.infer<typeof agentFile>;
type Task = Feed["tasks"][number];
type Report = Feed["reports"][number];
type Proposal =
  | { kind: "tasks"; data: Omit<Task, "project" | "id"> }
  | { kind: "progress"; data: Omit<Report, "project" | "observedAt"> };

function load(path: string, max: number) {
  const before = lstatSync(path, { throwIfNoEntry: false });
  if (!before) return;
  if (!before.isFile() || before.nlink !== 1 || before.size > max) throw Error();
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const actual = fstatSync(fd);
    if (
      !actual.isFile() ||
      actual.ino !== before.ino ||
      actual.dev !== before.dev ||
      actual.size !== before.size ||
      actual.nlink !== 1
    )
      throw Error();
    const bytes = Buffer.alloc(actual.size);
    let offset = 0;
    while (offset < bytes.length) {
      const size = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!size) throw Error();
      offset += size;
    }
    if (fstatSync(fd).size !== actual.size) throw Error();
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } finally {
    closeSync(fd);
  }
}

export function readProject(path: string) {
  if (!isAbsolute(path) || !path.toLowerCase().endsWith(".json") || path.includes("\0")) throw Error();
  if (process.platform === "win32" && (!/^[a-z]:[\\/]/i.test(path) || path.slice(2).includes(":")))
    throw Error();
  return projectSnapshot.parse(load(path, maxSnapshot));
}

export function openInbox(context: ProjectSnapshot) {
  const root = realpathSync(homedir());
  const dir = resolve(root, ".atlas-agents");
  const feed = inboxName(context.channel);
  const file = join(dir, feed + ".json");
  const contextId = digest(context);
  const agent = "MCP · " + context.project + " · " + context.channel.slice(0, 8);
  const status = "Proposals only";
  const project = context.project;
  function update(proposal?: Proposal) {
    mkdirSync(dir, { mode: 0o700, recursive: true });
    const info = lstatSync(dir);
    if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(dir) !== dir) throw Error();
    if (process.platform !== "win32" && (info.uid !== process.getuid!() || info.mode & 0o022)) throw Error();
    // An independent client can use the same snapshot. Fail closed if its write
    // is in progress. Never silently break another process's lock.
    const lock = file + ".lock";
    const handle = openSync(lock, "wx", 0o600);
    try {
      const previous = load(file, maxFile);
      const at = new Date().toISOString();
      const row = agentFile.parse(
        previous === undefined ? { version: 1, at, agent, status, mcpContext: contextId } : previous,
      );
      if (
        row.mcpContext !== contextId ||
        row.agent !== agent ||
        row.status !== status ||
        row.active !== null ||
        row.jobs.length ||
        row.usage.length ||
        row.tasks.some((t) => t.project !== project) ||
        row.reports.some((r) => r.project !== project)
      )
        throw Error();
      let duplicate = false;
      if (proposal?.kind === "tasks") {
        const id = digest(proposal.data);
        duplicate = row.tasks.some((t) => t.id === id);
        if (!duplicate) row.tasks.push({ ...proposal.data, project, id });
      } else if (proposal?.kind === "progress") {
        const next = { project, ...proposal.data };
        duplicate = row.reports.some(({ observedAt: _, ...value }) => digest(value) === digest(next));
        if (!duplicate) {
          const previousAt = row.reports.at(-1)?.observedAt;
          const observedAt =
            previousAt && previousAt >= at ? new Date(Date.parse(previousAt) + 1).toISOString() : at;
          row.reports.push({ ...next, observedAt });
        }
      }
      if (!duplicate && (proposal || previous === undefined)) {
        const serialized = JSON.stringify(agentFile.parse({ ...row, at }));
        if (Buffer.byteLength(serialized) > maxFile) throw Error();
        const temp = file + "." + randomUUID() + ".tmp";
        const out = openSync(temp, "wx", 0o600);
        try {
          try {
            writeFileSync(out, serialized, "utf8");
            fsyncSync(out);
          } finally {
            closeSync(out);
          }
          renameSync(temp, file);
        } catch (e) {
          try {
            unlinkSync(temp);
          } catch {}
          throw e;
        }
      }
      return { duplicate, feed };
    } finally {
      closeSync(handle);
      unlinkSync(lock);
    }
  }
  update();
  return update;
}
