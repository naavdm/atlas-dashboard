const routes = [
  "home",
  "tasks",
  "routines",
  "calendar",
  "projects",
  "goals",
  "notes",
  "time",
  "personal",
  "usage",
  "agents",
  "automations",
  "activity",
  "insights",
  "widgets",
  "integrations",
  "settings",
];
const measure = () => {
  // Firefox can retain pre-resize rectangles inside closed disclosures.
  // Their first summary stays visible and must still fit, as must every
  // control when expanded. Check outer disclosures too for nested panels.
  const collapsed = (e) => {
    const closed = "details:not([open])";
    for (let d = e.parentElement?.closest(closed); d; d = d.parentElement?.closest(closed))
      if (!d.querySelector(":scope > summary")?.contains(e)) return true;
    return false;
  };
  const boxes = [];
  for (const e of document.querySelectorAll(
    "html,body,main,.st-page,.st-panel,.st-page .st-row,.st-title,.st-tools,.home-panel,.home-panel-heading,.st-title h1,.st-stat,.st-row button,.st-btn,.st-meter,.st-filters,.home-panel h2,.st-form,.st-grid,.tw,.atlas-home,.st-stat strong",
  )) {
    if (!e.clientWidth || !e.clientHeight) continue;
    if (e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflowX !== "auto" && !collapsed(e))
      boxes.push([
        e.className || e.tagName,
        e.scrollWidth - e.clientWidth,
        (e.textContent || "").trim().slice(0, 30),
      ]);
  }
  const main = document.querySelector("main");
  const overflow = !!(
    main.scrollWidth > main.clientWidth + 2 || document.documentElement.scrollWidth > innerWidth + 2
  );
  const offscreen = [...main.querySelectorAll("button,a,input,select")]
    .filter((e) => {
      const rect = e.getBoundingClientRect();
      return (
        rect.width > 5 &&
        (rect.right > innerWidth + 2 || rect.left < -2) &&
        !e.closest("[inert],.st-hscroll") &&
        !collapsed(e)
      );
    })
    .map((e) => [e.className, (e.getAttribute("aria-label") || e.textContent || "").trim().slice(0, 32)]);
  return { boxes, offscreen, overflow };
};
module.exports = { routes, measure };
