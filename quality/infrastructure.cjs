const { run, expect, assert, live, preload } = require("./harness.cjs");
const id = () => crypto.randomUUID();
run(async ({ p, visit, button, label, shot, get, post, ep, ready, restart }) => {
  const layout = await get(ep("home-layouts"));
  const names = ["storage", "weather", "resources", "backups", "network", "uptime"];
  const prefs = layout.preferences;
  prefs.layout.hidden = Object.values(prefs.layout.lanes)
    .flat()
    .filter((k) => !names.includes(k));
  prefs.layout.lanes = {
    left: ["storage", "network", ...prefs.layout.hidden],
    center: ["resources", "backups"],
    right: ["weather", "uptime"],
  };
  await post(ep("home-layouts"), { expectedRevision: layout.revision, preferences: prefs });
  await post(ep("recovery"), { action: "snapshot", label: "Before transfer" });
  for (const [source, target, label] of [
    ["weather", "52.37, 4.9", "Amsterdam"],
    ["site", live ? "https://github.com" : "https://status.example.org/health", "Website"],
  ]) {
    const result = await post(ep("connections"), {
      action: "connect",
      config: { id: id(), source, target, enabled: true, label, history: source === "site", minutes: 60 },
    });
    assert.equal(result.sources.at(-1).error, null);
  }
  await visit("/");
  await expect(p.locator(".ac-uptime")).toContainText("100% passed");
  await expect(p.locator(".ac-weather")).toContainText("°C");
  await expect(p.locator(".ac-network")).toContainText("IPv4");
  await button("Verify latest backup").click();
  await expect(p.locator(".ac-backups")).toContainText("Verified");
  await shot("infrastructure");
  await button("Backups").click();
  await p.getByText("Before transfer", { exact: true }).waitFor();
  await p.getByRole("combobox", { name: "Weather units", exact: true }).selectOption("F");
  await restart();
  await visit("/#home");
  await expect(p.locator(".ac-weather")).toContainText("°F");
  await expect(p.locator(".ac-uptime")).toContainText("100% passed");
  console.log(
    "City weather, HTTPS history, resource cards and rechecking real local recovery checksums passed",
  );
}, { env: live ? {} : { NODE_OPTIONS: preload("status-sources.mjs") } }).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
