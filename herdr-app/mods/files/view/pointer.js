// The pointer over the list of the Explorer: the row under it, the buttons over that row, and where a row is in the window.
import { settings } from "herdr";
import { INSET, ROW, branchButton, rowButton } from "./rows.js";

/** @import { Context, Element, MouseMoveEvent, Point } from "gpui-kit" */
/** @import { VirtualListScrollHandle } from "gpui-base" */
/** @import { Row } from "../tree/project.js" */
/** @import { Presses, Scene } from "./rows.js" */
/** What it needs of the panel. `chosen` comes with a click on a button over a row, and `keys` says that the click is from the keyboard.
 * @typedef {{ rows: Row[], scroll: VirtualListScrollHandle, pointerPressed(cx: Context): void, chosen(row: Row, what: "menu" | "checkouts", keys: boolean): void }} Panel */

const zoom = () => Number(settings().zoom) || 1;

export class Pointer {
  /** The key of the row under it. @type {string | null} */
  row = null;
  /** Where the list starts in the window, as the last move said. @type {Point | null} */
  corner = null;
  /** Whether it pressed the button that the next click is for. */
  pressed = false;

  /** @param {Panel} panel */
  constructor(panel) {
    this.panel = panel;
  }

  /** From the top of the list to a row, as it is scrolled. @param {number} at */
  topOf(at) {
    return at * ROW - this.panel.scroll.offset().y;
  }

  /** @param {MouseMoveEvent} e @param {Context} cx */
  moved({ position, local_position: at, bounds }, cx) {
    const { rows, scroll } = this.panel, over = at && bounds && at.x >= 0 && at.y >= 0 && at.x < bounds.width && at.y < bounds.height;
    if (at) this.corner = { x: position.x - at.x, y: position.y - at.y };
    this.goTo(over ? rows[Math.floor((at.y / zoom() + scroll.offset().y) / ROW)]?.key ?? null : null, cx);
  }

  /** @param {string | null} row @param {Context} cx */
  goTo(row, cx) {
    if (row === this.row) return;
    this.row = row;
    cx.notify();
  }

  /** Whether a click on a button is from the keyboard. */
  byKeyboard() {
    const { pressed } = this;
    this.pressed = false;
    return !pressed;
  }

  /** The place in the window below a row, or above it if a popup of this height does not fit there. Null before the first move. @param {number} at @param {number} height */
  below(at, height) {
    if (!this.corner) return null;
    const by = zoom(), top = this.corner.y + this.topOf(at) * by, under = top + ROW * by;
    return { x: this.corner.x + INSET * by, y: under + height * by <= window.viewport_size().height ? under : Math.max(0, top - height * by) };
  }

  /** The buttons over the row under it. @param {Scene} scene @returns {Element[]} */
  buttons(scene) {
    const { rows } = this.panel, at = rows.findIndex((row) => row.key === this.row), row = rows[at];
    if (!row || (row.kind && row.kind !== "project")) return [];
    const over = { row, top: this.topOf(at) };
    /** @param {"menu" | "checkouts"} what @returns {Presses} */
    const presses = (what) => ({
      down: (cx) => { this.pressed = true; this.panel.pointerPressed(cx); },
      press: () => this.panel.chosen(row, what, this.byKeyboard()),
    });
    return [...(row.branch && scene.several(row) ? [branchButton(over, scene, presses("checkouts"))] : []), rowButton(over, presses("menu"), scene.t)];
  }
}
