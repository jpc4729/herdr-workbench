// A text area that sends its text: the commit message in Git and in the Commit dialog, where Enter adds a line and
// Cmd+Enter sends, and the prompts of Sharpen, where Enter sends and Shift+Enter adds a line. Up and Down in an empty one
// can bring back earlier texts.
import { TextareaState } from "gpui-base";
import { followTyping } from "../keyboard.js";

/** @import { Context, Element } from "gpui-kit" */
/** `enter`: Enter alone sends. `earlier`: the texts to bring back, the newest first. @typedef {{ placeholder: string, rows: [number, number], enter?: boolean, earlier?: () => string[] | Promise<string[]>, changed: (cx: Pick<Context, "notify">) => void, send: (text: string, cx: Context) => void, focus: (on: boolean, cx: Context) => void }} Options */

/** The text without the line break that the key itself puts at the cursor of a text area, also in place of the selected text. @param {string} value @param {number} cursor @param {string} earlier the text before the last change */
function beforeEnter(value, cursor, earlier) {
  const before = value.slice(0, cursor), head = before.replace(/\n[ \t]*$/, ""), tail = value.slice(cursor);
  const broke = head !== before && earlier.length >= head.length + tail.length && earlier.startsWith(head) && earlier.endsWith(tail);
  return broke ? earlier : value;
}

export class MessageField {
  /** The text before the last change, and the text now. */
  texts = ["", ""];
  /** The earlier text in the field, by its place in the list. @type {{ list: string[], at: number } | null} */
  recalled = null;
  free = true; // what `recalls` gave at the last draw

  /** @param {Options} options */
  constructor({ placeholder, rows, enter = false, earlier, changed, send, focus }) {
    this.earlier = earlier;
    this.changed = changed;
    this.send = send;
    const input = this.input = TextareaState.new({ placeholder });
    input.set_auto_grow(...rows);
    input.on("change", (_e, cx) => {
      this.note();
      changed(cx);
      if (earlier && this.recalls() !== this.free) cx.notify();
    });
    input.on("submit", (e, cx) => { if (enter ? !e?.shift : e?.secondary) send(this.beforeEnter(), cx); });
    followTyping(input, focus);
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

  /** Whether Up and Down can replace the text: only an empty one, or an earlier one that the user did not change. */
  recalls() {
    const text = this.input.value(), { recalled } = this;
    return !text || text === recalled?.list[recalled.at];
  }

  /** As in a shell: Up (1) brings the text before this one, and Down (-1) goes back to the empty field. @param {1 | -1} by @param {Context} cx @returns {boolean} false if the key is for the text area */
  recall(by, cx) {
    const { input, recalled } = this, empty = !input.value();
    if (!this.recalls() || input.selected_range().start || empty && by < 0) return false;
    if (!empty) this.show(recalled.list, recalled.at + by, cx);
    else cx.spawn(async (cx) => {
      const list = await this.earlier();
      if (!input.value()) this.show(list, 0, cx);
    });
    return true;
  }

  /** @param {string[]} list @param {number} at -1 is the empty field @param {Pick<Context, "notify">} cx */
  show(list, at, cx) {
    if (at >= list.length) return;
    this.recalled = { list, at };
    this.set(list[at] ?? "");
    this.input.set_selected_range({ start: 0, end: 0 }); // where Up and Down go on
    this.changed(cx);
  }
}

/** Up and Down of a field with earlier texts, for `cx.bind_keys`, because the text area's own bindings take both before a key handler does. @param {string} name of its key context and its actions */
export const recallKeys = (name) => ["up", "down"].map((keystroke) => ({ keystroke, action: `${name}.${keystroke}`, context: `${name} > Input` }));

/** What is around such a field. @template {Element} E @param {E} el @param {MessageField} field @param {string} name as for recallKeys */
export function recalling(el, field, name) {
  field.free = field.recalls();
  const press = (/** @type {1 | -1} */ by) => (/** @type {unknown} */ _e, /** @type {Context} */ cx) => { if (!field.recall(by, cx)) cx.propagate(); };
  return el.when(field.free, (one) => one.key_context(name)).on_action(`${name}.up`, press(1)).on_action(`${name}.down`, press(-1));
}
