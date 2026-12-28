import type { HomeGeometry } from "@shared/atlas-home-preferences";
import type { Column, Layout, Widget } from "./home-layout";

const clamp = (n: number, min: number, max: number) => Math.round(Math.max(min, Math.min(n, max)));
const children = (el: HTMLElement) => Array.from(el.children) as HTMLElement[];
const key = (el: HTMLElement) => el.dataset.widget as Widget;

// Saved sizes and transient drag feedback use the same CSS. The grid remains
// responsible for responsive stacking and for distributing unclaimed space.
export function paintGeometry(grid: HTMLElement, g?: HomeGeometry) {
  const lanes = children(grid);
  const widths = lanes.map((lane) => g?.tracks[lane.dataset.column as Column]);
  grid.toggleAttribute("data-widths", widths.length > 1 && widths.every(Boolean));
  if (grid.hasAttribute("data-widths")) {
    grid.style.setProperty("--edited-columns", widths.map((n) => "minmax(230px," + n + "fr)").join(" "));
  } else grid.style.removeProperty("--edited-columns");
  for (const lane of lanes) {
    for (const row of children(lane)) {
      const group = row.hasAttribute("data-widget") ? [row] : children(row);
      const h = group.map((item) => g?.heights[key(item)]).find(Boolean);
      row.toggleAttribute("data-height", !!h);
      if (h) row.style.setProperty("--edited-height", h + "px");
      else row.style.removeProperty("--edited-height");
      if (group[0] !== row) {
        // Saved shares are measured widths. A newly added or preset-sized
        // gauge should start near its neighbours, not claim 1,000 pixels.
        const saved = group.map((item) => g?.dials[key(item)] ?? 0).filter(Boolean);
        const mean = saved.length ? saved.reduce((a, b) => a + b, 0) / saved.length : 0;
        for (const item of group) {
          if (mean)
            item.style.setProperty(
              "--dial-share",
              String(g?.dials[key(item)] ?? "calc(var(--factor) * " + mean + ")"),
            );
          else item.style.removeProperty("--dial-share");
        }
      }
    }
  }
}

// A saved desktop row may wrap onto two or more lines. Measure the actual
// content floor once at pickup so shrinking cannot create a hidden overflow
// or give the next widget more than the space that was released.
function rowMinimum(row: HTMLElement) {
  if (!row.classList.contains("home-personal-dials")) return 120;
  const edited = row.hasAttribute("data-height");
  const before = row.style.getPropertyValue("--edited-height");
  row.toggleAttribute("data-height", true);
  row.style.setProperty("--edited-height", "120px");
  const minimum = row.offsetHeight;
  row.style.setProperty("--edited-height", before);
  row.toggleAttribute("data-height", edited);
  return Math.max(120, minimum);
}

export function beginResize(grid: HTMLElement, id: Widget, layout: Layout) {
  const cell = grid.querySelector<HTMLElement>('[data-widget="' + id + '"]')!;
  const lane = cell.closest<HTMLElement>(".home-personal-lane")!;
  const row = cell.parentElement === lane ? cell : cell.parentElement!;
  const below = row.nextElementSibling as HTMLElement | null;
  const height = row.offsetHeight;
  const minHeight = rowMinimum(row);
  const neighbor = below?.offsetHeight ?? 0;
  const peers = row === cell ? children(grid) : children(row);
  const selected = row === cell ? lane : cell;
  const index = peers.indexOf(selected);
  const right = peers[index + 1];
  const other = right && right.offsetTop === selected.offsetTop ? right : peers[index - 1];
  const horizontal =
    !!other &&
    other.offsetTop === selected.offsetTop &&
    (cell !== row || grid.parentElement!.parentElement!.clientWidth >= 990);
  const widths = peers.map((el) => el.offsetWidth);
  const adjacent = peers.indexOf(other);
  const stacked = grid.parentElement!.parentElement!.clientWidth < 580;
  function minWidth(item: HTMLElement) {
    if (row === cell) return 230;
    if (stacked) return Math.max(92, Math.ceil(row.clientWidth / 3));
    return parseFloat(item.ownerDocument.defaultView!.getComputedStyle(item).getPropertyValue("--dial-base"));
  }
  const min = horizontal ? minWidth(selected) : 0;
  const adjacentMin = horizontal ? minWidth(other) : 0;
  const side = other === right ? 1 : -1;
  // Measure only at pickup. The moving edge must not become its own snap target.
  const rect = row.getBoundingClientRect();
  const levels = children(grid)
    .filter((peer) => peer !== lane && peer.offsetTop === lane.offsetTop)
    .flatMap(children)
    .map((item) => Math.round(item.getBoundingClientRect().bottom - rect.bottom))
    .filter((dy) => height + dy >= minHeight && height + dy <= 2400);
  const equalHeight = Math.round((neighbor - height) / 2);
  if (below && height + equalHeight >= minHeight) levels.push(equalHeight);
  const split = horizontal ? [Math.round(((widths[adjacent] - widths[index]) * side) / 2)] : [];
  function setHeight(g: HomeGeometry, target: HTMLElement, n: number) {
    for (const item of target.hasAttribute("data-widget") ? [target] : children(target))
      g.heights[key(item)] = clamp(n, 120, 2400);
  }
  function calculate(dx: number, dy: number): Layout {
    const g = {
      heights: { ...layout.geometry?.heights },
      tracks: { ...layout.geometry?.tracks },
      dials: { ...layout.geometry?.dials },
    };
    let changed = false;
    if (dy && clamp(height + dy, minHeight, 2400) !== height) {
      changed = true;
      const h = clamp(height + dy, minHeight, 2400);
      setHeight(g, row, h);
      if (below) setHeight(g, below, neighbor + height - h);
    }
    if (horizontal && dx) {
      const w = widths[index],
        next = widths[adjacent];
      const delta = clamp(dx * side, min - w, next - adjacentMin);
      if (delta) {
        changed = true;
        peers.forEach((item, i) => {
          const value = clamp(widths[i] + (i === index ? delta : i === adjacent ? -delta : 0), 1, 10000);
          if (row === cell) g.tracks[item.dataset.column as Column] = value;
          else g.dials[key(item)] = value;
        });
      }
    }
    return changed ? { ...layout, geometry: g } : layout;
  }
  return { horizontal, side, calculate, grid, height, width: widths[index], levels, split };
}

// Hold an alignment a few pixels past the entry radius, avoiding flicker from
// finger jitter. Returning to the starting position must always be a no-op.
export function snapAxis(targets: number[], radius: number) {
  let held: number | undefined;
  return (value: number, precision: boolean) => {
    if (precision || Math.abs(value) < 4) {
      held = undefined;
      return { value: precision ? value : 0, snapped: false };
    }
    if (held === undefined || Math.abs(value - held) > radius + 3) {
      held = undefined;
      let distance = radius;
      for (const candidate of targets) {
        const delta = Math.abs(candidate - value);
        if (Math.abs(candidate) >= 5 && delta <= distance) {
          held = candidate;
          distance = delta;
        }
      }
    }
    return { value: held ?? value, snapped: held !== undefined };
  };
}
