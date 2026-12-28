// Optional, offline reference prices. Keep past editions immutable so saved
// effective dates cannot silently change when a newer catalog ships.
export const priceEdition = "2026-12-16" as const;
type Price = {
  source: string;
  provider: string;
  model: string;
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  cacheWrite1h?: number | null;
  catalog?: string;
  note?: string;
};
type Model = Pick<Price, "source" | "provider" | "model">;
type Reference = {
  url: string;
  label: string;
  amounts: Pick<Price, "input" | "output" | "cacheRead" | "cacheWrite" | "cacheWrite1h">;
};
const openAI: Record<string, [number, number, number]> = {
  // Regular text processing, standard tier / short context, USD per million.
  // Cache writes have multiple durations. Do not price ambiguous writes.
  "gpt-6.3-astra": [8, 40, 0.4],
  "gpt-6.2-sol": [2, 10, 0.1],
  "gpt-6.1-terra": [1, 5, 0.05],
  "gpt-6-luna": [0.1, 0.5, 0.01],
  "gpt-5.5": [5, 30, 0.5],
  "gpt-5.4": [2.5, 15, 0.25],
  "gpt-5.3-codex": [1.75, 14, 0.175],
  "gpt-5.2-codex": [1.75, 14, 0.175],
  "gpt-5.2": [1.75, 14, 0.175],
  "gpt-5-mini": [0.25, 2, 0.025],
};
const claude: Record<string, [number, number, number, number, number]> = {
  "claude-opus-5-5": [4, 20, 0.2, 5, 8],
  "claude-sonnet-5-5": [2, 10, 0.1, 2.5, 4],
  "claude-opus-5": [5, 25, 0.5, 6.25, 10],
  "claude-sonnet-5": [2, 10, 0.2, 2.5, 4],
  "claude-opus-4-8": [5, 25, 0.5, 6.25, 10],
  "claude-opus-4-7": [5, 25, 0.5, 6.25, 10],
  "claude-opus-4-6": [5, 25, 0.5, 6.25, 10],
  "claude-opus-4-5": [5, 25, 0.5, 6.25, 10],
  "claude-sonnet-4-6": [3, 15, 0.3, 3.75, 6],
  "claude-sonnet-4-5": [3, 15, 0.3, 3.75, 6],
  "claude-haiku-4-5": [1, 5, 0.1, 1.25, 2],
};
export function referencePrice({ source, provider, model }: Model): Reference | undefined {
  const name = provider.trim().toLowerCase();
  if (
    ["openai", "openai-codex"].includes(name) &&
    ["openai", "codex", "hermes", "agentFeed", "local"].includes(source)
  ) {
    const key = model.replace(/-\d{4}-\d\d-\d\d$/, "");
    if (!Object.hasOwn(openAI, key)) return;
    const [input, output, cacheRead] = openAI[key];
    return {
      label: "OpenAI · Standard text",
      url: key.startsWith("gpt-6")
        ? "https://developers.openai.com/api/docs/pricing"
        : "https://developers.openai.com/api/docs/models/" + key,
      amounts: { input, output, cacheRead, cacheWrite: null },
    };
  }
  if (name === "anthropic" && ["claude", "anthropic", "hermes", "agentFeed", "local"].includes(source)) {
    const key = model.replace(/-\d{8}$/, "");
    if (!Object.hasOwn(claude, key)) return;
    const [input, output, cacheRead, cacheWrite, cacheWrite1h] = claude[key];
    return {
      label: "Anthropic · Standard text",
      url: "https://platform.claude.com/docs/en/about-claude/pricing",
      amounts: { input, output, cacheRead, cacheWrite, cacheWrite1h },
    };
  }
}

export function validEdition(rate: Price) {
  if (!rate.catalog) return true;
  const ref = referencePrice(rate);
  return (
    rate.catalog === priceEdition &&
    !!ref &&
    ref.amounts.input === rate.input &&
    ref.amounts.output === rate.output &&
    ref.amounts.cacheRead === rate.cacheRead &&
    ref.amounts.cacheWrite === rate.cacheWrite &&
    ref.amounts.cacheWrite1h === rate.cacheWrite1h
  );
}

export function priceSource(rate: Price) {
  const reference = rate.catalog && validEdition(rate) && referencePrice(rate);
  return reference ? reference.label + " · checked " + rate.catalog : rate.note || "Custom price";
}
