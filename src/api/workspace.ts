export class WorkspaceRequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function workspaceRequest<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  const response = await fetch("/api/workspace" + path, {
    method, cache: "no-store", signal: AbortSignal.timeout(10000),
    ...(data === undefined ? {} : { headers: {"Content-Type": "application/json"}, body: JSON.stringify(data) }),
  });
  const result = await response.json();
  if (!response.ok) throw new WorkspaceRequestError(response.status, result.error ?? "Could not reach Atlas.");
  return result;
}
