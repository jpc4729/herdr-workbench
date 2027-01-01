// The Git commands that show in Output. The log is read again while they do, because another window can write it.
import { errorText } from "../../../shared/errors.js";
import { readLog } from "../data/git.js";
import { logEntries, outputMarkdown, shownEntries } from "../model/output.js";

/** @import { Context } from "gpui-kit" */
/** @import { LogEntry } from "../model/output.js" */
/** `output` is Markdown. @typedef {LogEntry & { output: string | null }} Row */

export class GitLog {
  /** Null until the first read. @type {Row[] | null} */
  rows = null;
  error = "";
  /** @type {LogEntry[]} */
  entries = [];
  /** The log as it was read last. @type {string | null | undefined} */
  text = undefined;
  reading = false;
  /** @type {string | null} */
  checkout = null;

  /** @param {boolean} onlyHere show the commands in one checkout @param {() => void} lost */
  constructor(onlyHere, lost) {
    this.onlyHere = onlyHere;
    this.lost = lost;
  }

  /** The checkout that the rows are limited to. */
  get here() {
    return this.onlyHere ? this.checkout : null;
  }

  /** @param {string | null} checkout @param {Context} cx */
  start(checkout, cx) {
    this.checkout = checkout;
    if (this.rows) { // a read before this knew no checkout
      this.fit();
      cx.notify();
    }
    this.read(cx);
  }

  /** @param {Context} cx */
  readAgain(cx) {
    this.lost();
    this.read(cx);
  }

  /** @param {Context} cx */
  read(cx) {
    if (this.reading) return;
    this.reading = true;
    cx.spawn(async (cx) => {
      const { text, error } = await readLog().then((text) => ({ text, error: "" }), (e) => ({ text: this.text, error: errorText(e) }));
      this.reading = false;
      if (text === this.text && error === this.error) return;
      if (text !== this.text) this.entries = logEntries(text);
      Object.assign(this, { text, error });
      this.fit();
      cx.notify();
    });
  }

  /** @param {boolean} onlyHere @param {Context} cx */
  limit(onlyHere, cx) {
    this.onlyHere = onlyHere;
    this.fit();
    cx.notify();
  }

  /** The outputs are long, so a draw does not read them. */
  fit() {
    this.rows = shownEntries(this.entries, this.here).map((entry) => ({ ...entry, output: outputMarkdown(entry) }));
  }
}
