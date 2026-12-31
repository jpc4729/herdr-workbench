// The filter of a list: a small field that shows only when the user wants it, or always if it is `fixed`. A
// panel makes one in `init`, and asks `matches` for each of its lines.
import { InputState } from "gpui-base";
import { iconButton } from "../controls/button.js";
import { textField } from "../controls/field.js";
import { ICON } from "../icon.js";
import { PAD } from "../look.js";
import { noMatch } from "../layout/state.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Theme } from "../look.js" */
/** @import { Lines } from "./lines.js" */
/** `name`: what it filters, such as "sources". `back` gives the keyboard to the panel. @typedef {{ name: string, lines: Pick<Lines, "choose" | "key">, back: (cx: Context) => void, fixed?: boolean }} Options */

/** Whether the texts have each word of the query, in any order. @param {string} query @param {(string | null | undefined)[]} texts */
export function matches(query, texts) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = texts.filter(Boolean).join("\n").toLowerCase();
  return words.every((word) => text.includes(word));
}

const MOVES = ["up", "down", "pageup", "pagedown"]; // one line of text has no use for them

export class Filter {
  open = false;
  /** Whether the field has the keyboard. */
  typing = false;

  /** Call in `init`: no native state can start during `render`. @param {Options} options */
  constructor({ name, lines, back, fixed = false }) {
    this.name = name;
    this.fixed = this.open = fixed;
    this.lines = lines;
    this.back = back;
    this.input = InputState.new({ placeholder: `${fixed ? "Search" : "Filter"} ${name}` });
    this.input.on("change", (_e, cx) => { this.changed(cx); });
    this.input.on("submit", (_e, cx) => { lines.key("enter", true, cx); });
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
  }

  /** Other words choose the first thing found, so that Enter never presses a button that the user chose before. @param {Context} cx */
  changed(cx) {
    this.lines.choose("");
    cx.notify();
  }

  release() {
    this.input.release();
  }

  /** The words of the user, or "" with no filter. */
  query() {
    return this.open ? this.input.value().trim() : "";
  }

  /** @param {(string | null | undefined)[]} texts */
  matches(...texts) {
    return matches(this.query(), texts);
  }

  /** What an empty list says. */
  nothing() {
    return noMatch(this.query());
  }

  /** @param {Context} cx @param {string} [text] what the user typed to open it */
  show(cx, text = "") {
    if (!this.open || text) {
      this.input.set_value(text);
      this.input.set_selected_range({ start: text.length, end: text.length });
    }
    this.open = true;
    this.input.focus();
    this.changed(cx);
  }

  /** Clear it, and close it if it does not always show. @param {Context} cx */
  hide(cx) {
    this.open = this.fixed;
    this.typing = false;
    this.input.set_value("");
    this.back(cx);
    this.changed(cx);
  }

  /**
   * Call it first for each key of the panel. "done" is a key that the filter used, and "text" one that belongs to the field.
   * "" is for the panel, also the arrows while the user types. `focused`: the panel itself has the keyboard.
   * @param {Pick<KeyEvent, "key"> & Partial<KeyEvent>} event @param {boolean} focused @param {Context} cx @returns {"" | "done" | "text"}
   */
  key({ key, key_char, modifiers }, focused, cx) {
    if (this.open && key === "escape" && (!this.fixed || this.query())) {
      this.hide(cx);
      return "done";
    }
    if (this.typing) return MOVES.includes(key) || key === "escape" ? "" : "text";
    // Space and Enter press the chosen line.
    if (!focused || key === "space" || key === "enter" || !key_char?.trim() || modifiers?.platform || modifiers?.control || modifiers?.alt || modifiers?.function) return "";
    this.show(cx, this.open ? this.input.value() + key_char : key_char);
    return "done";
  }

  /** The button that opens and closes it. @param {Theme} t */
  button(t) {
    const about = this.open ? "Close the filter (Esc)" : `Filter ${this.name}. You can also start to type.`;
    return iconButton({ id: "filter-open", icon: ICON.filter, about, on: this.open, press: (cx) => this.open ? this.hide(cx) : this.show(cx) }, t);
  }

  /** The field. Draw it only while `open`. In a popup, the caller gives the space around it. @param {Theme} t @param {"row" | "dialog"} [size] */
  field(t, size) {
    const field = textField({
      id: "filter", input: this.input, label: `${this.fixed ? "Search" : "Filter"} ${this.name}. Escape clears it`, typing: this.typing, size, icon: this.fixed ? ICON.search : ICON.filter,
      clear: !this.fixed || this.query() ? (cx) => this.hide(cx) : undefined,
    }, t);
    return size === "dialog" ? field : field.mx(PAD).mb(8);
  }
}
