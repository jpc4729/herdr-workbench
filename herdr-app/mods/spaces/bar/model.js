// Which sessions the bar marks while the sidebar is closed.
import { placesOf } from "../model/places.js";
import { liveKids, topStatus, urgency } from "../../../shared/sessions/live/agents.js";

/** @import { Status } from "herdr" */
/** @import { Entry, Item, Place, Row } from "../model/sidebar.js" */
/** `row`: the session or sub-agent with `status`. @typedef {{ entry: Entry, place: Place, row: Row, status: Status }} Mark */

/** The marks, the most urgent first, and how many other sessions have an agent. @param {Item[]} items */
export function marksOf(items) {
  /** @type {Mark[]} */
  const marks = [];
  let idle = 0;
  for (const x of placesOf(items)) for (const entry of x.entries) {
    const kids = liveKids(entry.kids), rows = [entry, ...kids], status = topStatus(kids, entry.status);
    if (status && status !== "idle") marks.push({ entry, place: x, status, row: rows.find((row) => row.status === status) });
    else if (rows.some((row) => row.session)) idle++;
  }
  marks.sort((a, b) => urgency(b.status) - urgency(a.status));
  return { marks, idle };
}
