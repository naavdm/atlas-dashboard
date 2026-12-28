import type { ProposalAccess } from "./agent-context";

export const assistantNames = ["Codex", "Claude Code", "Hermes", "OpenClaw", "Another assistant"] as const;
export type Client = (typeof assistantNames)[number];

export const guides: Record<Client, { location: string; format: string; docs?: string; verify: string }> = {
  Codex: {
    location: "Add this section to your own Codex config.toml, normally under ~/.codex.",
    format: "TOML",
    docs: "https://developers.openai.com/codex/mcp/",
    verify: "Open a new session and check /mcp in the CLI.",
  },
  "Claude Code": {
    location:
      "Add the server to your private mcpServers settings. Keep local paths out of shared .mcp.json files.",
    format: "JSON",
    docs: "https://code.claude.com/docs/en/mcp",
    verify: "Restart Claude Code and check /mcp.",
  },
  Hermes: {
    location: "Add this entry to the active Hermes profile’s config.yaml under mcp_servers.",
    format: "YAML",
    docs: "https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp",
    verify: "Start a fresh session or test the server using hermes mcp test.",
  },
  OpenClaw: {
    location:
      "Add the server under mcp.servers in your private OpenClaw config. Use the folder on the host running the agent.",
    format: "JSON",
    docs: "https://docs.openclaw.ai/cli/mcp/registry",
    verify: "Check the entry with openclaw mcp list. Client policy may require approval.",
  },
  "Another assistant": {
    location: "Use a local stdio client that accepts mcpServers or enter command and args in its settings.",
    format: "JSON",
    verify: "Restart the client and check its tools list.",
  },
};
export type ProjectContext = { name: string; access: ProposalAccess };
// No shell expression is generated. TOML and YAML use only JSON-compatible
// quoted string arrays. Never expand environment variables or relative paths.
export function helperFolder(value: string) {
  let path = value.trim();
  if (!path) return "/absolute/path/";
  if (/^[a-zA-Z]:[\\/]/.test(path)) path = path.replaceAll("\\", "/");
  if (
    !/^(?:[a-zA-Z]:)?\/(?!\/)/.test(path) ||
    /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069`"'$%<>|*?\\]/.test(path) ||
    path.slice(2).includes(":") ||
    path.length > 500 ||
    path.endsWith(".mjs") ||
    path.split("/").some((part) => part === "." || part === "..")
  )
    return;
  return path.endsWith("/") ? path : path + "/";
}
export function clientConfig(client: Client, folder: string, context?: ProjectContext) {
  const prefix = helperFolder(folder);
  if (!prefix) return;
  const name = context ? "atlas" : "atlas-setup";
  const args = [
    prefix + "atlas-mcp.mjs",
    ...(context
      ? [
          "--context",
          prefix + context.name,
          ...(context.access === "read" ? [] : ["--propose", context.access]),
        ]
      : ["--setup"]),
  ];
  const entry = { command: "node", args };
  const servers = { [name]: entry };
  if (client === "Codex")
    return "[mcp_servers." + name + ']\ncommand = "node"\nargs = ' + JSON.stringify(args);
  if (client === "Hermes")
    return "mcp_servers:\n  " + name + ':\n    command: "node"\n    args: ' + JSON.stringify(args);
  return JSON.stringify(client === "OpenClaw" ? { mcp: { servers } } : { mcpServers: servers }, null, 2);
}
