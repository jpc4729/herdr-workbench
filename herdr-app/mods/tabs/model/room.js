// What the sidebar and the panel get of the room beside the sheet, and what a change of them says about the user.

/** `px` is its width while it is open, and `min` the least one. @typedef {{ open: boolean, px: number, min: number }} Side */
/** @typedef {"sidebar" | "panel"} Name */
/** @typedef {Record<Name, Side>} Sides */
/** `want` is what the user chose, `shown` what the layout had last, and `last` the side that the user opened or widened last. @typedef {{ want: Sides, shown: Sides, last: Name | null, space: string | undefined }} Memory */

/** @type {Name[]} */
export const NAMES = ["sidebar", "panel"];

/**
 * What the layout shows of `want` in `room`, the px beside the sheet. A side that the user opens right now, `opened`, stays also in a window that is too
 * small for it, because its button would do nothing there.
 * @param {Sides} want @param {number} room @param {Name | null} last @param {Name | null} [opened] @returns {Sides}
 */
export function fit({ sidebar, panel }, room, last, opened = null) {
  const shown = { sidebar, panel };
  if (sidebar.open && panel.open) {
    const left = room - sidebar.px;
    if (left >= panel.min) return { sidebar, panel: { ...panel, px: Math.min(panel.px, left) } };
    const first = last === "panel" ? "sidebar" : "panel";
    shown[first] = { ...shown[first], open: false };
  }
  for (const name of NAMES) {
    const side = shown[name];
    if (side.open) shown[name] = { ...side, open: side.min <= room || name === opened, px: Math.min(side.px, Math.max(side.min, room)) };
  }
  return shown;
}

/**
 * What `now` says about the user, who opens, closes and widens sides. `opened` is the side that this did.
 * @param {Memory} memory @param {Sides} now @param {string | undefined} space @returns {Memory & { opened: Name | null }}
 */
export function learn({ want: old, shown, last, space: before }, now, space) {
  const want = { sidebar: { ...old.sidebar }, panel: { ...old.panel } }, toggled = NAMES.filter((name) => now[name].open !== shown[name].open);
  /** @type {Name | null} */
  let opened = null;
  for (const name of NAMES) {
    if (now[name].px === shown[name].px) continue;
    want[name].px = now[name].px;
    if (now[name].open && now[name].px > shown[name].px) opened = name;
  }
  if (space !== before) {
    // Each space has its own panel. One that comes back with its space never takes the place of an open sidebar.
    want.panel.open = now.panel.open;
    if (toggled.includes("sidebar")) want.sidebar.open = now.sidebar.open;
    if (toggled.includes("panel") && now.sidebar.open) last = "sidebar";
  } else if (toggled.length) {
    // The user decides again, also about the side that this closed.
    for (const name of NAMES) want[name].open = now[name].open;
    opened = toggled.find((name) => now[name].open) ?? opened;
  }
  return { want, shown: now, last: opened ?? last, space, opened };
}

/** @param {Sides} a @param {Sides} b */
export const same = (a, b) => NAMES.every((name) => a[name].open === b[name].open && a[name].px === b[name].px);
