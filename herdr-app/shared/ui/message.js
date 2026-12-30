// A text area that sends its text: the commit message in Git and in the Finish dialog, where Enter adds a line and
// Cmd+Enter sends, and the prompts of Sharpen, where Enter sends and Shift+Enter adds a line.
import { TextareaState } from "gpui-base";

/** @import { Context } from "gpui-kit" */
/** `enter`: Enter alone sends. @typedef {{ placeholder: string, rows: [number, number], enter?: boolean, changed: (cx: Context) => void, send: (text: string, cx: Context) => void, focus: (on: boolean, cx: Context) => void }} Options */

/** The text without the line break that the key itself puts at the cursor of a text area, also in place of the selected text. @param {string} value @param {number} cursor @param {string} earlier the text before the last change */
export function beforeEnter(value, cursor, earlier) {
  const before = value.slice(0, cursor), head = before.replace(/\n[ \t]*$/, ""), tail = value.slice(cursor);
  const broke = head !== before && earlier.length >= head.length + tail.length && earlier.startsWith(head) && earlier.endsWith(tail);
  return broke ? earlier : value;
}

export class MessageField {
  /** @param {Options} options */
  constructor({ placeholder, rows, enter = false, changed, send, focus }) {
    this.send = send;
    /** The text before the last change, and the text now. */
    this.texts = ["", ""];
    const input = this.input = TextareaState.new({ placeholder });
    input.set_auto_grow(...rows);
    input.on("change", (_e, cx) => {
      this.note();
      changed(cx);
    });
    input.on("submit", (e, cx) => { if (enter ? !e?.shift : e?.secondary) send(this.beforeEnter(), cx); });
    input.on("focus", (_e, cx) => focus(true, cx));
    input.on("blur", (_e, cx) => focus(false, cx));
  }

  note() {
    const value = this.input.value();
    if (value !== this.texts[1]) this.texts = [this.texts[1], value];
  }

  beforeEnter() {
    this.note();
    return beforeEnter(this.texts[1], this.input.selected_range().start, this.texts[0]);
  }

  /** @param {string} text */
  set(text) {
    this.texts = [text, text];
    this.input.set_value(text);
  }
}
