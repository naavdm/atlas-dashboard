import { spawn, execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { CodexLink, Job } from "./contracts";
import { desktopHome } from "./codex";

const queued = z.strictObject({
  id: z.uuid(),
  clientUserMessageId: z.uuid(),
  input: z.tuple([
    z.strictObject({
      type: z.literal("text"),
      text: z.string().min(1).max(24000),
      text_elements: z.array(z.unknown()).max(0).optional(),
    }),
  ]),
  responsesapiClientMetadata: z.record(z.string(), z.string()).nullable().optional(),
});
export type Operation = "approve" | "check" | "stop";
export type Receipt = { state: "queued"; id: string } | { state: "missing" | "removed" | "blocked" };
export type Desktop = {
  use: (home: string, link: CodexLink, job: Job, action: Operation, signal: AbortSignal) => Promise<Receipt>;
  open: (home: string, thread: string, signal: AbortSignal) => Promise<void>;
};

// This child only exchanges local queue messages. No API credentials, GUI environment,
// host sockets, thread creation, agent execution or permission approvals.
export async function desktopQueue(
  home: string,
  link: CodexLink,
  job: Job,
  action: Operation,
  signal: AbortSignal,
  helper = fileURLToPath(new URL("../atlas-codex-queue.py", import.meta.url)),
): Promise<Receipt> {
  const receipt = job.codex;
  if (
    !receipt ||
    receipt.thread !== link.thread ||
    job.project !== link.project ||
    !z.uuid().safeParse(job.id).success
  )
    throw Error();
  signal.throwIfAborted();
  const dir = desktopHome(home);
  const child = spawn("/usr/bin/python3", ["-I", helper], {
    detached: true,
    cwd: dir,
    stdio: ["pipe", "pipe", "ignore"],
    env: { HOME: home, PATH: "/usr/bin:/bin", CODEX_HOME: dir },
  });
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let sequence = 0,
    buffer = "",
    bytes = 0,
    failed = false;
  const exited = new Promise<void>((resolve) => child.once("close", () => resolve()));
  const kill = (kind: NodeJS.Signals) => {
    if (child.pid)
      try {
        process.kill(-child.pid, kind);
      } catch {
        /* Only our child group. */
      }
  };
  const fail = () => {
    if (failed) return;
    failed = true;
    for (const item of pending.values())
      item.reject(Error("Connector queue acknowledgement is unavailable. Do not resend."));
    pending.clear();
    if (child.exitCode === null && child.signalCode === null) kill("SIGTERM");
  };
  signal.addEventListener("abort", fail, { once: true });
  const timer = setTimeout(fail, 20_000);
  child.once("error", fail);
  child.once("exit", fail);
  child.stdout.on("error", fail);
  child.stdin.on("error", fail);
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    bytes += Buffer.byteLength(chunk);
    if (bytes > 1_000_000) {
      fail();
      return;
    }
    buffer += chunk;
    while (buffer.includes("\n")) {
      const end = buffer.indexOf("\n"),
        line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (!line.trim()) continue;
      let message: any;
      try {
        message = JSON.parse(line);
      } catch {
        fail();
        return;
      }
      if (
        !message ||
        typeof message !== "object" ||
        Array.isArray(message) ||
        (message.method && message.id !== undefined)
      ) {
        fail();
        return;
      }
      const item = pending.get(message.id);
      if (!item) continue;
      pending.delete(message.id);
      if (message.error || !Object.hasOwn(message, "result"))
        item.reject(Error("The connector queue operation is unconfirmed."));
      else item.resolve(message.result);
    }
  });
  function request(method: string, params: object): Promise<any> {
    if (failed || signal.aborted) return Promise.reject(Error("Connector queue session ended."));
    if (
      ![
        "initialize",
        "thread/read",
        "thread/turns/list",
        "thread/queue/list",
        "thread/queue/add",
        "thread/queue/delete",
      ].includes(method) ||
      (method !== "initialize" && (params as { threadId?: string }).threadId !== link.thread)
    )
      throw Error("Only this registered connector's queue is authorized.");
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    });
  }
  async function close() {
    clearTimeout(timer);
    signal.removeEventListener("abort", fail);
    child.stdin.end();
    const hardStop = setTimeout(() => kill("SIGKILL"), 1500);
    try {
      await exited;
    } finally {
      clearTimeout(hardStop);
    }
  }
  try {
    await request("initialize", {
      clientInfo: { name: "atlas_dashboard_queue", title: "Atlas Dashboard", version: "0.1.0" },
      capabilities: { experimentalApi: true },
    });
    child.stdin.write('{"method":"initialized","params":{}}\n');
    const threadId = link.thread;
    const { thread } = await request("thread/read", { threadId, includeTurns: false });
    if (
      thread?.id !== threadId ||
      thread.name !== link.title ||
      thread.cwd !== link.cwd ||
      thread.ephemeral !== false ||
      thread.parentThreadId ||
      thread.attachedToThreadId
    )
      throw Error();
    const list = async () => {
      const reply = await request("thread/queue/list", { threadId, limit: 20 });
      if (reply?.nextCursor !== null) throw Error();
      return z.array(queued).max(20).parse(reply.data);
    };
    const exact = (item: z.infer<typeof queued>) =>
      item.clientUserMessageId === job.id &&
      item.input[0].text === job.prompt &&
      (!receipt.queueId || receipt.queueId === item.id);
    if (action === "approve") {
      if (
        receipt.queueId ||
        receipt.turn ||
        job.status !== "sending" ||
        thread.canAcceptDirectInput === false ||
        !["idle", "notLoaded"].includes(thread.status?.type)
      )
        return { state: "blocked" };
      const { data } = await request("thread/turns/list", {
        threadId,
        limit: 1,
        sortDirection: "desc",
        itemsView: "notLoaded",
      });
      if (
        data?.length !== 1 ||
        data[0].id !== receipt.base ||
        !["completed", "failed", "interrupted", "cancelled"].includes(data[0].status) ||
        (await list()).length
      )
        return { state: "blocked" };
      const item = queued.parse(
        (
          await request("thread/queue/add", {
            threadId,
            clientUserMessageId: job.id,
            input: [{ type: "text", text: job.prompt }],
          })
        ).queuedSubmission,
      );
      if (!exact(item)) throw Error();
      return { state: "queued", id: item.id };
    }
    const matches = (await list()).filter(exact);
    if (matches.length !== 1) return { state: "missing" };
    const id = matches[0].id;
    if (action === "stop") {
      if (receipt.queueId !== id || receipt.turn) throw Error();
      if ((await request("thread/queue/delete", { threadId, queuedSubmissionId: id })).deleted !== true)
        throw Error();
      if ((await list()).some((q) => q.id === id || q.clientUserMessageId === job.id)) throw Error();
      return { state: "removed" };
    }
    return { state: "queued", id };
  } finally {
    await close();
  }
}
export const desktop: Desktop = {
  use: desktopQueue,
  async open(home, thread, signal) {
    z.uuid().parse(thread);
    signal.throwIfAborted();
    if (process.env.ATLAS_DESKTOP_QUEUE !== "1") throw Error();
    const env: NodeJS.ProcessEnv = { HOME: home, PATH: "/usr/bin:/bin" };
    for (const key of [
      "DISPLAY",
      "WAYLAND_DISPLAY",
      "XAUTHORITY",
      "DBUS_SESSION_BUS_ADDRESS",
      "XDG_RUNTIME_DIR",
      "XDG_CURRENT_DESKTOP",
      "DESKTOP_SESSION",
    ]) {
      const value = process.env["ATLAS_DESKTOP_" + key];
      if (value) env[key] = value;
    }
    if (!env.DISPLAY && !env.WAYLAND_DISPLAY) throw Error();
    await new Promise<void>((resolve, reject) =>
      execFile(
        "/usr/bin/xdg-open",
        ["codex://threads/" + thread],
        { env, signal, timeout: 12000, maxBuffer: 16000 },
        (err) => (err ? reject(Error()) : resolve()),
      ),
    );
  },
};
