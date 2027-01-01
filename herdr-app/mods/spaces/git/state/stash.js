// What Stash and Pop need of the checkout whose menu is open.
import { factsOf } from "../data/git.js";

/** @import { Context } from "gpui-kit" */
/** @import { Facts } from "../model/commands.js" */

export class StashFacts {
  /** Null while they load. @type {Facts} */
  known = null;
  /** The read that counts. @type {Promise<Facts> | null} */
  read = null;

  // Until they load, and after a read that failed, both actions stay off as "checking"; the palette's
  // Stash and Pop read again and say what failed.
  /** @param {string} path @param {Context} cx */
  load(path, cx) {
    const read = factsOf(path).catch(/** @returns {null} */ () => null);
    this.clear();
    this.read = read;
    cx.spawn(async (cx) => {
      const facts = await read;
      if (this.read !== read) return;
      this.known = facts;
      cx.notify();
    });
  }

  /** The menu closed, or it is about something else. */
  clear() {
    this.known = this.read = null;
  }
}
