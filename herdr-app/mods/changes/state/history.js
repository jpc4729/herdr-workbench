// The last commits, which the panel asks Git for only while their list is open.
import { errorMessage } from "../../../shared/errors.js";
import { history } from "../data/history.js";

/** @import { At } from "../data/git.js" */
/** @import { Commit } from "../model/history.js" */

const PAGE = 10;

export class History {
  open = false;
  count = PAGE;
  /** @type {Commit[] | null} */
  commits = null;
  hasMore = false;
  error = "";
  looks = 0; // how often a look found another history

  clear() {
    this.count = PAGE;
    this.set(null, false, "");
  }

  /** @param {Commit[] | null} commits @param {boolean} more @param {string} error */
  set(commits, more, error) {
    if (JSON.stringify([commits, more, error]) === JSON.stringify([this.commits, this.hasMore, this.error])) return;
    [this.commits, this.hasMore, this.error] = [commits, more, error];
    this.looks++;
  }

  /** @param {At} at @param {() => boolean} current */
  async load(at, current) {
    if (!this.open) return;
    try {
      const { commits, more } = await history(at, this.count);
      if (current()) this.set(commits, more, "");
    } catch (e) {
      if (current()) this.set(this.commits, this.hasMore, errorMessage(e));
    }
  }

  /** The same number means the same list. */
  look() {
    return this.open ? this.looks : -1;
  }

  toggle() {
    this.open = !this.open;
  }

  /** The user asks for more. */
  grow() {
    this.count += 2 * PAGE;
  }
}
