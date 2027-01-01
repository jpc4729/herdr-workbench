// The rows of Spaces, Sessions or the search that show, and which row was active and which had the keyboard in the last draw:
// only a change scrolls the list.
import { RowViewport } from "../../../../shared/ui/lists/viewport.js";

export class ListViewport extends RowViewport {
  /** @type {string | null} */
  activeId = null;
  /** The active row that the list brought into view. @type {string | null} */
  revealed = null;
  /** The row that has the keyboard. @type {string | null} */
  focusedRow = null;
  /** The row that gets the keyboard back. @type {string | null} */
  lastFocus = null;

  /** Whether another row is active than in the last draw. `selected` is null if the list does not have it. @param {string | null} activeId @param {string | null} selected */
  activate(activeId, selected) {
    const other = selected !== this.revealed;
    // The active pane can enter or leave a filter without changing the keyboard row.
    if (activeId !== this.activeId) this.lastFocus = null;
    Object.assign(this, { activeId, revealed: selected });
    return other;
  }

  /** Whether the row just got the keyboard. `stop` is the row or its button, or "" if the list does not have the row. @param {string | null} id @param {string} stop */
  keyboardOn(id, stop) {
    const came = Boolean(stop) && id !== this.focusedRow;
    if (came) this.lastFocus = stop.startsWith("button-") ? id : stop; // a row's buttons go away with the keyboard
    this.focusedRow = id;
    return came;
  }

  /** The next draw brings the active row into view again. */
  revealAgain() {
    this.revealed = null;
  }

  /** The list does not have the row of the keyboard any more. */
  rowLeft() {
    this.lastFocus = null;
  }

  /** Other rows, also if there are as many. */
  restart() {
    this.lastFocus = this.revealed = null;
    this.count = -1;
  }
}
