import { test } from "node:test";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";
import assert from "node:assert/strict";
const { starterIds, starterHome } = await moduleAt("src/shared/atlas-setup.ts");
const { cards, cardIds } = await moduleAt("src/shared/cards.ts");
const { homeWidgetIds, upgradeLayout, isSharedLayout, isSharedHome, settingChoices } = await moduleAt(
  "src/shared/atlas-home-preferences.ts",
);
test("every starter has each widget once and every display choice is valid", () => {
  assert.equal(cardIds.length, 42);
  for (const name of starterIds) {
    const prefs = starterHome(name);
    assert(isSharedHome(prefs), name);
    assert.equal(new Set(Object.values(prefs.layout.lanes).flat()).size, homeWidgetIds.length);
    for (const id of cardIds) {
      for (const choice of Object.keys(cards[id].options)) {
        assert(settingChoices[id].includes(choice));
        assert(isSharedLayout({ ...prefs.layout, settings: { [id]: [choice] } }));
      }
    }
  }
});
test("migration keeps every earlier layout, size, order, setting and hidden item unchanged", () => {
  for (let n = 5; n < homeWidgetIds.length; n++) {
    const ids = homeWidgetIds.slice(0, n).reverse();
    const before = {
      lanes: { left: ids.slice(0, 2), center: ids.slice(2, 4), right: ids.slice(4) },
      hidden: ["deadline"],
      sizes: { year: "small" },
      settings: { note: ["mono"] },
    };
    const next = upgradeLayout("", before);
    assert(isSharedLayout(next));
    assert.deepEqual(next.sizes, before.sizes);
    assert.deepEqual(next.settings, before.settings);
    assert.deepEqual(next.hidden, ["deadline", ...homeWidgetIds.slice(n)]);
    for (const lane of Object.keys(before.lanes))
      assert.deepEqual(
        next.lanes[lane].filter((w) => ids.includes(w)),
        before.lanes[lane],
      );
    assert.deepEqual(upgradeLayout("", next), next);
  }
});
test("system and activity are workspace scoped and withhold host information in preview", async (t) => {
  const { send } = await isolated(t, "developer");
  assert((await send("system")).memory > 0);
  assert((await send("activity")).some((e) => e.action === "Saved Home layout"));
  await send("/api/workspace/atlas/owner/system/other", undefined, 404);
  const old = process.env.ATLAS_PREVIEW;
  try {
    process.env.ATLAS_PREVIEW = "1";
    const row = await send("system");
    for (const k of ["memory", "free", "disk", "rss", "cpu", "cpus", "available"]) assert.equal(row[k], null);
  } finally {
    if (old) process.env.ATLAS_PREVIEW = old;
    else delete process.env.ATLAS_PREVIEW;
  }
});
test("every widget supports independent content and styling, preserves legacy choices and resets cleanly", async () => {
  const { appearance, contentControls, validSettings, widgetControls, defaultSetting } = await moduleAt(
    "src/shared/atlas-home-preferences.ts",
  );
  const { setWidgetChoices, decodeLayout } = await moduleAt("src/components/home/home-layout.ts");
  const { exportLayout } = await moduleAt("src/components/home/home-templates.ts");
  const base = decodeLayout(starterHome("developer").layout);
  let result = base;
  for (const id of homeWidgetIds) {
    const initial = defaultSetting(id);
    assert.equal(initial.length, 1);
    assert(contentControls(id).length > 0, id);
    for (const choice of settingChoices[id]) {
      assert(validSettings({ [id]: [choice] }));
      for (const group of [...contentControls(id), ...appearance]) {
        for (const value of Object.keys(widgetControls[group][1]).filter((v) => v !== "default")) {
          assert(validSettings({ [id]: [choice, group + ":" + value] }), id + group);
        }
      }
    }
    const tokens = [
      ...initial,
      ...[...contentControls(id), ...appearance].map(
        (g) => g + ":" + Object.keys(widgetControls[g][1]).find((k) => k !== "default"),
      ),
    ];
    result = setWidgetChoices(result, id, tokens);
    assert.deepEqual(result.settings[id], tokens);
  }
  assert(isSharedLayout(result));
  assert.deepEqual(decodeLayout(result), result);
  assert(!exportLayout(result).includes("accent:"));
  for (const id of homeWidgetIds) result = setWidgetChoices(result, id, defaultSetting(id));
  assert.equal(result.settings, undefined);
  for (const invalid of [
    ["open", "accent:mint", "accent:ice"],
    ["open", "rows:10"],
    ["open", "ice"],
    ["open", "accent:default"],
    ["open", "accent:constructor"],
    ["open", "__proto__:ice"],
    ["open", "surface:tint:ink"],
    ["open", "today"],
    ["open", null],
    ["open", "accent:custom"],
  ]) {
    assert(!validSettings({ todos: invalid }));
    assert.equal(setWidgetChoices(base, "todos", invalid), base);
  }
});

test("styles copy only visual choices across all widgets, including theme resets", async () => {
  const { contentControls, widgetControls } = await moduleAt("src/shared/atlas-home-preferences.ts");
  const { builtIns, styleOf, restyle, applyStyle, isStyle, parsePresets } = await moduleAt(
    "src/components/home/widget-styles.ts",
  );
  const { setWidgetChoices, decodeLayout } = await moduleAt("src/components/home/home-layout.ts");
  let layout = {
    ...decodeLayout(starterHome("developer").layout),
    hidden: [],
    geometry: { tracks: { left: 2 }, heights: { todos: 330 }, dials: { year: 3 } },
  };
  const originals = {};
  for (const id of homeWidgetIds) {
    const content = [
      settingChoices[id].at(-1),
      ...contentControls(id).map(
        (key) => key + ":" + Object.keys(widgetControls[key][1]).find((k) => k !== "default"),
      ),
    ];
    originals[id] = content;
    layout = setWidgetChoices(layout, id, [
      ...content,
      "accent:gold",
      "surface:clear",
      "spacing:tight",
      "corner:soft",
      "title:bold",
    ]);
  }
  const snapshot = structuredClone(layout);
  for (const preset of builtIns) {
    assert(isStyle(preset.style));
    const draft = restyle(layout.settings.todos, preset.style);
    assert.deepEqual(styleOf(draft), preset.style);
    const result = applyStyle(layout, "todos", draft, homeWidgetIds);
    assert(isSharedLayout(result));
    for (const id of homeWidgetIds)
      assert.deepEqual(result.settings[id], [...originals[id], ...preset.style], id);
    assert.deepEqual({ ...result, settings: null }, { ...snapshot, settings: null });
    assert.equal(applyStyle(result, "todos", draft, homeWidgetIds), result);
  }
  assert.deepEqual(layout, snapshot);
  const partial = applyStyle(
    { ...layout, hidden: ["twin"] },
    "todos",
    ["today", "meta:off", "accent:ice"],
    ["twin", "projects", "projects"],
  );
  assert.deepEqual(partial.settings.projects, [...originals.projects, "accent:ice"]);
  assert.deepEqual(partial.settings.twin, layout.settings.twin);
  assert.deepEqual(partial.settings.todos, layout.settings.todos);
  const saved = [{ name: "My settings", style: styleOf(layout.settings.todos) }];
  assert.deepEqual(parsePresets(JSON.stringify(saved)), saved);
  for (const style of [
    ["meta:off"],
    ["accent:rose", "accent:ice"],
    ["accent:constructor"],
    ["open"],
    null,
    [null],
  ]) {
    assert(!isStyle(style));
    assert.throws(() => parsePresets(JSON.stringify([{ name: "Unsafe", style }])));
  }
  for (const data of [[...saved, ...saved], [{ name: "theme", style: [] }], [{ name: " ", style: [] }], {}])
    assert.throws(() => parsePresets(JSON.stringify(data)));
});

test("appearance libraries validate device data, preserve other designs and limit untrusted colors", async () => {
  const { defaults, activeDesign, saveDesign, themeLibrary, themeLimit, tone } =
    await moduleAt("src/studio/appearance.ts");
  const empty = { active: null, items: [] };
  const design = defaults("aurora");
  assert.deepEqual(themeLibrary.parse(undefined), empty);
  const first = saveDesign(empty, "  My desk  ", design, null);
  assert.equal(first.active, "My desk");
  for (const bad of ["", "   ", "a".repeat(33), "Ion", "Aurora", "my DESK"])
    assert.equal(typeof saveDesign(first, bad, design, null), "string");
  const other = saveDesign(first, "Night", defaults("ion"), "My desk");
  const next = saveDesign(other, "Night", { ...design, spacing: "roomy" }, "Night");
  assert.equal(next.items.length, 2);
  assert.deepEqual(next.items[0], first.items[0]);
  assert.equal(activeDesign(next).spacing, "roomy");
  assert.deepEqual(themeLibrary.parse(JSON.parse(JSON.stringify(next))), next);
  for (const invalid of [
    { accent: "url(remote)" },
    { background: "not a color" },
    { scale: 0 },
    { radius: 99 },
    { texture: "image" },
    { font: "var(--custom)" },
  ]) {
    assert.deepEqual(
      themeLibrary.parse({
        active: "Invalid",
        items: [{ name: "Invalid", design: { ...design, ...invalid } }],
      }),
      empty,
    );
  }
  assert.deepEqual(themeLibrary.parse({ ...next, active: "Other" }), empty);
  let full = empty;
  for (let i = 0; i < themeLimit; i++) full = saveDesign(full, "Theme " + i, design, null);
  assert.equal(typeof saveDesign(full, "Extra", design, null), "string");
  assert.equal(saveDesign(full, "Theme 1", design, "Theme 1").items.length, themeLimit);
  assert.equal(tone("#ffffff", "background"), "#1e1e1e");
  assert.equal(tone("#49e1f7", "accent"), "#49e1f7");
  assert.notEqual(tone("#000000", "accent"), "#000000");
});
