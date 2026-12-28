import { createHash } from "node:crypto";
import { z } from "zod";
import { csvRecords } from "../shared/csv";
import { connectionPayload, type UsageRow } from "../shared/connections";
import { counted } from "../shared/wording";

const instant = z.iso.datetime({ offset: true });
function number(s: string) {
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(s)) return null;
  const n = Number(s.replaceAll(",", ""));
  return Number.isSafeInteger(n) && n <= 1e12 ? n : null;
}

// One personal export. Never send user names, event metadata or the billing
// CSV to the UI. Cost in a subscription export is not necessarily a charge.
export function readCursor(body: string, now = Date.now()) {
  const rows = csvRecords(body.replace(/^\uFEFF/, ""), 48, 10000);
  const columns = rows.shift()?.map((s) => s.trim().toLowerCase()) ?? [];
  if (
    new Set(columns).size !== columns.length ||
    !columns.includes("model") ||
    !columns.includes("total tokens")
  )
    throw Error();
  const when = columns.includes("date") ? "date" : "date (utc)";
  if (!columns.includes(when)) throw Error();
  const index = new Map(columns.map((v, i) => [v, i]));
  const usage = new Map<string, UsageRow>();
  let missing = 0,
    partial = 0,
    duplicates = 0;
  const identities = new Set<string>();
  const warnings = [
    "Token counts from a personal export. No inferred charges, session links or API call counts.",
  ];
  for (const row of rows) {
    if (row.length !== columns.length) throw Error();
    const value = (k: string) => row[index.get(k) ?? -1]?.trim() ?? "";
    const user = JSON.stringify(
      ["user", "email", "user email", "user id"].map((k) => value(k).toLowerCase()),
    );
    identities.add(user);
    if (identities.size > 1) throw Error();
    const raw = value(when);
    const total = number(value("total tokens"));
    const model = value("model");
    if (
      total === null ||
      total === 0 ||
      !instant.safeParse(raw).success ||
      Date.parse(raw) > now + 60000 ||
      !model ||
      model.length > 100 ||
      !/^[^\x00-\x1f\x7f]+$/.test(model)
    ) {
      missing++;
      continue;
    }
    const at = new Date(raw).toISOString();
    const input = number(value("input (w/o cache write)"));
    const write = number(value("input (w/ cache write)"));
    const read = number(value("cache read"));
    const output = number(value("output tokens"));
    const reconciled =
      input !== null &&
      output !== null &&
      write !== null &&
      read !== null &&
      input + write + read + output === total;
    const id =
      "cursor:" +
      createHash("sha256")
        .update(JSON.stringify([at, model, input, write, read, output, total]))
        .digest("hex");
    if (usage.has(id)) {
      duplicates++;
      continue;
    }
    if (!reconciled) partial++;
    usage.set(id, {
      id,
      at,
      provider: "Cursor",
      model,
      agent: "",
      project: "",
      session: "",
      total,
      input: reconciled ? input : null,
      output: reconciled ? output : null,
      cacheRead: reconciled ? read : null,
      cacheWrite: reconciled ? write : null,
      reasoning: null,
      cost: null,
      calls: null,
      tools: null,
      kind: "unknown",
    });
  }
  if (!usage.size && rows.length) throw Error();
  if (duplicates)
    warnings.push(counted(duplicates, "identical row") + " skipped. Check overlapping exports.");
  if (partial)
    warnings.push(
      counted(partial, "row") + " with missing or inconsistent details. Only the reported total is counted.",
    );
  if (missing)
    warnings.push(counted(missing, "row") + " missing a valid date, model or positive total. Excluded.");
  return connectionPayload.parse({
    summary: counted(usage.size, "Cursor event"),
    warnings,
    usage: [...usage.values()].sort((a, b) => b.at.localeCompare(a.at)),
  });
}
