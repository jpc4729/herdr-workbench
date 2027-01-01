// One write at a time in each checkout, with its errors and recovery instructions.
import { failureNote } from "../model/words.js";

/** @import { AsyncContext, Context } from "gpui-kit" */
/** @import { At } from "../data/git.js" */
/** @import { Checkout, Visit } from "./checkout.js" */
/** `what` follows “Cannot”. `message` is the one in the field, which comes back in a later visit if this fails. @typedef {{ what: string, run: (at: At, context: Visit) => Promise<unknown>, message: string, at: At, context: Visit }} Step */
/** `what` runs now. @typedef {{ what: string, waiting: Step[] }} Running */
/** @typedef {{ note: string, message: string, context: Visit }} Notice */

export class Writes {
  /** By checkout. @type {Map<string, Running>} */
  running = new Map();
  /** By checkout, until the user acts there. @type {Map<string, Notice>} */
  notices = new Map();
  /** Why an action of the user did not work. @type {string | null} */
  note = null;

  /** @param {Checkout} checkout */
  constructor(checkout) {
    this.checkout = checkout;
  }

  /** @param {string | null} note */
  show(note) {
    this.note = note;
  }

  /** @param {string} what follows “Cannot” @param {unknown} error */
  fail(what, error) {
    this.show(failureNote(what, error));
  }

  /** The user acts, and has seen the note. */
  clear() {
    this.note = null;
    this.notices.delete(this.checkout.id());
  }

  /** Not during a refresh, which would show an old state after it. `waits`: it can come after the current write. A visit to another folder drops what waits. @param {Context} cx @param {string} what @param {Step["run"]} run @param {{ waits?: boolean, message?: string }} [more] @returns {void} */
  start(cx, what, run, { waits = false, message = "" } = {}) {
    const { checkout } = this, { context, busy } = checkout;
    if (!checkout.root || busy && !waits || !checkout.current(context)) return;
    const id = checkout.id(), step = { what, run, message, at: checkout.at(), context };
    if (busy) {
      this.running.get(id).waiting.push(step);
      return;
    }
    const now = { what, waiting: [step] };
    this.clear();
    checkout.tell.moved();
    this.running.set(id, now);
    cx.spawn((cx) => this.work(now, id, cx));
    cx.notify();
  }

  /** @param {Running} now @param {string} id @param {AsyncContext} cx */
  async work(now, id, cx) {
    const { checkout, notices } = this;
    while (now.waiting.length) {
      const { what, run, message, at, context } = now.waiting.shift();
      now.what = what;
      try {
        while (checkout.loading && checkout.context === context) await cx.sleep(25);
        if (checkout.current(context)) await run(at, context);
      } catch (e) {
        this.remember(id, context, failureNote(what, e), message || notices.get(id)?.message);
      }
    }
    this.running.delete(id);
    checkout.refresh(cx, true);
    cx.notify();
  }

  /** A successful commit can leave a separate index to recover, but no draft to restore.
   * @param {string} id of the checkout @param {Visit} context @param {string} note @param {string} [message] */
  remember(id, context, note, message = "") {
    if (this.checkout.current(context) && this.checkout.id() === id) this.show(note);
    this.notices.set(id, { note, message, context });
  }

  /** A notice from an earlier visit, once in each checkout. @param {boolean} entering @returns {Notice | null} */
  earlier(entering) {
    const { context } = this.checkout, notice = this.notices.get(this.checkout.id());
    if (!notice || !entering && notice.context === context) return null;
    notice.context = context;
    return notice;
  }
}
