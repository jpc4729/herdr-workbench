// Room for the shown tab in a narrow window. The layout gives the sheet a least width, and the sidebar and the panel have a
// width in px that never shrinks by itself. So when they do not fit beside the sheet, this makes the panel narrower, and then
// closes the one that the user opened first. It keeps what the user wants, and gives it back when there is room.
import { checking, layout, layoutOptions, run, setShared, shared } from "herdr";
import { findNode } from "../../../shared/window/layout/tree.js";
import { SIDEBAR, barWidth, hideSidebar } from "../../../shared/window/layout/sidebar.js";
import { zoom } from "../../../shared/ui/look.js";
import { NAMES, fit, learn, same } from "../model/room.js";

/** @import { Context } from "gpui-kit" */
/** @import { Memory, Side, Sides } from "../model/room.js" */

// Shared: `want` and `last`, while the layout differs from them. A restart must not make a side that this closed one that the user closed.
const KEPT = "workbench-tabs.room";
const DEFAULT_SIDEBAR_WIDTH = 268, NARROWEST = 200; // as in layouts/workbench.json

/** An older version folded the sidebar to a narrow rail. That becomes a closed sidebar with its old width. @param {unknown} root */
export function closeRail(root) {
  const sidebar = findNode(root, SIDEBAR.id), width = sidebar?.size?.px;
  if (width === undefined || width >= NARROWEST) return;
  const old = Number(shared(JSON.stringify(["sidebar.width", shared("layout")])));
  run("layout.resize", { ...SIDEBAR, px: old >= NARROWEST ? old : DEFAULT_SIDEBAR_WIDTH });
  if (!sidebar.hidden) hideSidebar();
}

/** The sides in the layout, and the px beside the sheet. Null if it has no such sides, or no least width of the sheet. @param {unknown} root @returns {{ now: Sides, room: number } | null} */
function read(root) {
  const [sidebar, panel, sheet, rail] = [SIDEBAR.id, "panel", "main", "rail"].map((id) => findNode(root, id));
  if (!sidebar?.size?.px || !panel?.size?.px || !sheet?.min) return null;
  /** @param {NonNullable<typeof sidebar>} node @returns {Side} */
  const side = ({ hidden, size, min = 0 }) => ({ open: !hidden, px: size.px, min });
  const gap = Number(layoutOptions().pane_gaps) || 1; // the line, or the gap between the cards
  return { now: { sidebar: side(sidebar), panel: side(panel) }, room: Math.floor(window.viewport_size().width / zoom()) - barWidth(root) - (rail?.size?.px ?? 0) - sheet.min - gap };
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
