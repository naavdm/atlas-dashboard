// Runs before the application bundle: one continuous screen across startup stages.
(() => {
  const screen = document.getElementById("atlas-launch");
  const root = document.getElementById("root");
  if (!screen || !root) return;
  // Start the same-origin workspace read as the entry point downloads.
  // Never write this response to disk and never let a rejection escape.
  if (typeof AbortSignal.timeout === "function") {
    window.atlasFirstRead = fetch("/api/companies", { signal: AbortSignal.timeout(10000) }).catch(() => null);
  }
  let start = performance.now();
  let finishing = false;
  let revealTimer,
    removeTimer,
    launch = 0;
  const retry = document.getElementById("atlas-launch-retry");
  retry?.addEventListener("click", () => window.location.reload());
  let watchdog;
  const watch = () =>
    window.setTimeout(() => {
      if (finishing) return;
      const message = document.getElementById("atlas-launch-message");
      if (message) message.textContent = "This is taking longer than usual. Please try again.";
      if (retry) retry.hidden = false;
    }, 20000);
  watchdog = watch();
  // Keep the dashboard covered on a broken stylesheet, including on upgrade.
  let broken = false;
  // A static import can fail before the root has had a chance to mount.
  window.addEventListener(
    "error",
    (event) => {
      if (event.target?.id === "atlas-entry" || event.target?.id === "atlas-styles")
        document.dispatchEvent(new Event("atlas:launch-failed"));
    },
    true,
  );
  document.addEventListener("atlas:launch-failed", () => {
    broken = true;
    window.clearTimeout(watchdog);
    const message = document.getElementById("atlas-launch-message");
    if (message) message.textContent = "Couldn’t load Home. Check your connection and try again.";
    if (retry) retry.hidden = false;
  });
  document.addEventListener("atlas:launch-start", () => {
    if (document.documentElement.dataset.atlasLaunch === "loading") return;
    launch++;
    finishing = false;
    window.clearTimeout(revealTimer);
    window.clearTimeout(removeTimer);
    start = performance.now();
    window.clearTimeout(watchdog);
    watchdog = watch();
    screen.hidden = false;
    screen.removeAttribute("aria-hidden");
    root.setAttribute("inert", "");
    root.setAttribute("aria-hidden", "true");
    document.documentElement.dataset.atlasLaunch = "loading";
    const message = document.getElementById("atlas-launch-message");
    if (message) message.textContent = "Preparing your workspace";
    if (retry) retry.hidden = true;
  });
  document.addEventListener("atlas:launch-ready", async () => {
    if (finishing || broken) return;
    finishing = true;
    window.clearTimeout(watchdog);
    // Keep an imminent font swap behind the launch overlay. A missing font
    // must not strand the user or keep the rest of the app from opening.
    const current = launch;
    if (document.fonts?.status === "loading") {
      let timer;
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => {
          timer = window.setTimeout(resolve, 220);
        }),
      ]);
      window.clearTimeout(timer);
    }
    if (launch !== current || broken) return;
    revealTimer = window.setTimeout(
      () => {
        root.removeAttribute("inert");
        root.removeAttribute("aria-hidden");
        document.documentElement.dataset.atlasLaunch = "leaving";
        screen.setAttribute("aria-hidden", "true");
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        removeTimer = window.setTimeout(
          () => {
            if (finishing) {
              screen.hidden = true;
              delete document.documentElement.dataset.atlasLaunch;
            }
          },
          reduced ? 0 : 550,
        );
      },
      Math.max(0, 550 - (performance.now() - start)),
    );
  });
})();
