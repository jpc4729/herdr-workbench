// The size of the floating Stickies. The user drags a free side or the corner between two, or uses the arrow keys on the
// corner. All windows share the size, and each one shows as much of it as fits.
import { div } from "gpui-kit";
import { Button } from "gpui-base";
import { layout, placement, setShared, settings, shared } from "herdr";
import { focusRing } from "../../../shared/ui/look.js";
import { findNode } from "../../../shared/window/layout/tree.js";
import { barWidth } from "../../../shared/window/layout/sidebar.js";
import { shownWidth } from "../view/place.js";

/** @import { Context, Element, MouseButtonEvent, MouseMoveEvent, Point } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** What the user chose, in px with the frame. A missing one is automatic. @typedef {{ width?: number, height?: number }} Chosen */
/** How far each side goes when the pointer moves by 1 px to the right or down: 0 is not at all, and 2 is for a centered block, which grows at both sides. @typedef {{ x: number, y: number }} Sides */
/** @typedef {{ sides: Sides, base: Chosen, width: number, height: number }} Start */

const SIZE = "workbench-notes.stickies-size";
const WIDTH = 302, HEIGHT = 440; // cards of 288 px
const NARROWEST = 200, LOWEST = 124;
const FRAME = { width: 2, height: 12, below: 5 }; // what Herdr draws around the block
const STEP = 20; // of an arrow key
const EDGE = 6, CORNER = 12;
/** @type {Record<string, [number, number]>} */
const ARROWS = { left: [-STEP, 0], right: [STEP, 0], up: [0, -STEP], down: [0, STEP] };

const zoom = () => Number(settings().zoom) || 1;
/** @param {number} value @param {number} least @param {number} most */
const clamp = (value, least, most) => Math.min(most, Math.max(least, value));

/** @returns {Chosen} */
const saved = () => Object.fromEntries(Object.entries(shared(SIZE) ?? {}).filter(([, value]) => Number.isFinite(value) && value > 0));

/** The prompt below the stack stays clear, also in a short window with the sidebar closed. */
function room() {
  const root = layout(), { width, height } = window.viewport_size();
  const free = ["sidebar", "panel", "rail"].reduce((left, id) => left - shownWidth(findNode(root, id)), width / zoom() - barWidth(root));
  return { width: free - 26, height: Math.max(LOWEST, height / zoom() - 196) };
}

/** The user can move the block to each edge of the terminal, and only the sides away from that edge can move. @returns {Sides} */
function freeSides() {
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
      this.drag = null;
      const size = saved();
      if (sides.x) delete size.width;
      if (sides.y) delete size.height;
      setShared(SIZE, size);
    } else {
      const start = this.start(sides);
      this.drag = { ...start, at: e.position, chosen: start.base };
    }
    cx.notify();
  }

  /** A move of the pointer anywhere in the window. @param {MouseMoveEvent} e @param {Context} cx */
  move(e, cx) {
    const { drag } = this;
    if (!drag) return;
    if (e.pressed_button !== "left") return this.end(cx); // the release was outside the window
    drag.chosen = this.moved(drag, (e.position.x - drag.at.x) / zoom(), (e.position.y - drag.at.y) / zoom());
    cx.notify();
  }

  /** @param {Context} cx */
  end(cx) {
    const { drag } = this;
    if (!drag) return;
    this.drag = null;
    if (drag.chosen !== drag.base) setShared(SIZE, drag.chosen);
    cx.notify();
  }

  /** @param {string} key @param {Sides} sides @param {Context} cx */
  key(key, sides, cx) {
    const step = ARROWS[key];
    if (!step && key !== "enter") return;
    cx.stop_propagation();
    setShared(SIZE, step ? this.moved(this.start(sides), ...step) : {});
    cx.notify();
  }

  /** The block with its handles. They lie over its padding and the frame, not over the text. @param {Element} content @param {number} width @param {Theme} t */
  around(content, width, t) {
    const sides = freeSides();
    /** @template {Element} E @param {E} el */
    const atSide = (el) => sides.x > 0 ? el.right(0) : el.left(0);
    /** @template {Element} E @param {E} el */
    const atEnd = (el) => sides.y > 0 ? el.bottom(-FRAME.below) : el.top(-FRAME.below);
    /** @param {string} id @param {Sides} moves */
    const edge = (id, moves) => div().id(id).absolute().hover((s) => s.bg(t.border)).on_mouse_down("left", (e, cx) => this.press(moves, e, cx));
    const corner = focusRing(Button.new("resize-stickies"), t).absolute().size(CORNER).rounded(4).hover((s) => s.bg(t.border))
      .tooltip("Drag to resize. Double-click for the automatic size.").accessibility_label("Resize Stickies. Use the arrow keys, or Enter for the automatic size.")
      .on_mouse_down("left", (e, cx) => this.press(sides, e, cx)).on_key_down((e, cx) => this.key(e.keystroke, sides, cx));
    return div().id("stickies-size").relative().w(width)
      .on_size_change(({ height }) => { this.shown = height / zoom(); })
      .on_window_mouse_move((e, cx) => this.move(e, cx)).on_window_mouse_up("left", (_e, cx) => this.end(cx))
      .child(content)
      .child(atSide(edge("resize-width", { x: sides.x, y: 0 })).top(0).bottom(0).w(EDGE).cursor_ew_resize())
      .child(atEnd(edge("resize-height", { x: 0, y: sides.y })).left(0).right(0).h(EDGE).cursor_ns_resize())
      .child(atEnd(atSide(corner)).map((el) => sides.x * sides.y > 0 ? el.cursor_nwse_resize() : el.cursor_nesw_resize()));
  }
}
