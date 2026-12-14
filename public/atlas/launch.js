// Runs before the application bundle: one continuous screen across startup stages.
(() => {
  const screen = document.getElementById('atlas-launch');
  const root = document.getElementById('root');
  if (!screen || !root) return;
  let start = performance.now();
  let finishing = false;
  let revealTimer, removeTimer;
  const retry = document.getElementById('atlas-launch-retry');
  retry?.addEventListener('click', () => window.location.reload());
  let watchdog;
  const watch = () => window.setTimeout(() => {
    if (finishing) return;
    const message = document.getElementById('atlas-launch-message');
    if (message) message.textContent = 'This is taking longer than usual. Please try again.';
    if (retry) retry.hidden = false;
  }, 20000);
  watchdog = watch();
  document.addEventListener("atlas:launch-start", () => {
    if (document.documentElement.dataset.atlasLaunch === "loading") return;
    finishing = false; window.clearTimeout(revealTimer); window.clearTimeout(removeTimer); start = performance.now(); window.clearTimeout(watchdog); watchdog = watch();
    screen.hidden = false; screen.removeAttribute("aria-hidden");
    root.setAttribute("inert", ""); root.setAttribute("aria-hidden", "true");
    document.documentElement.dataset.atlasLaunch = "loading";
    const message = document.getElementById("atlas-launch-message");
    if (message) message.textContent = "Preparing your workspace";
    if (retry) retry.hidden = true;
  });
  document.addEventListener('atlas:launch-ready', () => {
    if (finishing) return;
    finishing = true;
    window.clearTimeout(watchdog);
    revealTimer = window.setTimeout(() => {
      root.removeAttribute('inert'); root.removeAttribute('aria-hidden');
      document.documentElement.dataset.atlasLaunch = 'leaving';
      screen.setAttribute('aria-hidden', 'true');
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      removeTimer = window.setTimeout(() => { if (finishing) { screen.hidden = true; delete document.documentElement.dataset.atlasLaunch; } }, reduced ? 0 : 550);
    }, Math.max(0, 550 - (performance.now() - start)));
  });
})();
