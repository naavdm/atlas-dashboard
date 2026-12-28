import type { Volume } from "../shared/connections";
import { object, SourceFailure, type Adapter } from "./common";

// Drive returns decimal strings, Microsoft Graph and Dropbox return JSON numbers.
// Never collapse missing capacity into zero. Reject a rounded or partial byte count.
function bytes(n: unknown) {
  const num = typeof n === "string" && /^\d{1,16}$/.test(n) ? Number(n) : n;
  if (typeof num !== "number" || !Number.isSafeInteger(num) || num < 0)
    throw new SourceFailure("The service did not return a reliable storage total for this account.");
  return num;
}
const optional = (v: unknown) => (v == null ? null : bytes(v));
function volume(
  scope: Volume["scope"],
  raw: unknown,
  total?: unknown,
  trash?: unknown,
  free?: unknown,
): Volume {
  const used = bytes(raw);
  const limit = optional(total);
  return {
    scope,
    used,
    limit,
    trash: optional(trash),
    remaining: optional(free) ?? (limit === null ? null : Math.max(limit - used, 0)),
  };
}

// The explicit ID route avoids automatic default-drive provisioning on /me/drive.
// Never enumerate files, look up accounts, update sharing or request a new drive.
export const cloudStorage: Adapter = async ({ config, target, get, warnings }) => {
  const capacity: Volume[] = [];
  let summary: string;
  if (config.source === "oneDrive") {
    const drive = object(
      await get("https://graph.microsoft.com/v1.0/drives/" + encodeURIComponent(target) + "?$select=quota"),
    );
    const q = object(drive.quota);
    capacity.push(volume("Microsoft storage", q.used, q.total, q.deleted, q.remaining));
    summary = "Existing drive · Personal quotas can cover several Microsoft services.";
  } else if (config.source === "googleDrive") {
    const about = object(await get("https://www.googleapis.com/drive/v3/about?fields=storageQuota"));
    const q = object(about.storageQuota);
    capacity.push(volume("Google account or pool", q.usage, q.limit));
    if (q.usageInDrive != null)
      capacity.push(volume("Drive files", q.usageInDrive, null, q.usageInDriveTrash));
    summary = "Google storage includes other services and may reflect a shared pool.";
  } else if (config.source === "dropbox") {
    const data = object(await get("https://api.dropboxapi.com/2/users/get_space_usage"));
    const allocation = object(data.allocation);
    switch (allocation[".tag"]) {
      case "individual":
        capacity.push(volume("Dropbox account", data.used, allocation.allocated));
        summary = "Personal Dropbox storage.";
        break;
      case "team":
        // Member usage and team usage have different denominators. Display
        // them separately. An alert-only threshold is not a storage limit.
        capacity.push(volume("Team member", data.used));
        capacity.push(volume("Whole team", allocation.used, allocation.allocated));
        summary = "Account usage and shared team capacity. Individual restrictions may apply.";
        break;
      default:
        capacity.push(volume("Dropbox account", data.used));
        summary = "Dropbox usage. No recognized storage allocation.";
    }
  } else throw new SourceFailure("Choose a supported cloud storage source.");
  if (!capacity.some((v) => v.limit !== null))
    warnings.push("A quota limit was not reported. Only observed amounts are shown.");
  return { summary, capacity, items: [] };
};
