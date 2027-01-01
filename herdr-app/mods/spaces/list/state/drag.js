// A press on a row of the sidebar: a steady one, which copies the row's path, and a drag to another place.
// ../view/spaces.js times the press on a row, and ../view/frame.js makes the rows ones to drag and draws the line where one goes.

/** @import { Context, Element, MouseButtonEvent, MouseMoveEvent, Point, Task } from "gpui-kit" */

// A press held this long without moving HOLD_SLOP px is a hold, not a click
// (see holdable): macOS's long-press delay.
const HOLD_MS = 500;
const HOLD_SLOP = 4;

export class RowDrag {
  /** @type {{at: Point, task: Task}} */
  holding = null; // the left press that holdable times: { at: its window position, task }, null with none
  /** @type {string} */
  held = null; // the id of the row whose hold ran, whose next click does nothing
  /** @type {string} */
  pressed = null; // the id of the row under the left press
  /** @type {string} */
  over = null; // the id of the row where a drop would go

  // `hover(id, on, cx)` runs when the pointer enters or leaves the row `id`, and `drop(from, to)` moves a row.
  /** @param {{hover: (id: string, on: boolean, cx: Context) => void, drop: (from: string, to: string) => void}} actions */
  constructor(actions) {
    this.actions = actions;
  }

  // Makes a steady left press of HOLD_MS on the row `id` run `hold(cx)`, if any, in
  // place of its click. Moving the pointer HOLD_SLOP px or releasing it
  // anywhere first cancels it (see windowMove and windowUp);
  // `held` swallows the click that ends a hold.
  /** @param {Element} row @param {string} id @param {((cx: Context) => void) | null} hold */
  holdable(row, id, hold) {
    if (!hold) return row;
    return row.on_mouse_down("left", (e, cx) => {
      this.cancelHold();
      this.held = null;
      const task = cx.timer.after(HOLD_MS, (cx) => {
        this.holding = null;
        this.held = id;
        hold(cx);
      });
      this.holding = { at: e.position, task };
    });
  }

  // Whether the click on the row `id` only ends a hold. It says so once.
  /** @param {string} id */
  endsHold(id) {
    if (this.held !== id) return false;
    this.held = null;
    return true;
  }

  cancelHold() {
    this.holding?.task.cancel();
    this.holding = null;
  }

  // A pointer move anywhere in the window.
  /** @param {MouseMoveEvent} e @param {Context} cx */
  windowMove(e, cx) {
    const at = this.holding?.at;
    if (at && Math.hypot(e.position.x - at.x, e.position.y - at.y) > HOLD_SLOP) this.cancelHold();
    if (e.pressed_button !== "left") this.cancel(cx);
  }

  // A left release anywhere in the window.
  /** @param {MouseButtonEvent} event @param {Context} cx */
  windowUp({ local_position: p, bounds: b }, cx) {
    this.cancelHold();
    if (!p || !b || p.x < 0 || p.y < 0 || p.x >= b.width || p.y >= b.height) this.cancel(cx);
  }

  /** @param {Context} cx */
  cancel(cx) {
    if (!this.pressed) return;
    this.pressed = this.over = null;
    cx.notify();
  }

  // Whether the row `id` is one of the two ends of the drag.
  /** @param {string} id */
  has(id) {
    return this.pressed === id || this.over === id;
  }

  /** @param {Element} row @param {string} id @param {string[]} peers */
  draggable(row, id, peers) {
    return row
      .when(this.pressed === id && !!this.over, (el) => el.opacity(0.5))
      .on_mouse_down("left", () => { this.pressed = id; })
      .on_mouse_move((e, cx) => {
        if (!this.pressed || e.pressed_button !== "left") return;
        const over = this.pressed !== id && peers.includes(this.pressed) ? id : null;
        if (this.over !== over) { this.over = over; cx.notify(); }
      })
      .on_hover((hovered, cx) => {
        this.actions.hover(id, hovered, cx);
        if (!hovered && this.over === id) { this.over = null; cx.notify(); }
      })
      .on_mouse_up("left", (_e, cx) => {
        if (this.over !== id) return;
        this.actions.drop(this.pressed, id);
        this.cancel(cx);
      });
  }
}
