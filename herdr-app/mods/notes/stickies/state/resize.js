// The size of the floating Stickies. The user drags a free side or the corner between two, or uses the arrow keys on the
// corner. All windows share the size, and each one shows as much of it as fits. A change of it draws them by itself.
import { layout, placement, setShared, shared } from "herdr";
import { shownWidth } from "../../../../shared/window/layout/tree.js";
import { barWidth } from "../../../../shared/window/layout/sidebar.js";
import { zoom } from "../../../../shared/ui/look.js";

/** @import { Context, MouseButtonEvent, MouseMoveEvent, Point } from "gpui-kit" */
/** What the user chose, in px with the frame. A missing one is automatic. @typedef {{ width?: number, height?: number }} Chosen */
/** How far each side goes when the pointer moves by 1 px to the right or down: 0 is not at all, and 2 is for a centered block, which grows at both sides. @typedef {{ x: number, y: number }} Sides */
/** @typedef {{ sides: Sides, base: Chosen, width: number, height: number }} Start */

const SIZE = "workbench-notes.stickies-size";
const WIDTH = 302, HEIGHT = 440; // cards of 288 px
const NARROWEST = 200, LOWEST = 124;
export const FRAME = { width: 2, height: 12, below: 5 }; // what Herdr draws around the block
const STEP = 20; // of an arrow key
/** @type {Record<string, [number, number]>} */
const ARROWS = { left: [-STEP, 0], right: [STEP, 0], up: [0, -STEP], down: [0, STEP] };

/** @param {number} value @param {number} least @param {number} most */
const clamp = (value, least, most) => Math.min(most, Math.max(least, value));

/** @returns {Chosen} */
const saved = () => Object.fromEntries(Object.entries(shared(SIZE) ?? {}).filter(([, value]) => Number.isFinite(value) && value > 0));

/** The prompt below the stack stays clear, also in a short window with the sidebar closed. */
function room() {
  const root = layout(), { width, height } = window.viewport_size();
  const free = ["sidebar", "panel", "rail"].reduce((left, id) => left - shownWidth(root, id), width / zoom() - barWidth(root));
  return { width: free - 26, height: Math.max(LOWEST, height / zoom() - 196) };
}

/** The user can move the block to each edge of the terminal, and only the sides away from that edge can move. @returns {Sides} */
export function freeSides() {
  const { edge, align } = placement() ?? { edge: "right", align: "start" };
  const along = align === "start" ? 1 : align === "end" ? -1 : 2;
  return { x: edge === "left" ? 1 : edge === "right" ? -1 : along, y: edge === "top" ? 1 : edge === "bottom" ? -1 : along };
}

export class Resize {
  /** @type {(Start & { at: Point, chosen: Chosen }) | null} */
  drag = null;
  /** The height on screen, which follows the cards until the user sets one. */
  shown = 0;

  /** Inside the frame. `fixed`: the user chose the height, so it does not follow the cards. */
  size() {
    const most = room(), { width = WIDTH, height = HEIGHT } = this.chosen();
    return {
      width: Math.max(0, Math.min(width, most.width) - FRAME.width), height: Math.min(height, most.height) - FRAME.height,
      fixed: this.chosen().height !== undefined,
    };
  }

  chosen() {
    return this.drag?.chosen ?? saved();
  }

  /** @param {Sides} sides @returns {Start} */
  start(sides) {
    const { width, height, fixed } = this.size();
    return { sides, base: saved(), width: width + FRAME.width, height: (fixed ? height : this.shown || height) + FRAME.height };
  }

  /** The size after a move of the pointer. A side that did not move stays automatic. @param {Start} start @param {number} x @param {number} y @returns {Chosen} */
  moved({ sides, base, width, height }, x, y) {
    const most = room(), next = { ...base };
    if (x * sides.x) next.width = clamp(width + x * sides.x, NARROWEST, most.width);
    if (y * sides.y) next.height = clamp(height + y * sides.y, LOWEST, most.height);
    return next;
  }

  /** @param {Sides} sides @param {MouseButtonEvent} e @param {Context} cx */
  press(sides, e, cx) {
    cx.stop_propagation(); // else Herdr moves the block
    if (e.click_count > 1) {
      const size = saved();
      if (sides.x) delete size.width;
      if (sides.y) delete size.height;
      setShared(SIZE, size);
    } else {
      const start = this.start(sides);
      this.drag = { ...start, at: e.position, chosen: start.base };
    }
  }

  /** @param {number} height on screen, in the px of the window */
  measured(height) {
    this.shown = height / zoom();
  }

  /** The block went away during a drag. */
  cancel() {
    this.drag = null;
  }

  /** A move of the pointer anywhere in the window. @param {MouseMoveEvent} e @param {Context} cx */
  move(e, cx) {
    const { drag } = this;
    if (!drag) return;
    if (e.pressed_button !== "left") return this.end(); // the release was outside the window
    drag.chosen = this.moved(drag, (e.position.x - drag.at.x) / zoom(), (e.position.y - drag.at.y) / zoom());
    cx.notify();
  }

  end() {
    const { drag } = this;
    if (!drag) return;
    this.drag = null;
    if (drag.chosen !== drag.base) setShared(SIZE, drag.chosen);
  }

  /** @param {string} key @param {Sides} sides @param {Context} cx */
  key(key, sides, cx) {
    const step = ARROWS[key];
    if (!step && key !== "enter") return;
    cx.stop_propagation();
    setShared(SIZE, step ? this.moved(this.start(sides), ...step) : {});
  }
}
