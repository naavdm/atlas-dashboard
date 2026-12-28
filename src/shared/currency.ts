import { z } from "zod";

// Monetary input, price sheets and exported records stay in USD. Conversion
// is a per-device display preference with a user-entered reference rate.
export const currencies = [
  "USD",
  "EUR",
  "GBP",
  "AUD",
  "BRL",
  "CAD",
  "CHF",
  "CNY",
  "CZK",
  "DKK",
  "HKD",
  "HUF",
  "IDR",
  "ILS",
  "INR",
  "JPY",
  "KRW",
  "MXN",
  "MYR",
  "NOK",
  "NZD",
  "PHP",
  "PLN",
  "RON",
  "SEK",
  "SGD",
  "THB",
  "TRY",
  "TWD",
  "UAH",
  "ZAR",
] as const;
export const displayRate = z
  .object({
    currency: z.enum(currencies),
    perUsd: z.number().finite().min(0.00000001).max(1000000000),
    saved: z.number().int().nonnegative().max(8640000000000000),
  })
  .strict()
  .refine((c) => c.currency !== "USD" || c.perUsd === 1);
export type Rate = z.infer<typeof displayRate>;
export function formatMoney(override?: Rate | null, locale?: string) {
  const code = override?.currency ?? "USD";
  const factor = code === "USD" ? 1 : override!.perUsd;
  const make = (digits: number) =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      currencyDisplay: code === "USD" ? "symbol" : "code",
      maximumFractionDigits: digits,
    });
  const standard = make(2),
    precise = make(5);
  const prefix = code === "USD" ? "" : "≈ ";
  return (usd: number) => {
    const amount = usd * factor;
    if (!Number.isFinite(amount)) return "—";
    if (amount > 0 && amount < 1e-5) return prefix + "<" + precise.format(1e-5);
    return prefix + (Math.abs(amount) >= 1 || amount === 0 ? standard : precise).format(amount);
  };
}
