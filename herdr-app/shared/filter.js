// The filter of a list: a small field that shows only when the user wants it, or always if it is `fixed`. A
// panel makes one in `init`, and asks `matches` for each of its lines.
import { div, svg } from "gpui-kit";
import { Button, Input, InputState, h_flex } from "gpui-base";

/** @import { Color, Context, KeyEvent } from "gpui-kit" */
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
    return `Nothing here has “${this.query()}”.`;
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

  /** The button that opens and closes it. @param {Record<string, Color>} t */
  button(t) {
    const said = this.open ? "Close the filter (Esc)" : `Filter ${this.name}. You can also start to type.`;
    return Button.new("filter-open").selected(this.open).flex().flex_none().items_center().justify_center().size(22).rounded(5).cursor_pointer()
      .tooltip(said).accessibility_label(said).text_color(this.open ? t.foreground : t.muted).when(this.open, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => this.open ? this.hide(cx) : this.show(cx))
      .child(svg("mods/workspace-chrome/search.svg").size(13).flex_none());
  }

  /** The field. Draw it only while `open`. @param {Record<string, Color>} t @param {number} size of its text, in px */
  field(t, size = 12.5) {
    return h_flex().id("filter").flex_none().h(28).mx(14).mb(8).pl(8).pr(3).gap(6).items_center().rounded(6).border_1().border_color(this.typing ? t.accent : t.input).bg(t.background)
      .child(svg("mods/workspace-chrome/search.svg").size(12).flex_none().text_color(t.muted))
      .child(div().flex_1().min_w(0).child(Input.new(this.input).w_full().h(24).text_size(size).text_color(t.foreground).accessibility_label(`${this.fixed ? "Search" : "Filter"} ${this.name}. Escape clears it`)))
      .when(!this.fixed || Boolean(this.query()), (el) => el.child(Button.new("filter-clear").flex().flex_none().items_center().justify_center().size(20).rounded(5).cursor_pointer().tooltip("Clear it (Esc)").accessibility_label("Clear it")
        .text_color(t.muted).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => this.hide(cx)).child(svg("mods/workspace-chrome/x.svg").size(11).flex_none())));
  }
}
