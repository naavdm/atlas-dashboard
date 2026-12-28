import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server, type ServerResponse } from "node:http";
import { z } from "zod";
import { LocalError } from "../files";
import { SourceFailure } from "./common";
import {
  desktopAppId,
  desktopAppSecret,
  googleSources,
  googlePermission,
  type GoogleSource,
  type GoogleReply,
  type GoogleRequest,
} from "../shared/google";

// Desktop clients open the user's browser. A separate, short-lived, IPv4
// loopback listener accepts one matching OAuth redirect. It serves no app data.
// The client verifier, returned code and tokens never reach the dashboard.
const token = z
  .string()
  .min(6)
  .max(8192)
  .regex(/^[!-~]+$/);
const credential = z
  .object({
    source: z.enum(googleSources),
    calendarList:z.literal(true).optional(),
    client: desktopAppId,
    secret: desktopAppSecret.optional(),
    access: token,
    renew: token,
    expires: z.number().int().positive(),
  })
  .strict();
type Credential = z.infer<typeof credential>;
type Client = Pick<Credential, "source" | "client" | "secret" | "calendarList">;
function scope(client: Client) {
  const permissions = [googlePermission(client.source) as string];
  if (client.source === "googleCalendar" && client.calendarList)
    permissions.push("calendar.calendarlist.readonly");
  return permissions.map((p) => "https://www.googleapis.com/auth/" + p).join(" ");
}
const unavailable = () => new SourceFailure("Google sign-in is unavailable. Try again later.");
async function exchange(
  client: Client,
  fields: Record<string, string>,
  previous?: Credential,
  lifetime?: AbortSignal,
): Promise<Credential> {
  const params = new URLSearchParams({ ...fields, client_id: client.client });
  if (client.secret) params.set("client_secret", client.secret);
  let value: Record<string, unknown>, ok: boolean;
  try {
    const timeout = AbortSignal.timeout(11000);
    lifetime?.throwIfAborted();
    const result = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: params.toString(),
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      redirect: "error",
      cache: "no-store",
      signal: lifetime ? AbortSignal.any([lifetime, timeout]) : timeout,
    });
    if (
      result.status >= 500 ||
      result.status === 429 ||
      Number(result.headers.get("content-length")) > 100000
    )
      throw Error();
    value = await result.json();
    ok = result.ok;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Error();
  } catch {
    throw unavailable();
  }
  if (!ok || value.error) {
    if (
      ["invalid_grant", "invalid_client", "unauthorized_client", "access_denied", "invalid_scope"].includes(
        String(value.error),
      )
    ) {
      throw new SourceFailure(
        "Google needs a new sign-in. Check the Desktop app registration and reconnect.",
        true,
      );
    }
    throw new SourceFailure("Google could not finish sign-in. Check the Desktop client file and try again.");
  }
  const expected = scope(client).split(" ").sort().join(" ");
  // Google can omit an unchanged scope on renewal. Never accept a different
  // permission, a different client or a grant for another service.
  const validScope = (previous && value.scope === undefined) ||
    (typeof value.scope === "string" && value.scope.trim().split(/\s+/).sort().join(" ") === expected);
  const ttl = Number(value.expires_in);
  const result = credential.safeParse({
    client: client.client,
    secret: client.secret,
    source: client.source,
    calendarList:client.calendarList,
    access: value.access_token,
    renew: value.refresh_token ?? previous?.renew,
    expires: Date.now() + ttl * 1000,
  });
  if (
    !validScope ||
    String(value.token_type).toLowerCase() !== "bearer" ||
    ttl <= 0 ||
    ttl > 172800 ||
    !result.success
  )
    throw new SourceFailure(
      "Google did not confirm the requested read permission and renewable access. Check consent and reconnect.",
      true,
    );
  return result.data;
}

export async function googleAccess(
  source: string,
  encoded: string,
  store: (next: string) => Promise<void>,
  force = false,
  lifetime?: AbortSignal,
) {
  let pair: Credential;
  try {
    pair = credential.parse(JSON.parse(encoded));
    if (pair.source !== source) throw Error();
  } catch {
    throw new SourceFailure("Unable to read Google authorization. Reconnect in Integrations.", true);
  }
  if (!force && Date.now() + 90000 < pair.expires) return pair.access;
  const next = await exchange(pair, { grant_type: "refresh_token", refresh_token: pair.renew }, pair, lifetime);
  lifetime?.throwIfAborted();
  await store(JSON.stringify(next));
  return next.access;
}

type Pending = {
  flow: string;
  connection: string;
  source: GoogleSource;
  url: string;
  expires: number;
  controller: AbortController;
  listener?: Server;
  expiry?: NodeJS.Timeout;
  result?: Credential;
  error?: string;
};
const expired = () => new LocalError(409, "Sign-in expired or canceled. Start again.");
const lifetime = 8 * 60000;
const random = () => randomBytes(32).toString("base64url");
function answer(res: ServerResponse, status: number, text: string) {
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    "X-Content-Type-Options": "nosniff",
    Connection: "close",
    ...(status === 303 ? { Location: "/done" } : {}),
  });
  res.end(text);
}
function closeListener(s: Pending) {
  if (!s.listener) return;
  s.listener.close();
  s.listener = undefined;
}
export class GoogleSignIn {
  private flows = new Map<string, Pending>();
  private remove(s: Pending) {
    this.flows.delete(s.flow);
    if (s.expiry) clearTimeout(s.expiry);
    closeListener(s);
    s.controller.abort();
    s.result = undefined;
  }
  private get(flow: string) {
    const s = this.flows.get(flow);
    if (!s) throw expired();
    if (s.expires <= Date.now()) {
      this.remove(s);
      throw expired();
    }
    return s;
  }
  private async begin(cmd: Extract<GoogleRequest, { action: "start" }>): Promise<GoogleReply> {
    if (this.flows.size >= 5)
      throw new LocalError(429, "Finish the current Google sign-ins before opening more.");
    const s: Pending = {
      connection: cmd.connection,
      source: cmd.source,
      flow: randomUUID(),
      controller: new AbortController(),
      url: "",
      expires: Date.now() + lifetime,
    };
    const verifier = random(),
      state = random();
    let called = false,
      base = "";
    const listener = (s.listener = createServer(
      { requestTimeout: 10000, headersTimeout: 8000, maxHeaderSize: 16000 },
      (req, res) => {
        if (
          !base ||
          req.method !== "GET" ||
          !req.url ||
          req.socket.remoteAddress !== "127.0.0.1" ||
          "http://" + req.headers.host !== base ||
          this.flows.get(s.flow) !== s ||
          s.expires <= Date.now()
        )
          return answer(res, 403, "This Atlas sign-in is unavailable.");
        if (req.url === "/done" && called) {
          answer(
            res,
            200,
            "Return to Atlas Dashboard to check the result and save the connection. You can close this tab.",
          );
          closeListener(s);
          return;
        }
        if (called || !req.url.startsWith("/?") || req.url.length > 12000)
          return answer(res, 404, "This address is for Atlas sign-in only.");
        const q = new URLSearchParams(req.url.slice(2));
        if (q.getAll("state").length !== 1 || q.get("state") !== state)
          return answer(res, 403, "This request does not match your active Atlas sign-in.");
        called = true;
        // Remove the authorization code from the address bar. Leave a short
        // grace period if the browser doesn't follow the local redirect.
        answer(res, 303, "Return to Atlas.");
        setTimeout(() => closeListener(s), 5000).unref();
        const code = q.get("code");
        if (q.has("error") || q.getAll("code").length !== 1 || !token.safeParse(code).success) {
          s.error = "Google sign-in was declined or interrupted. Try again when ready.";
          return;
        }
        void exchange(cmd, {
          code: code!,
          code_verifier: verifier,
          redirect_uri: base,
          grant_type: "authorization_code",
        }, undefined, s.controller.signal)
          .then((result) => {
            if (this.flows.get(s.flow) === s) s.result = result;
          })
          .catch((error) => {
            if (this.flows.get(s.flow) === s)
              s.error = error instanceof SourceFailure ? error.message : unavailable().message;
          });
      },
    ));
    listener.maxConnections = 6;
    listener.setTimeout(10000, (socket) => socket.destroy());
    this.flows.set(s.flow, s);
    s.expiry = setTimeout(() => this.remove(s), lifetime).unref();
    try {
      await new Promise<void>((resolve, reject) => {
        listener.once("error", reject);
        listener.listen(0, "127.0.0.1", () => {
          listener.off("error", reject);
          resolve();
        });
      });
      listener.on("error", () => {
        s.error = "Local sign-in stopped. Try again.";
        closeListener(s);
      });
      listener.unref();
      const bound = listener.address();
      if (!bound || typeof bound === "string" || this.flows.get(s.flow) !== s) throw Error();
      base = "http://127.0.0.1:" + bound.port;
      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.search = new URLSearchParams({
        client_id: cmd.client,
        scope: scope(cmd),
        redirect_uri: base,
        response_type: "code",
        access_type: "offline",
        prompt: "consent select_account",
        state,
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      }).toString();
      s.url = url.href;
      return this.status(s);
    } catch {
      this.remove(s);
      throw new LocalError(
        503,
        "Cannot open a temporary local sign-in port. Use a manual access token or retry.",
      );
    }
  }
  private status(s: Pending): GoogleReply {
    if (s.error) {
      this.remove(s);
      throw new LocalError(400, s.error);
    }
    if (s.result) return { state: "authorized", flow: s.flow };
    return { state: "waiting", flow: s.flow, url: s.url, wait: 2, expires: s.expires };
  }
  async request(cmd: GoogleRequest): Promise<GoogleReply> {
    if (cmd.action === "start") return this.begin(cmd);
    if (cmd.action === "cancel") {
      const current = this.flows.get(cmd.flow);
      if (current) this.remove(current);
      return { state: "canceled" };
    }
    return this.status(this.get(cmd.flow));
  }
  credential(flow: string, source: string, id: string) {
    const s = this.get(flow);
    if (s.source !== source || s.connection !== id || !s.result) throw expired();
    return JSON.stringify(s.result);
  }
  clear(id?: string) {
    for (const s of this.flows.values()) if (!id || s.connection === id) this.remove(s);
  }
}
