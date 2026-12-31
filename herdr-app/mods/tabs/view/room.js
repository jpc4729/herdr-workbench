// Room for the shown tab in a narrow window. The layout gives the sheet a least width, and the sidebar and the panel have a
// width in px that never shrinks by itself. So when they do not fit beside the sheet, this makes the panel narrower, and then
// closes the one that the user opened first. It keeps what the user wants, and gives it back when there is room.
import { checking, layout, layoutOptions, run, setShared, settings, shared } from "herdr";
import { findNode } from "../../../shared/window/layout/tree.js";
import { SIDEBAR, barWidth } from "../../../shared/window/layout/sidebar.js";

/** @import { Context } from "gpui-kit" */
/** `px` is its width while it is open, and `min` the least one. @typedef {{ open: boolean, px: number, min: number }} Side */
/** @typedef {"sidebar" | "panel"} Name */
/** @typedef {Record<Name, Side>} Sides */
/** `want` is what the user chose, `shown` what the layout had last, and `last` the side that the user opened or widened last. @typedef {{ want: Sides, shown: Sides, last: Name | null, space: string | undefined }} Memory */

/** @type {Name[]} */
const NAMES = ["sidebar", "panel"];
// Shared: `want` and `last`, while the layout differs from them. A restart must not make a side that this closed one that the user closed.
const KEPT = "workbench-tabs.room";

/**
 * What the layout shows of `want` in `room`, the px beside the sheet. A side that the user opens right now, `opened`, stays also in a window that is too
 * small for it, because its button would do nothing there.
 * @param {Sides} want @param {number} room @param {Name | null} last @param {Name | null} [opened] @returns {Sides}
 */
function fit({ sidebar, panel }, room, last, opened = null) {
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
function learn({ want: old, shown, last, space: before }, now, space) {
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
const same = (a, b) => NAMES.every((name) => a[name].open === b[name].open && a[name].px === b[name].px);

/** The sides in the layout, and the px beside the sheet. Null if it has no such sides, or no least width of the sheet. @param {unknown} root @returns {{ now: Sides, room: number } | null} */
function read(root) {
  const [sidebar, panel, sheet, rail] = [SIDEBAR.id, "panel", "main", "rail"].map((id) => findNode(root, id));
  if (!sidebar?.size?.px || !panel?.size?.px || !sheet?.min) return null;
  /** @param {NonNullable<typeof sidebar>} node @returns {Side} */
  const side = ({ hidden, size, min = 0 }) => ({ open: !hidden, px: size.px, min });
  const zoom = Number(settings().zoom) || 1, gap = Number(layoutOptions().pane_gaps) || 1; // the line, or the gap between the cards
  return { now: { sidebar: side(sidebar), panel: side(panel) }, room: Math.floor(window.viewport_size().width / zoom) - barWidth(root) - (rail?.size?.px ?? 0) - sheet.min - gap };
}

export class Room {
  /** @type {Memory | null} */
  memory = null;
  /** The room of the last look. */
  room = 0;
  waits = false;
  /** The shown space. @type {string | undefined} */
  space = undefined;

  /** Call it in each render. It looks after the frame, when the commands of the render have landed. @param {string | undefined} space @param {Context} cx */
  watch(space, cx) {
    this.space = space;
    if (this.waits || checking()) return;
    this.waits = true;
    cx.timer.after(0, () => {
      this.waits = false;
      this.look();
    });
  }

  look() {
    const found = read(layout());
    if (!found) return;
    const { space } = this, { now, room } = found, memory = this.memory ?? this.first(now, room, space), { want, last, opened } = learn(memory, now, space);
    if (this.memory && this.room === room && space === memory.space && same(now, memory.shown)) return;
    const shown = fit(want, room, last, opened);
    this.room = room;
    this.memory = { want, shown, last, space };
    for (const name of NAMES) {
      if (shown[name].open !== now[name].open) run(shown[name].open ? "layout.show" : "layout.hide", { id: name });
      if (shown[name].px !== now[name].px) run("layout.resize", { id: name, px: shown[name].px });
    }
    this.keep();
  }

  /** What was before a restart, if the layout is still as this left it. @param {Sides} now @param {number} room @param {string | undefined} space @returns {Memory} */
  first(now, room, space) {
    const kept = /** @type {Pick<Memory, "want" | "last"> | null} */ (shared(KEPT));
    if (kept && same(fit(kept.want, room, kept.last), now)) return { ...kept, shown: now, space };
    return { want: now, shown: now, last: null, space };
  }

  keep() {
    const { want, shown, last } = this.memory, next = same(want, shown) ? null : { want, last };
    if (JSON.stringify(shared(KEPT) ?? null) !== JSON.stringify(next)) setShared(KEPT, next);
  }

  /** Whether this closed the panel, so that the user did not, also before a restart. @param {unknown} root */
  holdsPanel(root) {
    const found = this.memory ? null : read(root), memory = found ? this.first(found.now, found.room, undefined) : this.memory;
    return Boolean(memory?.want.panel.open && !memory.shown.panel.open && findNode(root, "panel")?.hidden);
  }
}
