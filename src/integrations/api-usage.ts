import type { ApiReader as Format } from "../shared/api-recording";
import { counted } from "../shared/wording";
import { isDeepStrictEqual } from "node:util";
import { observedBreakdown } from "../shared/reading-copies";
import { connectionPayload, type UsageRow } from "../shared/connections";
import { responseReading } from "./api-receipt";

export function readApiUsage(format: Format, text: string) {
  const content = text.replace(/^\uFEFF/, "").trim();
  let entries: unknown[];
  try {
    const input = JSON.parse(content);
    entries = Array.isArray(input) ? input : [input];
  } catch {
    const lines = content.split("\n").filter((s) => s.trim());
    if (lines.length > 5000) throw Error();
    entries = lines.map((s) => JSON.parse(s));
  }
  if (!entries.length || entries.length > 5000) throw Error();
  const unique = new Map<string, UsageRow>();
  const upstreams = new Map<string, string>();
  for (const entry of entries) {
    const wrapper = typeof entry === "object" && entry !== null && "response" in entry ? entry : null;
    const row = responseReading(format, wrapper ? wrapper.response : entry, wrapper ?? {});
    if (row.upstream) {
      const generation = upstreams.get(row.upstream);
      if (generation && generation !== row.id) throw Error();
      upstreams.set(row.upstream, row.id);
    }
    const prev = unique.get(row.id);
    if (prev) {
      const detail = observedBreakdown(prev, row);
      if (!detail || !isDeepStrictEqual({ ...prev, ...detail }, { ...row, ...detail })) throw Error();
      Object.assign(row, detail);
    }
    unique.set(row.id, row);
  }
  return connectionPayload.parse({
    usage: [...unique.values()].sort((a, b) => b.at.localeCompare(a.at)),
    summary: counted(unique.size, "recorded API response"),
    warnings: [
      format === "openrouterFile"
        ? "Native counters. Charges show reported USD credits only when BYOK is explicitly off. Upstream fees and credit purchases are excluded."
        : "Local file only. Each response counts once. Charges are unavailable. Avoid overlapping usage from other readers.",
      ...(entries.length > unique.size
        ? [entries.length - unique.size + " identical records counted once."]
        : []),
    ],
  });
}
