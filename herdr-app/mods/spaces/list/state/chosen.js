// What the user chose in the list: the view, the filter of Sessions and the last row that waited, and which row to keep in
// sight after that.
import { resultId } from "./rows.js";
import { WaitingJump } from "../../state/waiting.js";
import { inSessions } from "../../../../shared/window/layout/views.js";

/** @import { SessionFilter, SessionItem } from "../../model/waiting.js" */

export class Chosen {
  /** Whether Sessions shows, and not Spaces. */
  sessionsView = false;
  /** That of Sessions without a search. @type {SessionFilter} */
  filter = "all";
  jump = new WaitingJump();
  /** The row that had the keyboard when it left the filter. @type {string | null} */
  leftId = null;
  /** The row that the bar of the checked sessions can cover when it opens, until the next draw shows it. @type {string | null} */
  covered = null;

  /** The bar says which view shows. Whether it is another one now. */
  follow() {
    const sessions = inSessions();
    if (this.sessionsView === sessions) return false;
    this.leftId = null;
    this.sessionsView = sessions;
    return true;
  }

  /** Whether it is another filter. @param {SessionFilter} filter */
  choose(filter) {
    this.leftId = null;
    if (this.filter === filter) return false;
    this.filter = filter;
    return true;
  }

  /** Whether the filter shows a session. @param {Pick<SessionItem, "state">} item */
  matches = (item) => this.filter === "all" || item?.state === this.filter;

  /** @param {string} id */
  left(id) {
    this.leftId = id;
  }

  /** The session that left the filter because it works again. @param {SessionItem[]} choices those of Sessions, or none during a search */
  resumed(choices) {
    const item = choices.find((x) => x.state === "running" && resultId(x) === this.leftId);
    if (!item) this.leftId = null;
    return item ?? null;
  }

  /** @param {string} id */
  cover(id) {
    this.covered = id;
  }

  /** The covered row, only once. */
  uncover() {
    const id = this.covered;
    this.covered = null;
    return id;
  }
}
