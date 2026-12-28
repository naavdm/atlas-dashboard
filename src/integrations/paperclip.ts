import { digest } from "../files";
import type { CompanySummary } from "../shared/connections";
import { counted } from "../shared/wording";
import { clean, list, SourceFailure, type Context, type Obj } from "./common";

function number(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new SourceFailure("Paperclip did not include complete cost counters.");
  return value;
}

export async function paperclip({ config, target, get, warnings }: Context) {
  const base = "http://127.0.0.1:" + (config.paperclipPort ?? 3100) + "/api/companies/" + target;
  const members: CompanySummary["members"] = [];
  const idFor = (id: unknown) => {
    if (typeof id !== "string" || !id.trim()) throw new SourceFailure("Missing agent ID in Paperclip.");
    return digest([target, id]).slice(0, 32);
  };
  const seen = new Set<string>();
  const check = (row: Obj) => {
    if (row.companyId !== undefined && row.companyId !== target)
      throw new SourceFailure("A Paperclip entry did not match the selected company.");
  };
  function add(raw: unknown, parent: string, level: number) {
    for (const node of list(raw)) {
      check(node);
      const id = idFor(node.id);
      if (level > 100 || seen.has(id) || members.length >= 1500)
        throw new SourceFailure(
          "Check the reporting structure. Atlas accepts 1,500 unique agents and 100 levels.",
        );
      seen.add(id);
      const name = clean(node.name, 120);
      if (!name) throw new SourceFailure("Paperclip returned an unnamed agent.");
      members.push({
        id,
        parent,
        level,
        name,
        role: clean(node.role, 64),
        state: clean(node.status, 40) || "unknown",
      });
      if (node.reports != null) add(node.reports, id, level + 1);
    }
  }
  // The lean org view excludes agent configurations and credentials.
  add(await get(base + "/org"), "", 0);
  const company: CompanySummary = { members };
  if (config.paperclipCost) {
    const to = new Date(),
      from = new Date(+to - 30 * 86400000);
    const interval = { from: from.toISOString(), to: to.toISOString() };
    try {
      const data = list(await get(base + "/costs/by-agent-model?" + new URLSearchParams(interval)));
      if (data.length > 3000) throw Error();
      const names = new Map(members.map((m) => [m.id, m.name]));
      company.costs = {
        ...interval,
        rows: data.map((entry) => {
          check(entry);
          const id = idFor(entry.agentId);
          return {
            id,
            name: names.get(id) ?? clean(entry.agentName, 120),
            provider: clean(entry.provider, 100),
            model: clean(entry.model, 100),
            biller: clean(entry.biller, 100),
            kind: clean(entry.billingType, 64),
            cents: number(entry.costCents),
            input: number(entry.inputTokens),
            cached: number(entry.cachedInputTokens),
            output: number(entry.outputTokens),
          };
        }),
      };
    } catch {
      warnings.push(
        "Paperclip costs unavailable. Check company permissions and support for the by-agent-model summary.",
      );
    }
  }
  return {
    company,
    summary:
      counted(members.length, "agent") +
      " · " +
      members.filter((m) => m.state === "running").length +
      " running",
    items: [],
  };
}
