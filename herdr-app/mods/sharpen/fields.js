// The text fields of the panel: which one has the keyboard, and which one had it last. Enter sends their text.
import { MessageField } from "../../shared/ui/controls/message.js";

/** @import { Context } from "gpui-kit" */

const JUST = 1000; // ms

export class Fields {
  /** The field with the keyboard. @type {MessageField | null} */
  typing = null;
  /** The field that lost the keyboard last, and when. @type {{ field: MessageField, at: number } | null} */
  left = null;
  /** Whether each one had a text to send when it was drawn. @type {WeakMap<MessageField, boolean>} */
  drawn = new WeakMap();

  /** @param {() => boolean} changed says whether another text changes more than the field */
  constructor(changed) {
    this.changed = changed;
  }

  /** Not in `render`: a field is native state. @param {string} placeholder @param {number} rows @param {(text: string, cx: Context) => void} send */
  make(placeholder, rows, send) {
    /** @type {MessageField} */
    const field = new MessageField({
      placeholder, rows: [rows, 12], enter: true, send,
      changed: (cx) => { if (this.changed() || this.drawn.get(field) !== this.filled(field)) cx.notify(); },
      focus: (on, cx) => {
        if (on) this.typing = field;
        else if (this.typing === field) this.leave(field);
        cx.notify();
      },
    });
    return field;
  }

  /** @param {MessageField} field */
  leave(field) {
    this.typing = null;
    this.left = { field, at: Date.now() };
  }

  /** Call it where the field is drawn. @param {MessageField} field */
  canSend(field) {
    const filled = this.filled(field);
    this.drawn.set(field, filled);
    return filled;
  }

  /** @param {MessageField} field */
  filled(field) {
    return Boolean(field.input.value().trim());
  }

  /** The field that a click took the keyboard from, or that has it now. */
  last() {
    return this.typing ?? (this.left && Date.now() - this.left.at < JUST ? this.left.field : null);
  }

  /** @param {MessageField} field @returns {boolean} whether it had the keyboard, which GPUI drops */
  release(field) {
    const typing = this.typing === field;
    if (typing) this.typing = null;
    if (this.left?.field === field) this.left = null;
    field.input.release();
    return typing;
  }
}
