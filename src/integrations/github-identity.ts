import { digest } from "../files";
import { item, type Obj } from "./common";

// A repository path and issue number can both be reused. Bind the link
// to GitHub's immutable object ID, without sending the ID to the browser.
// Prefer the database ID so a change to the format of node IDs is harmless.
export function githubIdentity(row: Obj) {
  const { id, node_id: node } = row;
  const value =
    (typeof id === "number" && Number.isSafeInteger(id) && id > 0) ||
    (typeof id === "string" && /^[1-9]\d{0,29}$/.test(id))
      ? ["id", String(id)]
      : typeof node === "string" && /^[a-zA-Z0-9_=-]{4,200}$/.test(node)
        ? ["node", node]
        : undefined;
  return value && digest(["github", ...value]).slice(0, 24);
}

export function githubWorkKey(target: string, kind: "issue" | "review", row: Obj) {
  const identity = githubIdentity(row);
  if (!identity || typeof row.number !== "number" || !Number.isSafeInteger(row.number) || row.number < 1)
    return;
  // Keep the old digest solely as a locator for an owner-reviewed re-link.
  const locator = digest(["github", target, item(kind, "Work", row.number).key]);
  return locator + "." + identity;
}
