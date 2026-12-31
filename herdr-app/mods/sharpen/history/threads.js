// The threads that are open, each with a field to go on in it, and what the user left in those that are closed.

/** @import { Context } from "gpui-kit" */
/** @import { MessageField } from "../../../shared/ui/controls/message.js" */
/** @import { Entry } from "../../../shared/sharpen/model.js" */
/** @import { Reads } from "../../../shared/sharpen/source.js" */
/** @import { Fields } from "../fields.js" */
/** `alone`: the user left out its session. @typedef {{ text: string, alone: boolean }} Left */
/** `lost`: the thread with the keyboard closed. `orphan` gets the text of one that another window deleted. @typedef {{ send: (id: string, text: string, cx: Context) => void, lost: () => void, orphan: (text: string, typing: boolean) => void }} Panel */

export class Threads {
  /** The field of each open thread. @type {Map<string, MessageField>} */
  open = new Map();
  /** The threads whose session the user left out. @type {Set<string>} */
  alone = new Set();
  /** The text that the user left in a thread that is closed now. @type {Map<string, string>} */
  unsent = new Map();
  /** The threads of the last read, or null before the first one. @type {Set<string> | null} */
  known = null;

  /** @param {Fields} fields @param {Panel} panel */
  constructor(fields, panel) {
    this.fields = fields;
    this.panel = panel;
  }

  release() {
    for (const field of this.open.values()) field.input.release();
  }

  /** @param {string} id */
  show(id) {
    if (this.open.has(id)) return;
    const field = this.fields.make("Say what to change, such as “shorter”", 1, (text, cx) => this.panel.send(id, text, cx));
    field.set(this.unsent.get(id) ?? "");
    this.unsent.delete(id);
    this.open.set(id, field);
  }

  /** @param {string} id @returns {boolean} whether its field had the keyboard */
  hide(id) {
    const field = this.open.get(id);
    if (!field) return false;
    if (field.input.value()) this.unsent.set(id, field.input.value());
    this.open.delete(id);
    const typing = this.fields.release(field);
    if (typing) this.panel.lost();
    return typing;
  }

  /** @param {string} id */
  toggle(id) {
    if (this.open.has(id)) this.hide(id);
    else this.show(id);
  }

  /** Close a thread that goes away. @param {string} id @returns {Left} what `put` brings back */
  take(id) {
    this.hide(id);
    const left = { text: this.unsent.get(id) ?? "", alone: this.alone.delete(id) };
    this.unsent.delete(id);
    this.known?.delete(id);
    return left;
  }

  /** @param {string} id @param {Left} left */
  put(id, { text, alone }) {
    if (alone) this.alone.add(id);
    if (text) this.giveBack(id, text);
  }

  /** @param {string} id @param {string} text @returns {boolean} false if the thread has another text now */
  giveBack(id, text) {
    const field = this.open.get(id);
    if (field ? field.input.value() : this.unsent.get(id)) return false;
    if (field) field.set(text);
    else this.unsent.set(id, text);
    return true;
  }

  /** Open the threads that are new here, such as one of “Sharpen what I typed”, or at first only the newest. Forget those that are gone. @param {string[]} ids */
  settle(ids) {
    const { known, open, alone, unsent } = this;
    this.known = new Set(ids);
    for (const id of known ? ids.filter((id) => !known.has(id)) : ids.slice(0, 1)) this.show(id);
    for (const id of new Set([...open.keys(), ...alone, ...unsent.keys()])) {
      if (this.known.has(id)) continue;
      const typing = this.hide(id), text = unsent.get(id);
      unsent.delete(id);
      alone.delete(id);
      if (text) this.panel.orphan(text, typing);
    }
  }

  /** What the next run of a thread reads: the same as the last one, but no session that the user left out. @param {string} id @param {Entry} last @returns {Required<Reads>} */
  reads(id, { session = null, repo = null }) {
    return { session: this.alone.has(id) ? null : session, repo };
  }
}
