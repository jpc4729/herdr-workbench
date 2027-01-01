// The sessions and sub-agents of the list one by one: which wait for the user, which one is next, and which row a jump shows.
import { urgency } from "../../../shared/sessions/live/agents.js";
import { placeName } from "./places.js";

/** @import { Group, Item, Place, Row, SessionReport } from "./sidebar.js" */
/** @typedef {{shown: string, row: string}} Jump */
/** @typedef {{key: string, row: Row, place: Place, path: string}} WaitingItem */
/** @typedef {WaitingItem & SessionReport} SessionItem */
/** @typedef {ReturnType<typeof sessionCounts>} SessionCounts */
/** @typedef {keyof SessionCounts} SessionFilter */

// A session or sub-agent row's id: its terminal, else its key (a space with no terminal).
/** @param {Row} x */
const idOf = (x) => x.terminal ?? x.key;
// Whether the shown row is still the one it was when the waiting `jump` happened.
/** @param {Jump} jump @param {Row} shown */
const stillShown = (jump, shown) => Boolean(jump) && jump.shown === (shown && idOf(shown));

// The live tree already gives depth-first display order, including kept
// children. A move or a replacement in the same pane invalidates the key.
/** @param {Group | Place} scope @param {(row: Row) => boolean} include */
function choicesIn(scope, include) {
  /** @type {WaitingItem[]} */
  const items = [];
  for (const place of "places" in scope ? scope.places : [scope]) {
    /** @type {Row[]} */
    const parents = [];
    for (const entry of place.entries) {
      for (const row of [entry, ...entry.kids]) {
        parents.length = "depth" in row ? row.depth + 1 : 0;
        if (include(row)) {
          const route = [...parents, row].flatMap((x) => [x.terminal, x.pane, x.tab, x.space, x.cwd, x.place?.machine ?? ("machine" in x && x.machine)]);
          const key = [place.key, place.machine, entry.branch, ...route].join("\n");
          const location = row.place && row.place.path !== place.path ? row.place.path : placeName(place);
          const path = [location, ...parents.map((x) => x.title)].filter(Boolean).join(" / ");
          items.push({ key, row, place, path });
        }
        parents.push(row);
      }
    }
  }
  return items;
}

/** @param {Group | Place} scope */
export function waitingIn(scope) {
  return choicesIn(scope, (row) => row.status === "blocked" || row.status === "done")
    .sort((a, b) => urgency(b.row.status) - urgency(a.row.status));
}

/** @param {Item[]} items @returns {SessionItem[]} */
export function sessionsIn(items) {
  return items.flatMap(({ group, place }) => choicesIn(group ?? place, (row) => Boolean(row.session)))
    .map((item) => ({ ...item, ...item.row.session }));
}

/** How many sessions each filter shows. An agent that reports no state is with the idle ones. @param {SessionItem[]} choices */
export function sessionCounts(choices) {
  const totals = { all: choices.length, blocked: 0, running: 0, completed: 0, idle: 0 };
  for (const { state } of choices) totals[state]++;
  return totals;
}

// Focusing a pane changes the shown row. A preview leaves it where it was.
/** @param {Row} row @param {Row} shown @returns {Jump} */
export const waitingJump = (row, shown) => ({ shown: row.pane ? idOf(row) : shown && idOf(shown), row: idOf(row) });

// The session or sub-agent `row` to show next: the first blocked one after the
// shown one in list order, wrapping, else the first done one. Never the shown
// one itself; null when no other row waits. Pass the returned `jump` to the
// next call: terminal.peek shows a sub-agent with no pane but leaves the shown
// session as it was, so while that session is still the shown one, the next
// call starts after the row that the jump went to.
/** @param {{rows: Row[], shown: Row}} view @param {Jump} [jump] */
export function nextWaiting({ rows, shown }, jump = null) {
  const last = stillShown(jump, shown) ? rows.findIndex((x) => idOf(x) === jump.row) : -1;
  const at = last >= 0 ? last : rows.indexOf(shown);
  const count = at < 0 ? rows.length : rows.length - 1;
  let row = null;
  for (let offset = 1; offset <= count; offset++) {
    const x = rows[(at + offset) % rows.length];
    if (x === shown) continue;
    if (x.status === "blocked") { row = x; break; }
    if (x.status === "done") row ??= x;
  }
  return { row, jump: row && waitingJump(row, shown) };
}

// A waiting jump can peek at a second child even while a kept child stays shown.
/** @param {Row} shown @param {Jump} jump @param {Row[]} rows */
export function revealTarget(shown, jump, rows) {
  if (stillShown(jump, shown) && rows.some((row) => idOf(row) === jump.row)) return jump.row;
  return shown && !shown.kids ? shown.terminal : null;
}
