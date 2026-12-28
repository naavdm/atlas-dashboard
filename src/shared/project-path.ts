// Canonical input for directory fingerprints. Match the same string in the
// approved source reader and project editor without inspecting a directory.
export function projectAncestors(path: unknown): string[] {
  if (typeof path !== "string" || path.length > 4096 || /[\x00-\x1f\x7f]/.test(path)) return [];
  let value = path;
  // Absolute drive and UNC paths. Extended-length win32 names are common in Codex.
  if (/^\\\\\?\\UNC\\/i.test(value)) value = "\\\\" + value.slice(8);
  else if (/^\\\\\?\\[a-z]:\\/i.test(value)) value = value.slice(4);
  const drive = /^[A-Za-z]:[\\/]/.test(value);
  const share = /^\\\\[^\\/]/.test(value);
  if (!drive && !share && !value.startsWith("/")) return [];
  const windows = drive || share;
  if (windows) value = value.replace(/\\/g, "/").toLowerCase();
  const parts = value.split("/").filter((part) => part && part !== ".");
  if (parts.some((part) => part === "..")) return [];
  if (windows && parts.slice(drive ? 1 : 0).some((part) => /[<>:"|?*]|[. ]$/.test(part))) return [];
  const prefix = drive ? "" : share ? "//" : "/";
  const roots: string[] = [];
  const minimum = drive ? 1 : share ? 2 : 0;
  // Never fingerprint a whole drive/share or the filesystem root.
  while (parts.length > minimum && roots.length < 24) {
    roots.push(prefix + parts.join("/"));
    parts.pop();
  }
  return roots;
}

// No credentials, ports, query strings, local filesystem paths or arbitrary
// URL targets. Only canonical public forge identifiers. GitLab subgroups work.
export function canonicalRepository(remote: unknown): string {
  if (typeof remote !== "string" || remote.length > 512) return "";
  const raw = remote
    .trim()
    .replace(/^git@(github\.com|gitlab\.com|bitbucket\.org):/i, "$1/")
    .replace(/^(?:https:\/\/|ssh:\/\/git@)/i, "")
    .replace(/\/$/, "")
    .replace(/\.git$/i, "")
    .toLowerCase();
  const [host, ...parts] = raw.split("/");
  if (!["github.com", "gitlab.com", "bitbucket.org"].includes(host)) return "";
  if (parts.length < 2 || parts.length > (host === "gitlab.com" ? 14 : 2)) return "";
  if (parts.some((p) => !/^[a-z0-9._-]{1,140}$/.test(p) || p === "." || p === ".." || p === "-")) return "";
  return raw;
}
