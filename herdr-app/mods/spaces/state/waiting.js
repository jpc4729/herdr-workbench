// The last jump to a session or sub-agent that waits, for the list and the bar. The next one goes on from there.
import { nextWaiting, waitingJump } from "../model/waiting.js";

/** @import { Row } from "../model/sidebar.js" */
/** @import { Jump } from "../model/waiting.js" */
/** @import { State } from "./sidebar.js" */

export class WaitingJump {
  /** @type {Jump} */
  last = null;

  /** The next row that waits, or null. @param {State} state */
  next(state) {
    const { row, jump } = nextWaiting(state, this.last);
    this.last = jump;
    return row;
  }

  /** The user goes to a row. @param {Row} row @param {Row} shown the one that shows until then */
  to(row, shown) {
    this.last = waitingJump(row, shown);
  }
}
