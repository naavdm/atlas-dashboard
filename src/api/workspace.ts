import { clientHeaders } from "@shared/release";

export class WorkspaceRequestError extends Error {
  constructor(
    public status: number,
    message: string,
    public reason?: "connection" | "recovery",
  ) {
    super(message);
  }
}

export async function workspaceRequest<T>(
  path: string,
  method = "GET",
  data?: unknown,
  timeout = 10000,
  watch?: string,
): Promise<T> {
  let response: Response, result;
  try {
    response = await fetch("/api/workspace" + path, {
      method,
      cache: "no-store",
      signal: AbortSignal.timeout(timeout),
      headers: {
        ...(method === "POST" ? clientHeaders : {}),
        ...(watch ? { "X-Atlas-Watch": watch } : {}),
        ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    result = await response.json();
  } catch {
    window.dispatchEvent(new Event("atlas:local-unreachable"));
    throw new WorkspaceRequestError(
      503,
      method === "GET"
        ? "Atlas is temporarily unavailable."
        : "Couldn’t confirm the update. Keep this window open and retry when Atlas reconnects.",
      "connection",
    );
  }
  const recovery = response.status === 503 && result?.code === "startup-recovery";
  if (recovery) window.dispatchEvent(new Event("atlas:recovery-required"));
  if (method === "GET" && response.status === 404) window.dispatchEvent(new Event("atlas:local-unreachable"));
  if (!response.ok)
    throw new WorkspaceRequestError(
      response.status,
      result.error ?? "Could not reach Atlas.",
      recovery ? "recovery" : undefined,
    );
  return result;
}
