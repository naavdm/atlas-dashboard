import { randomUUID } from "node:crypto";
import { z } from "zod";
import { LocalError } from "../files";
import {
  msPermission,
  msSources,
  publicAppId,
  type MicrosoftRequest,
  type MicrosoftReply,
  type MicrosoftSource,
} from "../shared/microsoft";
import { SourceFailure } from "./common";

// Entra public-client device authorization. The device code and token pair
// stay on the local server. Only a short display code is shown to the user.
const authority = "https://login.microsoftonline.com/common/oauth2/v2.0/";
const token = z
  .string()
  .min(6)
  .max(16384)
  .regex(/^[!-~]+$/);
const client = z.object({ source: z.enum(msSources), client: publicAppId });
const secret = client.extend({ access: token, renew: token, expires: z.number().int().positive() }).strict();
type Secret = z.infer<typeof secret>;
type Client = z.infer<typeof client>;
const scope = (source: MicrosoftSource) =>
  "https://graph.microsoft.com/" + msPermission(source) + " offline_access";
type Reply = Record<string, unknown>;
async function exchange(
  path: "devicecode" | "token",
  fields: Record<string, string>,
  lifetime?: AbortSignal,
): Promise<Reply> {
  try {
    const timeout = AbortSignal.timeout(11000);
    lifetime?.throwIfAborted();
    const response = await fetch(authority + path, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(fields).toString(),
      cache: "no-store",
      redirect: "error",
      signal: lifetime ? AbortSignal.any([lifetime, timeout]) : timeout,
    });
    if (
      Number(response.headers.get("content-length")) > 100000 ||
      response.status === 429 ||
      response.status >= 500
    )
      throw Error();
    const data: unknown = await response.json();
    if (!data || typeof data !== "object" || Array.isArray(data) || (!response.ok && !("error" in data)))
      throw Error();
    return data as Reply;
  } catch {
    throw new SourceFailure("Microsoft is unavailable. Try again later.");
  }
}
// Microsoft can include basic identity permissions on initial consent.
// https://learn.microsoft.com/en-us/entra/identity-platform/consent-types-developer
// https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc
// Only the selected reader's scope and offline_access are requested.
const identity = new Set(["openid", "email", "profile", "user.read", "offline_access"]);
function checkPermission(source: MicrosoftSource, scope: unknown) {
  const expected = msPermission(source).toLowerCase();
  let names: string[] = [];
  if (typeof scope === "string")
    try {
      names = decodeURIComponent(scope).trim().toLowerCase().split(/\s+/)
        .map((name) => name.replace(/^https:\/\/graph\.microsoft\.com\//, ""));
    } catch {
      // An unreadable response cannot confirm the permission.
    }
  if (!names.includes(expected)) return false;
  if (names.some((name) => name !== expected && !identity.has(name)))
    throw new SourceFailure(
      "Microsoft returned extra permissions. Reconnect with an app limited to this reader’s access.",
      true,
    );
  return true;
}
function tokens(input: Client, reply: Reply, previous?: Secret): Secret {
  const allowed = checkPermission(input.source, reply.scope);
  const ttl = Number(reply.expires_in);
  const result = secret.safeParse({
    ...input,
    access: reply.access_token,
    renew: reply.refresh_token ?? previous?.renew,
    expires: Date.now() + ttl * 1000,
  });
  if (
    !result.success ||
    !allowed ||
    String(reply.token_type).toLowerCase() !== "bearer" ||
    ttl <= 0 ||
    ttl > 172800
  )
    throw new SourceFailure(
      "Microsoft did not return the required read permission or renewal. Check the app registration and reconnect.",
      true,
    );
  return result.data;
}

export async function microsoftAccess(
  source: string,
  encoded: string,
  store: (next: string) => Promise<void>,
  force = false,
  lifetime?: AbortSignal,
) {
  let pair: Secret;
  try {
    pair = secret.parse(JSON.parse(encoded));
    if (pair.source !== source) throw Error();
  } catch {
    throw new SourceFailure("Unable to read this Microsoft sign-in. Reconnect in Integrations.", true);
  }
  if (!force && Date.now() + 90000 < pair.expires) return pair.access;
  const reply = await exchange("token", {
    client_id: pair.client,
    grant_type: "refresh_token",
    scope: scope(pair.source),
    refresh_token: pair.renew,
  }, lifetime);
  lifetime?.throwIfAborted();
  if (reply.error) {
    const expired = [
      "invalid_grant",
      "invalid_scope",
      "access_denied",
      "interaction_required",
      "invalid_client",
      "unauthorized_client",
      "consent_required",
    ].includes(String(reply.error));
    throw new SourceFailure(
      expired
        ? "Microsoft requires a new sign-in. Reconnect in Integrations."
        : "Microsoft renewal failed. Refresh to retry.",
      expired,
    );
  }
  const next = tokens({ source: pair.source, client: pair.client }, reply, pair);
  await store(JSON.stringify(next));
  return next.access;
}

type Pending = Client & {
  connection: string;
  flow: string;
  code: string;
  url: string;
  device: string;
  interval: number;
  next: number;
  expires: number;
  busy: boolean;
  controller: AbortController;
  expiry?: NodeJS.Timeout;
  result?: Secret;
};
const hosts = new Set([
  "https://microsoft.com/devicelogin",
  "https://www.microsoft.com/devicelogin",
  "https://www.microsoft.com/link",
  "https://microsoft.com/link",
]);
const missing = () => new LocalError(409, "Sign-in expired or canceled. Start again.");
export class MicrosoftSignIn {
  private sessions = new Map<string, Pending>();
  private starting = 0;
  private forget(flow: string, session: Pending) {
    if (this.sessions.get(flow) !== session) return;
    this.sessions.delete(flow);
    if (session.expiry) clearTimeout(session.expiry);
    session.controller.abort();
    session.result = undefined;
  }
  private validate(flow: string) {
    const session = this.sessions.get(flow);
    if (!session) throw missing();
    if (session.expires <= Date.now()) {
      this.forget(flow, session);
      throw missing();
    }
    return session;
  }
  private waiting(s: Pending): MicrosoftReply {
    return {
      state: "waiting",
      flow: s.flow,
      code: s.code,
      url: s.url,
      wait: Math.max(1, Math.ceil((s.next - Date.now()) / 1000)),
      expires: s.expires,
    };
  }
  private async start(cmd: Extract<MicrosoftRequest, { action: "start" }>): Promise<MicrosoftReply> {
    if (this.sessions.size + this.starting >= 5)
      throw new LocalError(429, "Finish the current Microsoft sign-ins before opening more.");
    this.starting++;
    try {
      const data = await exchange("devicecode", { client_id: cmd.client, scope: scope(cmd.source) });
      const url = String(data.verification_uri ?? "").replace(/\/$/, "");
      const duration = Number(data.expires_in),
        interval = Number(data.interval ?? 5),
        code = String(data.user_code ?? "");
      if (
        data.error ||
        !hosts.has(url) ||
        !Number.isInteger(duration) ||
        duration < 1 ||
        duration > 1800 ||
        !Number.isInteger(interval) ||
        interval < 1 ||
        interval > 60 ||
        !/^[A-Za-z\d-]{4,24}$/.test(code) ||
        !token.safeParse(data.device_code).success
      )
        throw new LocalError(400, "Check the Microsoft application ID and its public client settings.");
      const session: Pending = {
        client: cmd.client,
        source: cmd.source,
        connection: cmd.connection,
        code,
        url,
        interval,
        flow: randomUUID(),
        device: data.device_code as string,
        expires: Date.now() + duration * 1000,
        next: Date.now() + interval * 1000,
        busy: false,
        controller: new AbortController(),
      };
      this.sessions.set(session.flow, session);
      session.expiry = setTimeout(() => this.forget(session.flow, session), duration * 1000).unref();
      return this.waiting(session);
    } finally {
      this.starting--;
    }
  }
  async request(cmd: MicrosoftRequest): Promise<MicrosoftReply> {
    try {
      if (cmd.action === "start") return await this.start(cmd);
      if (cmd.action === "cancel") {
        const session = this.sessions.get(cmd.flow);
        if (session) this.forget(cmd.flow, session);
        return { state: "canceled" };
      }
      const s = this.validate(cmd.flow);
      if (s.result) return { state: "authorized", flow: s.flow };
      if (s.busy || Date.now() < s.next) return this.waiting(s);
      s.busy = true;
      try {
        const data = await exchange("token", {
          client_id: s.client,
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          device_code: s.device,
        }, s.controller.signal).catch((error) => {
          if (s.controller.signal.aborted) throw missing();
          throw error;
        });
        this.validate(s.flow);
        if (data.error === "slow_down") s.interval += 5;
        if (data.error === "authorization_pending" || data.error === "slow_down") {
          s.next = Date.now() + s.interval * 1000;
          return this.waiting(s);
        }
        if (data.error) {
          this.forget(s.flow, s);
          throw new LocalError(
            400,
            data.error === "authorization_declined"
              ? "Microsoft sign-in was declined."
              : "Sign-in expired or denied. Check the registration and try again.",
          );
        }
        try {
          s.result = tokens({ client: s.client, source: s.source }, data);
        } catch (error) {
          this.forget(s.flow, s);
          throw error;
        }
        s.device = "";
        s.code = "";
        return { state: "authorized", flow: s.flow };
      } finally {
        s.busy = false;
        s.next = Date.now() + s.interval * 1000;
      }
    } catch (error) {
      if (error instanceof LocalError) throw error;
      throw new LocalError(
        503,
        error instanceof SourceFailure ? error.message : "Microsoft sign-in is unavailable.",
      );
    }
  }
  credential(flow: string, source: string, id: string) {
    const session = this.validate(flow);
    if (session.source !== source || session.connection !== id || !session.result) throw missing();
    return JSON.stringify(session.result);
  }
  clear(id?: string) {
    for (const s of this.sessions.values()) if (!id || s.connection === id) this.forget(s.flow, s);
  }
}
