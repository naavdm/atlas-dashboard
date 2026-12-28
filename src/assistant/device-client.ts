import { workspaceRequest as local } from "../api/workspace";
import type { DeviceAccess } from "./contracts";

export type Session = { workspace: string; token: string; access: DeviceAccess; until: number };
let auth: Session | undefined;
let device = false;
export function useConnection(s?: Session) {
  device = true;
  auth = s;
}
export async function assistantFetch(url: string, init: RequestInit) {
  if (!device) return fetch(url, init);
  const session = auth;
  const root = "/api/workspace/atlas/owner/assistant/" + session?.workspace;
  if (!session || (url !== root && !url.startsWith(root + "/") && url !== "/device/revoke"))
    throw Error("Reconnect this device.");
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + session.token);
  const res = await fetch(url, {
    ...init,
    headers,
    cache: "no-store",
    credentials: "omit",
    mode: "same-origin",
    redirect: "error",
  });
  if (auth !== session) throw Error("Connection changed.");
  if (res.status === 401) {
    auth = undefined;
    window.dispatchEvent(new Event("atlas:device-lost"));
  }
  return res;
}
export async function workspaceRequest<T>(
  path: string,
  method = "GET",
  data?: unknown,
  timeout = 10000,
): Promise<T> {
  if (!device) return local<T>(path, method, data, timeout);
  const response = await assistantFetch("/api/workspace" + path, {
    method,
    signal: AbortSignal.timeout(timeout),
    ...(data === undefined
      ? {}
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  }).catch(() => {
    throw Error(
      method === "GET"
        ? "Atlas is offline. Check the connection on your computer."
        : "Update unconfirmed. Reconnect and verify before retrying.",
    );
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "Reconnect this device.");
  return result;
}
