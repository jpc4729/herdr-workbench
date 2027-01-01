// The answers of a step, one below the other, and the keys that choose one.
import { ScrollHandle } from "gpui-base";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** `act` tells what it does. @typedef {{act: string, label: string, hint?: string}} Answer */

/** @template {Answer} T */
export class Answers {
  at = 0;
  scroll = ScrollHandle.new();

  /** Call in `init`: no native state can start during `render`. @param {() => void} focus gives the keyboard to the answers */
  constructor(focus) {
    this.focus = focus;
  }

  /** @returns {T[]} */
  choices() {
    return [];
  }

  /** @param {T} _choice @param {Context} _cx */
  answer(_choice, _cx) {}

  /** @param {number} at */
  moveTo(at) {
    this.at = at;
    this.scroll.scroll_to_item(at);
  }

  /** A click. The choice is the one that the user saw, because the list can be another one by now. @param {T} choice @param {number} at @param {Context} cx */
  press(choice, at, cx) {
    this.at = at;
    this.focus();
    this.answer(choice, cx);
  }

  /** Whether the step used the key. `pressed`: it is new, and no button has the keyboard. @param {KeyEvent} e @param {boolean} pressed @param {Context} cx */
  key({ key, keystroke }, pressed, cx) {
    const list = this.choices();
    if (key === "enter") {
      if (pressed && list.length) this.answer(list[this.at], cx);
      return true;
    }
    const move = key === "down" || keystroke === "tab" ? 1 : key === "up" || keystroke === "shift-tab" ? -1 : 0;
    if (!move || !list.length) return false;
    this.moveTo((this.at + move + list.length) % list.length);
    this.focus();
    return true;
  }
}
