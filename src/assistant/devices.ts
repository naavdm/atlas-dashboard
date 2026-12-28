import { randomBytes, randomInt, randomUUID, webcrypto } from "node:crypto";
import { join } from "node:path";
import { lstat } from "node:fs/promises";
import { z } from "zod";
import { digest, LocalError, Queue, readJson, syncDirectory, writeJson } from "../files";
import { credentialText } from "../shared/credential-text";
import type { DeviceAccess, DeviceList } from "./contracts";

const invalid = () => new LocalError(403, "Check the device request or start again.");
const rejoin = () => new LocalError(401, "Reconnect this device to Atlas.");
const minute = 60000,
  day = 1440 * minute;
const random = () => randomBytes(32).toString("base64url");
const publicKey = z.string().regex(/^[A-Za-z0-9_-]{87}$/);
const register = z.strictObject({ key: publicKey });
const proof = z.strictObject({
  nonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
  pair: z.boolean(),
});
const label = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .refine((t) => !/[\p{Cc}\p{Cf}<>]/u.test(t) && !credentialText(t));
const grant = z.strictObject({
  id: z.uuid(),
  key: publicKey,
  name: label,
  created: z.int(),
  until: z.int(),
  models: z.boolean(),
  work: z.boolean(),
});
type Grant = z.infer<typeof grant>;
const fileSchema = z.strictObject({
  version: z.literal(1),
  scope: z.string(),
  devices: z.array(grant).max(12),
});
const command = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("allow"),
    code: z.string().regex(/^\d{8}$/),
    name: label,
    days: z.union([z.literal(1), z.literal(7), z.literal(30)]),
    models: z.boolean(),
    work: z.boolean(),
  }),
  z.strictObject({ type: z.literal("revoke"), id: z.uuid() }),
]);
type Pending = { key: string; until: number };
type Session = { id: string; until: number; verified: number };
export type BrowserAccess = DeviceAccess & { check: () => void; sessionUntil: number };
const info = ({ id, name, created, until, models, work }: Grant): DeviceAccess => ({
  id,
  name,
  created,
  until,
  models,
  work,
});

// Only public keys and explicit grants survive a restart. Sign-in challenges,
// matching codes and API sessions never enter the journal, URL or exports.
export class DeviceRegistry {
  private path: string;
  private scope: string;
  private rows: Grant[] = [];
  private sessions = new Map<string, Session>();
  private challenges = new Map<string, Pending>();
  private codes = new Map<string, Pending>();
  private attempts: number[] = [];
  private calls = new Map<string, { device: BrowserAccess; end: () => Promise<unknown> }>();
  private queue = new Queue();
  private expiry?: NodeJS.Timeout;
  constructor(
    private root: string,
    readonly origin: string,
    readonly workspace: string,
    login: string,
    private now = Date.now,
  ) {
    this.path = join(root, "assistant-devices.json");
    this.scope = digest([origin, workspace, login]);
  }
  async load() {
    try {
      const s = await lstat(this.path);
      if (!s.isFile() || s.nlink !== 1 || s.uid !== process.getuid?.() || (s.mode & 0o077) !== 0)
        throw invalid();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
      throw e;
    }
    const b = await readJson(this.path, fileSchema, 24000, () => ({
      version: 1 as const,
      scope: this.scope,
      devices: [],
    }));
    if (
      b.scope !== this.scope ||
      new Set(b.devices.map((d) => d.key)).size !== b.devices.length ||
      new Set(b.devices.map((d) => d.id)).size !== b.devices.length
    )
      throw new LocalError(409, "The saved device list belongs to a different configuration.");
    this.rows = b.devices;
    this.prune();
  }
  private prune() {
    const now = this.now();
    this.rows = this.rows.filter((g) => g.until > now);
    for (const set of [this.codes, this.challenges])
      for (const [id, p] of set) if (p.until <= now) set.delete(id);
    for (const [key, s] of this.sessions)
      if (s.until <= now || !this.rows.some((g) => g.id === s.id)) this.sessions.delete(key);
    for (const [id, owner] of this.calls) {
      try {
        owner.device.check();
        continue;
      } catch {
        /* End audio on expiry, eviction or revocation. */
      }
      this.calls.delete(id);
      void owner.end().catch(() => {
        /* The durable voice lease retains uncertain hangups. */
      });
    }
    clearTimeout(this.expiry);
    if (this.rows.length) {
      const ms = Math.max(
        1,
        Math.min(
          day,
          ...this.rows.map((g) => g.until - now),
          ...[...this.calls.values()].map((c) => c.device.sessionUntil - now),
        ),
      );
      this.expiry = setTimeout(() => this.prune(), ms).unref();
    }
  }
  private async save(devices: Grant[]) {
    await writeJson(this.path, { version: 1, scope: this.scope, devices }, 24000);
    this.rows = devices;
    this.prune();
    await syncDirectory(this.root);
  }
  list(): DeviceList {
    this.prune();
    // Authentication timestamps only live in memory on the host. A valid
    // grant or an open socket alone cannot tell us a phone has connected.
    const recent = new Map<string, number>();
    for (const s of this.sessions.values()) recent.set(s.id, Math.max(recent.get(s.id) ?? 0, s.verified));
    return {
      origin: this.origin,
      devices: this.rows.map(g => ({ ...info(g), verified: recent.get(g.id) })),
    };
  }
  manage(value: unknown) {
    return this.queue.run(async () => {
      const parsed = command.safeParse(value);
      if (!parsed.success) throw invalid();
      const c = parsed.data;
      this.prune();
      if (c.type === "revoke") {
        if (!this.rows.some((d) => d.id === c.id)) throw invalid();
        await this.save(this.rows.filter((g) => g.id !== c.id));
      } else {
        this.attempts = this.attempts.filter((t) => this.now() - t < 2 * minute);
        if (this.attempts.length >= 6) throw new LocalError(429, "Wait two minutes before trying again.");
        const pending = this.codes.get(c.code);
        if (!pending || this.rows.some((d) => d.key === pending.key)) {
          this.attempts.push(this.now());
          throw invalid();
        }
        if (this.rows.length >= 12) throw new LocalError(409, "Remove an old device before pairing another.");
        this.codes.delete(c.code);
        const created = this.now();
        await this.save([
          ...this.rows,
          {
            key: pending.key,
            id: randomUUID(),
            created,
            until: created + c.days * day,
            name: c.name,
            models: c.models,
            work: c.work,
          },
        ]);
      }
      return this.list();
    });
  }
  challenge(value: unknown) {
    this.prune();
    const input = register.safeParse(value);
    if (!input.success || this.challenges.size >= 48) throw invalid();
    const nonce = random();
    this.challenges.set(nonce, { key: input.data.key, until: this.now() + minute });
    return { nonce };
  }
  async prove(value: unknown) {
    this.prune();
    const parsed = proof.safeParse(value);
    if (!parsed.success) throw invalid();
    const { nonce, signature, pair } = parsed.data;
    const pending = this.challenges.get(nonce);
    this.challenges.delete(nonce);
    if (!pending) throw rejoin();
    const { key } = pending;
    const signed = new TextEncoder().encode(JSON.stringify(["atlas-browser-v1", this.origin, nonce, pair]));
    try {
      const k = await webcrypto.subtle.importKey(
        "raw",
        Buffer.from(key, "base64url"),
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"],
      );
      if (
        !(await webcrypto.subtle.verify(
          { name: "ECDSA", hash: "SHA-256" },
          k,
          Buffer.from(signature, "base64url"),
          signed,
        ))
      )
        throw invalid();
    } catch {
      throw rejoin();
    }
    return this.queue.run(async () => {
      this.prune();
      if (pending.until <= this.now()) throw rejoin();
      const row = this.rows.find((r) => r.key === key);
      if (!row) {
        if (!pair) return { state: "unlinked" as const };
        for (const [code, p] of this.codes)
          if (p.key === key) return { state: "pending" as const, code, until: p.until };
        if (this.codes.size >= 12)
          throw new LocalError(429, "Too many requests. Wait for older codes to expire.");
        let code;
        do {
          code = randomInt(100000000).toString().padStart(8, "0");
        } while (this.codes.has(code));
        const until = this.now() + 5 * minute;
        this.codes.set(code, { key, until });
        return { state: "pending" as const, code, until };
      }
      const token = random();
      const sessions = [...this.sessions].filter(([, v]) => v.id === row.id);
      if (sessions.length >= 8) {
        this.sessions.delete(sessions[0][0]);
        this.prune();
      }
      const until = Math.min(row.until, this.now() + 12 * 60 * minute);
      this.sessions.set(digest(token), { id: row.id, until, verified: this.now() });
      return { state: "connected" as const, token, workspace: this.workspace, access: info(row), until };
    });
  }
  access(header?: string): BrowserAccess {
    this.prune();
    if (!header || !/^Bearer [\w-]{43}$/.test(header)) throw rejoin();
    const key = digest(header.slice(7));
    const session = this.sessions.get(key);
    const grant = this.rows.find((g) => g.id === session?.id);
    if (!session || !grant) throw rejoin();
    const check = () => {
      if (this.sessions.get(key) !== session || session.until <= this.now() || grant.until <= this.now())
        throw rejoin();
    };
    check();
    session.verified = this.now();
    return { ...info(grant), check, sessionUntil: session.until };
  }
  callFor(device: string) {
    return [...this.calls].find(([, owner]) => owner.device.id === device)?.[0];
  }
  owns(id: string, device: string) {
    return this.calls.get(id)?.device.id === device;
  }
  registerCall(call: string, device: BrowserAccess, end: () => Promise<unknown>) {
    device.check();
    if (this.calls.has(call)) throw invalid();
    this.calls.clear();
    this.calls.set(call, { device, end });
    this.prune();
  }
  releaseCall(call: string) {
    this.calls.delete(call);
  }
  resetSessions() {
    this.challenges.clear();
    this.codes.clear();
    this.sessions.clear();
    this.prune();
  }
}
