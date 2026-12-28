import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { usageOrigin, legacyOrigin, originNames, originCaption } = await moduleAt(
  "src/shared/usage-origin.ts",
);
const { groupBy } = await moduleAt("src/shared/analytics.ts");
const source = (id, label) => ({ config: { id, label } });
const a = "445566aa-1234-4555-bbbb-cccccccccccc";
const b = "445566bb-1234-4555-bbbb-cccccccccccc";
const read = (origin, total, label = "Writer") => ({ origin, label, total });
test("an account link follows an ID through a relabel and cannot be inherited by a replacement", () => {
  const key = usageOrigin(a);
  const names = originNames([source(a, "Writer")]);
  assert.equal(originCaption(names, key), "Writer");
  assert.equal(legacyOrigin(names, "Writer"), key);
  const changed = originNames([source(a, "Builder"), source(b, "Writer")]);
  assert.equal(originCaption(changed, key), "Builder");
  assert.equal(legacyOrigin(changed, "Writer"), usageOrigin(b));
  const next = originNames([source(b, "Writer")]);
  assert.equal(originCaption(next, key), "Unavailable");
  assert.equal(originCaption(next, "Manual"), "Manual");
});
test("identical names, copied captions, prefix collisions and manual records remain distinct", () => {
  const sources = [
    source(a, "Writer"),
    source(b, "Writer"),
    source("new", "Writer · 445566"),
    source("manual", "Manual"),
  ];
  const names = originNames(sources);
  assert.equal(legacyOrigin(names, "Writer"), "unavailable");
  assert.equal(new Set([...names.values(), "Manual"]).size, 5);
  assert.deepEqual(names, originNames([...sources].reverse()));
  const groups = groupBy(
    [read(a, 10), read(b, 80), read(b, 2), read("manual", 3, "Manual"), read(undefined, 5, "Manual")],
    "label",
    "total",
  );
  assert.deepEqual(Object.fromEntries(groups.map((g) => [g.key, g.value])), {
    [usageOrigin(a)]: 10,
    [usageOrigin(b)]: 82,
    [usageOrigin("manual")]: 3,
    Manual: 5,
  });
});
