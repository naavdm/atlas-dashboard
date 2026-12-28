import { creditReport } from "../shared/connections";
import { counted } from "../shared/wording";
import { type Context, SourceFailure, clean, object, list } from "./common";

const bad = () =>
  new SourceFailure("GitHub returned an incomplete billing report. Check the user and requested month.");
function number(value: unknown, token = false) {
  if (value == null) return null;
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 1e14 ||
    (token && !Number.isSafeInteger(value))
  )
    throw bad();
  return value;
}

// Billing reports describe a whole period. Do not turn them into sessions,
// spread tokens over invented dates, or combine with imported API usage.
export async function copilot({ get, target, config, warnings }: Context, now = new Date()) {
  const start = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (config.previousMonth ? 1 : 0), 1),
  );
  const year = start.getUTCFullYear(),
    month = start.getUTCMonth() + 1;
  const url = new URL(
    "https://api.github.com/users/" + encodeURIComponent(target) + "/settings/billing/ai_credit/usage",
  );
  url.searchParams.set("year", String(year));
  url.searchParams.set("month", String(month));
  const response = object(await get(url.href));
  const period = object(response.timePeriod);
  if (
    clean(response.user, 100).toLowerCase() !== target.toLowerCase() ||
    period.year !== year ||
    period.month !== month ||
    period.day != null
  )
    throw bad();
  let ignored = 0;
  const rows = list(response.usageItems).flatMap((row) => {
    if (
      !["credits", "ai-credits"].includes(clean(row.unitType).toLowerCase()) ||
      !/^copilot(?: ai credits)?$/i.test(clean(row.product))
    ) {
      ignored++;
      return [];
    }
    const gross = number(row.grossQuantity),
      net = number(row.netQuantity);
    if (gross === null || net === null || net > gross) throw bad();
    return [
      {
        model: clean(row.model, 100),
        sku: clean(row.sku, 120),
        gross,
        net,
        amount: number(row.netAmount),
        discount: number(row.discountQuantity),
        input: number(row.tokenInput, true),
        output: number(row.tokenOutput, true),
        cacheRead: number(row.tokenCacheRead, true),
        cacheWrite: number(row.tokenCacheWrite, true),
        imageInput: number(row.tokenImageInput, true),
        imageOutput: number(row.tokenImageOutput, true),
      },
    ];
  });
  if (ignored && !rows.length) throw bad();
  if (ignored)
    warnings.push(counted(ignored, "row") + " outside the recognized Copilot credit format omitted.");
  const credits = creditReport.parse({ year, month, rows });
  return {
    summary:
      year +
      "-" +
      String(month).padStart(2, "0") +
      " · " +
      counted(rows.length, "billing line") +
      " · AI Usage",
    items: [],
    credits,
  };
}
