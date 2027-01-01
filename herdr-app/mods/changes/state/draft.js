// The commit message in the field. It stays with its checkout while the user goes to another folder.
import { shared } from "herdr";
import { newId } from "../../../shared/window/files/editors.js";
import { MessageField } from "../../../shared/ui/controls/message.js";
import { messages } from "../data/history.js";

/** @import { Context } from "gpui-kit" */
/** @import { Checkout } from "./checkout.js" */

export class Draft {
  /** @param {Checkout} checkout @param {(cx: Context) => void} send commits with the message */
  constructor(checkout, send) {
    this.checkout = checkout;
    this.message = "";
    /** Only until Git identifies the next checkout. @type {{ checkout: string, message: string } | null} */
    this.pending = null;
    /** The field has the keyboard. */
    this.typing = false;
    /** The message that the Commit dialog got from the field, and the ticket that comes back with its commit. @type {{ checkout: string, message: string, ticket: string } | null} */
    this.handed = null;
    this.field = new MessageField({
      placeholder: "Commit message", rows: [1, 8],
      earlier: async () => {
        const { context, root } = checkout, list = root ? await messages(checkout.at()).catch(/** @returns {string[]} */ () => []) : [];
        return checkout.current(context) ? list : [];
      },
      changed: (cx) => {
        const hadMessage = Boolean(this.message.trim());
        if (this.message !== this.input.value()) this.pending = null; // typing during a lookup wins, even if the user clears it
        this.message = this.input.value();
        if (hadMessage !== Boolean(this.message.trim())) cx.notify();
      },
      send: (text, cx) => {
        this.set(text);
        send(cx);
      },
      focus: (on) => { this.typing = on; },
    });
    this.input = this.field.input;
  }

  /** @param {string} text */
  set(text) {
    this.message = text;
    this.field.set(text);
  }

  /** The field gives the keyboard away. */
  stopTyping() {
    this.typing = false;
  }

  /** Hide the draft until Git identifies the next checkout, even for a subfolder. */
  leave() {
    const checkout = this.checkout.id();
    // A second folder change can arrive before the first lookup ends.
    if (checkout) this.pending = this.message ? { checkout, message: this.message } : null;
    this.set("");
  }

  enter() {
    const checkout = this.checkout.id();
    if (this.pending?.checkout === checkout && !this.message) this.set(this.pending.message);
    this.pending = null;
    if (this.handed?.checkout !== checkout) this.handed = null;
  }

  /** A commit can finish in another folder or after the user started a new draft. @param {string} checkout its key @param {string} message */
  committed(checkout, message) {
    if (this.checkout.id() === checkout && this.message.trim() === message.trim()) this.set("");
    if (this.pending?.checkout === checkout && this.pending.message.trim() === message.trim()) this.pending = null;
  }

  /** The dialog gets the message of the field. Without one it gets nothing. */
  hand() {
    const { message } = this, checkout = this.checkout.id();
    if (!message.trim()) return {};
    if (this.handed?.message !== message || this.handed.checkout !== checkout) this.handed = { checkout, message, ticket: newId() };
    return { message, ticket: this.handed.ticket };
  }

  /** The dialog committed with the message of the field. The sidebar gives the ticket back. Another window can have the same message in its field. */
  dropCommitted() {
    if (!this.handed || shared("workbench-changes.committed") !== this.handed.ticket) return;
    this.committed(this.handed.checkout, this.handed.message);
    this.handed = null;
  }
}
