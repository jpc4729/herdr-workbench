import { focused, run } from "herdr";

/** @import { Context } from "gpui-kit" */

// A row's focus ring is a 1 px border, clear until the row has the keyboard.
// Each row takes it off its padding, so its lanes stay where they were.
export const RING = 1;

// Gives the keyboard to the pane that herdr says has the focus, else to its
// layout terminal block.
export function giveKeyboardBack() {
  const pane = focused();
  if (pane?.pane) run("pane.focus", { pane: pane.pane });
  else if (pane?.terminal) run("pane.focus", { terminal: pane.terminal });
}

/** Draws the ring of a panel away when the keyboard leaves, because Herdr does not say that. */
export class RingWatch {
  watching = false;

  /** Call at each draw of the ring. @param {() => boolean} shows whether the ring must still show @param {Context} cx */
  watch(shows, cx) {
    if (this.watching) return;
    this.watching = true;
    cx.timer.after(80, (cx) => {
      this.watching = false;
      if (shows()) this.watch(shows, cx);
      else cx.notify();
    });
  }
}
