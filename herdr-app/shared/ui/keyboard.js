// Who has the keyboard: the ring of a row, the focus of a dialog, and the way back to the terminal.
import { focused, run } from "herdr";

/** @import { Context } from "gpui-kit" */
/** @import { InputState } from "gpui-base" */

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

/** A dialog takes the keyboard a second time, because what opened it can take the keyboard as it closes. @param {Context} cx @param {() => void} focus it leaves the keyboard to another control that the user chose */
export const focusAgain = (cx, focus) => cx.timer.after(600, focus);

/** Tells when a text field gets the keyboard and when it loses it, and draws the view, because the frame of the field shows it. @param {Pick<InputState, "on">} input @param {(typing: boolean, cx: Context) => void} tell */
export function followTyping(input, tell) {
  for (const typing of [true, false]) input.on(typing ? "focus" : "blur", (_e, cx) => {
    tell(typing, cx);
    cx.notify();
  });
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
