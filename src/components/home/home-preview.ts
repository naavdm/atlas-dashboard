import { mirrorDesign } from "../../studio/appearance";
// CSS viewport sizes for layout testing.
export const deviceSizes = {
  phone: [
    [390, 844],
    [412, 915],
    [360, 800],
    [320, 740],
  ],
  tablet: [
    [820, 1180],
    [768, 1024],
    [1024, 1366],
  ],
  monitor: [
    [2560, 1440],
    [1440, 900],
    [1920, 1080],
    [1366, 768],
  ],
  tv: [
    [1920, 1080],
    [2560, 1440],
    [3840, 2160],
  ],
} as const;
export type Device = keyof typeof deviceSizes;
export function viewport(device: Device, index: number, rotated: boolean) {
  const [width, height] = deviceSizes[device][index] ?? deviceSizes[device][0];
  return rotated && (device === "phone" || device === "tablet")
    ? { width: height, height: width }
    : { width, height };
}
export function fitViewport(
  area: { width: number; height: number },
  screen: { width: number; height: number },
) {
  return Math.min(1, area.width / screen.width, area.height / screen.height);
}

function copy(el: Element) {
  const copyDoc = el.ownerDocument.createElement("template").content.ownerDocument;
  const node = copyDoc.importNode(el, true) as HTMLElement;
  node
    .querySelectorAll(
      "script,iframe,object,embed,video,audio,source,link,style,dialog,.atlas-route-loading,.live-canvas,.live-toolbar",
    )
    .forEach((n) => n.remove());
  for (const item of node.querySelectorAll(
    "a,button,input,textarea,select,summary,[tabindex],[contenteditable]",
  )) {
    item.setAttribute("tabindex", "-1");
    item.removeAttribute("autofocus");
    if (item.matches("a")) item.removeAttribute("href");
    if (item.matches("textarea,input")) item.setAttribute("readonly", "");
  }
  return node;
}

// Refresh just the inert widget snapshot, preserving the frame, its styles and scroll position.
export function reflectGrid(doc: Document, source: Element) {
  const grid = copy(source);
  grid.removeAttribute("inert");
  doc.querySelector(".home-grid")?.replaceWith(grid);
}

// Build a script-free copy of the current draft. The iframe has a real viewport for
// media queries, container queries and dvh. No second application or API session.
export async function renderPreview(
  doc: Document,
  source: HTMLElement,
  templates: HTMLElement | null,
  mobile: boolean,
  wholePage = false,
) {
  const host = source.ownerDocument;
  // WebKit can suspend animation frames inside a hidden, script-free
  // iframe. Wait for the visible host instead, before revealing the frame.
  const win = host.defaultView!;
  const div = (classes: string, parent: HTMLElement) => {
    const el = doc.createElement("div");
    el.className = classes;
    parent.append(el);
    return el;
  };
  const home = source.querySelector<HTMLElement>(".atlas-home");
  const nav = source.querySelector<HTMLElement>(".home-switcher");
  if ((!home && !wholePage) || !nav) throw Error("Home layout is unavailable");
  mirrorDesign(doc, host);
  doc.documentElement.lang = host.documentElement.lang;
  doc.documentElement.dataset.atlasMotion = "off";
  doc.body.className = host.body.className;
  // The primary stylesheet follows the launch screen so it cannot block
  // first paint. Only copy installed styles, never arbitrary widget content.
  const sourceStyles = host.querySelectorAll(
    'head style, head link[rel="stylesheet"], body > link#atlas-styles[rel="stylesheet"]',
  );
  const styles = Array.from(sourceStyles).map((style) => {
    const clone = doc.importNode(style, true) as HTMLStyleElement | HTMLLinkElement;
    const loaded =
      clone.tagName === "LINK"
        ? new Promise<void>((resolve, reject) => {
            clone.onload = () => resolve();
            clone.onerror = () => reject(Error("Stylesheet unavailable"));
          })
        : Promise.resolve();
    doc.head.append(clone);
    return loaded;
  });
  const freeze = doc.createElement("style");
  freeze.textContent = `
 *,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important;cursor:default}
 .atlas-home-shell :is(input,textarea,select,button,a,summary){pointer-events:none!important}
 .atlas-home-shell .live-canvas button[data-live-id]{pointer-events:auto!important;cursor:grab!important}
 .live-canvas button .live-grip{cursor:grab!important}
 .live-canvas .live-resize{width:44px;height:44px}
 .live-canvas .live-resize::after{inset:15px 7px 7px 15px}
 .live-canvas .live-grip{height:20px;width:50px}
 .live-canvas button[data-live-id][aria-pressed=true]{border-width:3px}
 html[data-pan] *{cursor:grab!important} html[data-pan=active] *{cursor:grabbing!important}
 `;
  doc.head.append(freeze);
  const root = div("", doc.body);
  root.id = "root";
  const shell = div("atlas-home-shell atlas-local-shell", root);
  for (const key of ["density", "contrast", "motion"])
    if (source.dataset[key]) shell.dataset[key] = source.dataset[key];
  if (templates) {
    const bar = copy(nav);
    bar.querySelector(".home-toolbar-date")?.after(copy(templates.querySelector(".home-layout-trigger")!));
    shell.append(bar);
  }
  if (wholePage) {
    shell.dataset.side = source.dataset.side;
    shell.append(copy(nav), copy(source.querySelector(".st-shell")!));
    shell.querySelectorAll("input[type=password],input[type=file]").forEach((el) => el.remove());
    shell
      .querySelectorAll("a,button,input,textarea,select,summary,[contenteditable]")
      .forEach((el) => el.setAttribute("inert", ""));
  } else if (home) {
    const main = doc.createElement("main");
    main.id = "main-content";
    shell.append(main);
    const view = copy(home);
    view.dataset.homeMotion = "off";
    view.querySelector(".home-grid")?.removeAttribute("inert");
    main.append(view);
  }
  doc.addEventListener("click", (event) => event.preventDefault(), true);
  doc.addEventListener("submit", (event) => event.preventDefault(), true);
  await Promise.all(styles);
  if (!doc.defaultView) return;
  void shell.offsetHeight;
  await doc.fonts.ready;
  if (!doc.defaultView) return;
  await new Promise<void>((resolve) => win.requestAnimationFrame(() => resolve()));
}
