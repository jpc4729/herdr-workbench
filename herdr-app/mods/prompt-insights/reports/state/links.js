// The sessions of a report that the search index has, so that they can open.
import { findSessions } from "../data/links.js";

/** @import { Context } from "gpui-kit" */
/** @import { Selection } from "../../history/model/pages.js" */
/** @import { Session } from "../model/numbers.js" */

export class SessionLinks {
  /** @type {Map<string, Selection>} */
  found = new Map();
  /** What the last answer was, or "" while the first one is on its way. @type {"" | "ready" | "failed"} */
  state = "";
  /** The look that counts. @type {symbol | null} */
  request = null;

  /** @param {Context} cx @param {Session[]} sessions @param {number} days */
  load(cx, sessions, days) {
    const request = this.request = Symbol();
    if (!this.found.size) this.state = "";
    cx.spawn(async (cx) => {
      try {
        const found = await findSessions(sessions, days, () => this.request === request);
        if (this.request !== request) return;
        this.found = found;
        this.state = "ready";
      } catch {
        if (this.request !== request) return;
        this.found = new Map();
        this.state = "failed";
      }
      cx.notify();
    });
  }

  /** Nobody waits for the answer. */
  cancel() {
    this.request = null;
  }
}
