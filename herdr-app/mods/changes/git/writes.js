// One write at a time in each checkout, with its errors and recovery instructions.
import { errorMessage } from "../../../shared/errors.js";
import { CommitError } from "./commands.js";

/** @import { AsyncContext, Context } from "gpui-kit" */
/** @import { At } from "./commands.js" */
/** @import Changes from "../main.js" */
/** @import { Visit } from "../main.js" */
/** `what` follows “Cannot”. `message` is the one in the field, which comes back in a later visit if this fails. @typedef {{ what: string, run: (at: At, context: Visit) => Promise<unknown>, message: string, at: At, context: Visit }} Step */
/** `what` runs now. @typedef {{ what: string, waiting: Step[] }} Running */
/** @typedef {{ note: string, message: string, context: Visit }} Notice */

/** The first line says what failed. The output of a command is on lines of its own. @param {string} what @param {unknown} error */
export function failureNote(what, error) {
  const text = error instanceof CommitError ? error.message : errorMessage(error);
  return `Cannot ${what}${error instanceof CommitError || text.includes("\n") ? "\n" : ": "}${text}`;
}

export class Writes {
  /** By checkout. @type {Map<string, Running>} */
  running = new Map();
  /** By checkout, until the user acts there. @type {Map<string, Notice>} */
  notices = new Map();

  /** @param {Changes} panel */
  constructor(panel) {
    this.panel = panel;
  }

  // Not during a refresh, which would show an old state after it.
  // `waits`: it can come after the current write. A visit to another folder drops what waits.
  /** @param {Context} cx @param {string} what @param {Step["run"]} run @param {{ waits?: boolean, message?: string }} [more] @returns {void} */
  start(cx, what, run, { waits = false, message = "" } = {}) {
    const { panel } = this, { context } = panel;
    if (!panel.root || panel.busy && !waits || !panel.current(context)) return;
    const checkout = panel.checkout(), step = { what, run, message, at: panel.at(), context };
    if (panel.busy) {
      this.running.get(checkout).waiting.push(step);
      return;
    }
    const now = { what, waiting: [step] };
    panel.clearNote();
    panel.list.hovered = null;
    this.running.set(checkout, now);
    cx.spawn((cx) => this.work(now, checkout, cx));
    cx.notify();
  }

  /** @param {Running} now @param {string} checkout @param {AsyncContext} cx */
  async work(now, checkout, cx) {
    const { panel, notices } = this;
    while (now.waiting.length) {
      const { what, run, message, at, context } = now.waiting.shift();
      now.what = what;
      try {
        while (panel.loading && panel.context === context) await cx.sleep(25);
        if (panel.current(context)) await run(at, context);
      } catch (e) {
        this.remember(checkout, context, failureNote(what, e), message || notices.get(checkout)?.message);
      }
    }
    this.running.delete(checkout);
    panel.refresh(cx, true);
    cx.notify();
  }

  /** A successful commit can leave a separate index to recover, but no draft to restore.
   * @param {string} checkout @param {Visit} context @param {string} note @param {string} [message] */
  remember(checkout, context, note, message = "") {
    if (this.panel.current(context) && this.panel.checkout() === checkout) this.panel.showNote(note);
    this.notices.set(checkout, { note, message, context });
  }

  /** A notice from an earlier visit, once in each checkout. @param {boolean} entering @returns {Notice | null} */
  earlier(entering) {
    const { panel } = this, notice = this.notices.get(panel.checkout());
    if (!notice || !entering && notice.context === panel.context) return null;
    notice.context = panel.context;
    return notice;
  }
}
