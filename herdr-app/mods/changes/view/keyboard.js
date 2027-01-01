// Who has the keyboard: the list of the panel, its field, a button or a terminal. The panel gets it only when the user asks.
import { giveKeyboardBack, RingWatch } from "../../../shared/ui/keyboard.js";

/** @import { Context, Element } from "gpui-kit" */

export class Keyboard {
  /** The keyboard moved last, not the pointer: only then the cursor has a ring. */
  shown = false;
  /** The pointer went down on a button, so the click must leave the keyboard where it was. */
  pressed = false;
  /** Where the keyboard was when an overlay opened. @type {"list" | "field" | "elsewhere" | null} */
  asked = null;
  ringWatch = new RingWatch();

  /** @param {Context} cx */
  constructor(cx) {
    this.handle = cx.focus_handle();
  }

  /** Whether the list has it. */
  inList() {
    return this.handle.is_focused();
  }

  /** Whether the cursor of the list has a ring now. @param {Context} cx */
  rings(cx) {
    const on = () => this.shown && this.inList();
    if (on()) this.ringWatch.watch(on, cx);
    return on();
  }

  /** The list gets the keyboard, and shows it. */
  take() {
    this.handle.focus();
    this.shown = true;
  }

  /** An overlay opens, and gives the keyboard back when it closes. @param {boolean} typing whether the field has it */
  lend(typing) {
    this.asked = typing ? "field" : this.inList() ? "list" : "elsewhere";
  }

  /** A button whose click must leave the keyboard in the terminal. At the press, giving it back could cancel the click. @template {Element} E @param {E} button */
  own(button) {
    return button.on_mouse_down("left", () => { this.pressed = true; });
  }

  /** Call it at the click of such a button. Whether the pointer pressed it, and not the keyboard. */
  endPress() {
    const { pressed } = this;
    this.pressed = false;
    if (pressed) giveKeyboardBack();
    return pressed;
  }

  /** Call it at the click of such a button that goes away with what it does: GPUI would drop the keyboard. */
  leavesButton() {
    if (!this.endPress()) this.take();
  }

  /** A click leaves the keyboard in the terminal, as in the Explorer. @param {Context} cx */
  pointerPressed(cx) {
    this.shown = false;
    this.asked = null;
    cx.timer.after(0, () => { if (this.inList()) giveKeyboardBack(); });
  }
}
