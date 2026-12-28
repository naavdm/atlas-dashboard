import { request } from "node:http";
import { z } from "zod";
import { digest } from "../files";
import { connectionPayload } from "../shared/connections";

// Do not accept client-supplied paths, hosts, API operations or environment
// overrides. Never request container details, logs or environment variables.
const socketPath = process.platform === "win32" ? "\\\\.\\pipe\\docker_engine" : "/var/run/docker.sock";
const path = "/v1.44/containers/json?all=1&limit=250";
const container = z.object({ Id: z.string().min(1), Names: z.array(z.string()), State: z.string().max(40) });
const clean = (v: string) =>
  v
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .trim()
    .slice(0, 160);
export function dockerSummary(raw: unknown) {
  const rows = z.array(container).max(250).parse(raw);
  const items = rows.map(({ Id, Names, State }) => ({
    key: digest(["docker", Id]),
    kind: "container",
    project: "",
    title: clean((Names[0] ?? "").replace(/^\//, "")) || "Unnamed container",
    state: State === "running" ? "passed" : ["dead", "restarting"].includes(State) ? "failed" : "closed",
    detail: clean(State),
    due: null,
    url: null,
  }));
  return connectionPayload.parse({
    items,
    summary: items.filter((i) => i.state === "passed").length + " running · " + items.length + " containers",
    warnings: items.length === 250 ? ["Showing at most 250 recent containers."] : [],
  });
}
export async function docker(signal: AbortSignal) {
  return new Promise<ReturnType<typeof dockerSummary>>((resolve, reject) => {
    const req = request(
      {
        socketPath,
        path,
        method: "GET",
        signal,
        agent: false,
        headers: { Host: "localhost", Accept: "application/json" },
      },
      (r) => {
        if (r.statusCode !== 200) {
          r.destroy();
          reject(new Error());
          return;
        }
        let bytes = 0;
        const chunks: Buffer[] = [];
        r.on("error", reject);
        r.on("data", (chunk: Buffer) => {
          if ((bytes += chunk.length) > 8 * 1024 * 1024) {
            r.destroy();
            reject(new Error());
            return;
          }
          chunks.push(chunk);
        });
        r.on("end", () => {
          try {
            resolve(dockerSummary(JSON.parse(Buffer.concat(chunks).toString("utf8"))));
          } catch {
            reject(new Error());
          }
        });
      },
    );
    req.once("error", reject);
    req.end();
  });
}
