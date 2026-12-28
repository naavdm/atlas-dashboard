import { test } from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { discovery, imports } = await moduleAt("src/studio/integration-discovery.ts");

test("Discovery matches brand names, device-specific readings, and general wearable words", () => {
  for (const [q, k] of [
    ["body battery", "garmin"],
    ["HEALTH apple", "apple"],
    ["pixelwatch", "fitbit"],
    ["Galaxy Watch", "samsung"],
    ["Stress", "garmin"],
    ["Whoop", "whoop"],
    ["Oura", "oura"],
    ["HealthKit", "apple"],
  ]) {
    assert.equal(discovery(q, "all").brand, k, q);
  }
  for (const q of ["wearables", "sleep", "heart rate", "personal status"]) {
    const d = discovery(q, "Personal");
    assert.equal(d.twin, true, q);
    assert.equal(d.brand, undefined);
    assert.equal(d.quota || d.calendar, false);
  }
});
test("Search routes stay tied to visible labels and selected categories", () => {
  const match = (q, g = "all", name = "") =>
    discovery(q, g).service(
      "openclaw",
      "OpenClaw",
      { group: "AI", body: "Scheduled automations" },
      "Local reader",
      name,
    );
  assert.equal(match("open-claw"), true);
  assert.equal(match("JÖBS agent"), true);
  assert.equal(match("Helsinki", "AI", "Helsinki team"), true);
  assert.equal(match("Helsinki", "AI"), false);
  assert.equal(match("OpenClaw", "Work"), false);
  assert.equal(match("...", "all"), false);
  assert.equal(match("", "AI"), true);
  assert.equal(match("", "Files"), false);
  assert.equal(discovery("AI Quota", "AI").quota, true);
  assert.equal(discovery("limits claude", "all").quotaSource, "claude");
  assert.equal(discovery("chatgpt allowance", "all").quota, true);
  assert.equal(discovery("AI Quota", "Work").quota, false);
  assert.equal(discovery(".ics", "Files").calendar, true);
  assert.equal(discovery("Calendar", "AI").calendar, false);
  assert.equal(discovery("Apple Health", "Work").twin, false);
  assert.deepEqual(discovery("", "Files").manual, Object.keys(imports));
  assert.deepEqual(discovery("markdown", "Work").manual, ["markdown"]);
  assert.deepEqual(discovery("hours", "Files").manual, ["time"]);
  assert.deepEqual(discovery("billing", "AI").manual, ["costs"]);
});

test("API searches distinguish response files, key limits and organization billing", () => {
  function match(q, key, label, category = "all") {
    const method = key === "openrouter" ? "Token" : "Local export";
    return discovery(q, category).service(key, label, { group: "AI", body: "" }, method);
  }
  for (const [source, brand] of [
    ["openai", "OpenAI"],
    ["anthropic", "Anthropic"],
    ["openrouterFile", "OpenRouter"],
    ["gemini", "Gemini"],
  ]) {
    for (const term of ["API", "tokens", "JSON", "project"]) {
      const q = brand + " " + term;
      assert(match(q, source, brand + " usage file", "AI"), q);
      assert(match(q, source, brand + " usage file", "Files"), q);
      assert(!match(q, source, brand + " usage file", "Work"), q);
    }
  }
  assert(match("OpenRouter quota", "openrouter", "OpenRouter"));
  assert(!match("OpenRouter quota", "openrouterFile", "OpenRouter usage file"));
  assert(!match("OpenRouter tokens", "openrouter", "OpenRouter"));
  assert.deepEqual(discovery("OpenAI API billing", "all").manual, ["costs"]);
});
