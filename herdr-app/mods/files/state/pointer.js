// The pointer over the list of the Explorer: the row under it, and where a row is in the window.
import { PANEL_ROW, zoom } from "../../../shared/ui/look.js";

/** @import { Context, MouseMoveEvent, Point } from "gpui-kit" */
/** @import { FileList } from "./rows.js" */

export const ROW = PANEL_ROW;
/** From the edge of the panel to a row, and what a row has at the right while the pointer is on it. */
export const INSET = 8;

export class Pointer {
  /** The key of the row under it. @type {string | null} */
  row = null;
  /** Where the list starts in the window, as the last move said. @type {Point | null} */
  corner = null;
  /** Whether it pressed the button that the next click is for. */
  pressed = false;

  /** @param {FileList} list */
  constructor(list) {
    this.list = list;
  }

  /** From the top of the list to a row, as it is scrolled. @param {number} at */
  topOf(at) {
    return at * ROW - this.list.scroll.offset().y;
  }

  /** @param {MouseMoveEvent} e @param {Context} cx */
  moved({ position, local_position: at, bounds }, cx) {
    const { rows, scroll } = this.list, over = at && bounds && at.x >= 0 && at.y >= 0 && at.x < bounds.width && at.y < bounds.height;
    if (at) this.corner = { x: position.x - at.x, y: position.y - at.y };
    this.goTo(over ? rows[Math.floor((at.y / zoom() + scroll.offset().y) / ROW)]?.key ?? null : null, cx);
  }

  /** @param {string | null} row @param {Context} cx */
  goTo(row, cx) {
    if (row === this.row) return;
    this.row = row;
    cx.notify();
  }

  /** The left button goes down on a button. */
  press() {
    this.pressed = true;
  }

  release() {
    this.pressed = false;
  }

  /** Whether a click on a button is from the keyboard. */
  byKeyboard() {
    const { pressed } = this;
    this.release();
    return !pressed;
  }

  /** The place in the window below a row, or above it if a popup of this height does not fit there. Null before the first move. @param {number} at @param {number} height */
  below(at, height) {
    if (!this.corner) return null;
    const by = zoom(), top = this.corner.y + this.topOf(at) * by, under = top + ROW * by;
    return { x: this.corner.x + INSET * by, y: under + height * by <= window.viewport_size().height ? under : Math.max(0, top - height * by) };
  }

  /** The row under it and its top in the list, if it has a menu. */
  over() {
    const at = this.list.rows.findIndex((row) => row.key === this.row), row = this.list.rows[at];
    return row && (!row.kind || row.kind === "project") ? { row, top: this.topOf(at) } : null;
  }
}
