// Network fixture for the standalone dashboard server. Reject anything else.
globalThis.fetch = async (target, params) => {
  const url = new URL(target);
  if (
    params.method !== "GET" ||
    url.origin !== "https://api.github.com" ||
    url.pathname !== "/users/atlas-test/settings/billing/ai_credit/usage" ||
    params.headers.Authorization !== "Bearer fixture-only-token"
  )
    throw Error("Unexpected request");
  return Response.json({
    user: "atlas-test",
    timePeriod: { year: Number(url.searchParams.get("year")), month: Number(url.searchParams.get("month")) },
    usageItems: [
      {
        product: "Copilot AI Credits",
        unitType: "ai-credits",
        model: "QA model A",
        sku: "Test SKU",
        grossQuantity: 123,
        netQuantity: 0,
        netAmount: 0,
        tokenInput: 12345,
        tokenOutput: 50,
        tokenCacheRead: 0,
      },
      {
        product: "Copilot",
        unitType: "credits",
        model: "QA model B",
        sku: "Test SKU",
        grossQuantity: 75,
        netQuantity: 50,
        netAmount: 0.5,
      },
    ],
  });
};
