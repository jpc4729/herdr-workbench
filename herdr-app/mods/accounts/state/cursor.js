// The row of the list that the keys chose, and which kept histories are open.
import { ScrollHandle } from "gpui-base";
import { cursorRows, firstCursor, keyOf } from "../model/rows.js";

/** @import { CursorRow } from "../model/rows.js" */
/** @import { Accounts } from "./accounts.js" */

export class Cursor {
  scroll = ScrollHandle.new();
  at = 0;
  /** @type {CursorRow[]} */
  rows = [];
  /** The tools whose kept history shows. @type {Set<string>} */
  open = new Set();
  /** The child of the list that the last frame scrolled to. @type {number | null} */
  shown = null;

  /** Call in `init`: no native state can start during `render`. @param {Accounts} accounts */
  constructor(accounts) {
    this.accounts = accounts;
  }

  get row() {
    return this.rows[this.at];
  }

  /**
   * Takes the new rows. It never goes to another account by itself, because the next key would act on that one: it stays on its row, and if
   * that one is gone, it goes to a row that is no account.
   */
  place() {
    const { row } = this, at = this.read(row && keyOf(row));
    this.at = at >= 0 ? at : row ? this.rows.findIndex((a) => "row" in a && (a.tool === row.tool || !a.tool)) : firstCursor(this.rows);
  }

  /** Takes the rows of now, and gives the place of one or -1. @param {string} [key] */
  read(key) {
    this.rows = cursorRows(this.accounts.sections(), this.open);
    return this.rows.findIndex((a) => keyOf(a) === key);
  }

  /** @param {-1 | 1} by */
  move(by) {
    this.at = (this.at + by + this.rows.length) % this.rows.length;
  }

  /** Goes to a row, if the list has it. @param {string} key */
  find(key) {
    const at = this.read(key);
    if (at >= 0) this.at = at;
  }

  /** Shows the kept history of a tool. @param {string} tool */
  unfold(tool) {
    this.open.add(tool);
    this.place();
  }

  /** Shows or hides it. @param {string} tool */
  fold(tool) {
    if (!this.open.delete(tool)) this.open.add(tool);
    this.place();
  }

  /** The next frame scrolls to the row again, also if it has the same place. */
  forget() {
    this.shown = null;
  }

  /** Scrolls to the child of the list with the row, once for each move. @param {number} child -1 for none */
  reveal(child) {
    if (child >= 0 && child !== this.shown) this.scroll.scroll_to_item(child);
    this.shown = child;
  }
}
