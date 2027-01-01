// The scroll area of the list: which lines it has, which one it brings into view, and its rows. Only the rows near the
// screen are drawn in full, see RowViewport.
import { div } from "gpui-kit";
import { setAgentOrder } from "herdr";
import { hitHeight, searchResult } from "./search.js";
import { pickable } from "../../model/places.js";
import { sessionCounts, sessionsIn } from "../../model/waiting.js";
import { agentOrder, groupsOf, orderedRows, searchRows, sessionRows } from "../state/rows.js";
import { groupHeading, lineHeight, sessionResult } from "./sessions.js";
import { kidRow, machineRow, placeRow, repoRow, sessionRow } from "./spaces.js";
import { byCheckout } from "../../../../shared/sessions/live/groups.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { SessionCounts, SessionItem } from "../../model/waiting.js" */
/** @import { Line, Offline, Result } from "../state/rows.js" */
/** @import { List } from "./list.js" */
/** @import { State } from "../../state/sidebar.js" */
/** @import { Theme } from "../../../../shared/ui/look.js" */
/** @import { ListViewport } from "../state/viewport.js" */
/** `counts` are those of the filter, and `choices` all rows of Sessions. @typedef {{ lines: (Line | Offline | Result)[], activeAt: number, counts: SessionCounts | null, choices: SessionItem[] }} Shown */

/** What comes before the ID of the row in the ID of a tab stop inside it. */
const ROW_PART = /^(summary|button-[a-z]+)-/;

/** The groups of Sessions. @param {State} state */
export const groupsIn = ({ items, reports }) => groupsOf(sessionsIn(items), new Set(reports.filter((a) => a.pinned).map((a) => a.address)));

/** What the list has now. Agents is hidden while Sessions shows, so this sets the order of agent.next and agent.prev as it does. @param {List} view @param {State} state @param {string | null} target @param {Context} cx @returns {Shown} */
export function shownLines(view, state, target, cx) {
  if (!view.chosen.sessionsView) {
    const { out: lines, activeAt } = orderedRows(state.items, view.folds, target, state.offline);
    return { lines, activeAt, counts: null, choices: [] };
  }
  const groups = groupsIn(state), choices = groups.flatMap(({ members }) => members), { results, viewport } = view.search;
  setAgentOrder(agentOrder(groups));
  if (results.active) {
    results.sync(cx);
    viewport.setHeights(results.rows.map(hitHeight));
    const { out: lines, activeAt } = searchRows(results);
    return { lines, activeAt, counts: results.counts, choices };
  }
  const headings = view.chosen.filter === "all" || byCheckout();
  const { out: lines, activeAt } = sessionRows(groups, { folded: view.folds.groups, target, matches: view.chosen.matches, headings });
  view.sessionViewport.setHeights(lines.map(lineHeight));
  return { lines, activeAt, counts: sessionCounts(choices), choices };
}

/** The sessions that a range of checkboxes goes over. @param {Shown["lines"]} lines */
export const pickableLines = (lines) => lines.flatMap((line) => {
  const [row, place] = line.kind === "session" ? [line.entry, line.place] : line.kind === "result" ? [line.item.row, line.item.place] : [];
  return row && pickable(row, place) ? [row.terminal] : [];
});

/** GPUI drops the keyboard when its row leaves the list. The filter gets it, unless the user moved to another view or control in the meantime. @param {List} view @param {string} id @param {Context} cx */
function rowLeft(view, id, cx) {
  view.sessionViewport.rowLeft();
  view.chosen.left(id);
  cx.timer.after(0, () => {
    if (!view.chosen.sessionsView || view.search.results.active || !view.focus.keyboard || view.focus.listed.some((key) => view.isFocused(key))) return;
    view.filterFocus.focus();
  });
}

/** The line to bring into view, or -1: the active one if it changed, the row that has the keyboard since now, or the first one that is checked. @param {List} view @param {Shown} shown @param {string | null} activeId @param {ListViewport} viewport @param {Context} cx */
export function lineToReveal(view, { lines, activeAt }, activeId, viewport, cx) {
  const { search, chosen: { sessionsView } } = view, finding = sessionsView && search.results.active, selected = activeAt < 0 ? null : activeId;
  // Loading saved rows above the active pane must not steal the user's scroll.
  let reveal = viewport.activate(activeId, selected) ? activeAt : -1;
  search.checkRestore();
  if (finding && search.restoring && !search.results.loading) reveal = search.restoreRow(activeAt);
  const focused = view.focus.keyboard && view.focus.listed.find((id) => view.isFocused(id));
  const id = focused ? focused.replace(ROW_PART, "") : null, at = id ? lines.findIndex((line) => line.id === id) : -1;
  if (sessionsView && !finding && at < 0 && id?.startsWith("result-")) rowLeft(view, id, cx);
  if (viewport.keyboardOn(id, at < 0 ? "" : focused)) reveal = at;
  const cover = view.chosen.uncover(), covered = cover ? lines.findIndex((line) => line.id === cover) : -1;
  return covered < 0 ? reveal : covered;
}

/** @param {List} view @param {Shown["lines"][number]} line @param {string | null} target @param {Theme} t @param {boolean} visible */
function drawLine(view, line, target, t, visible) {
  switch (line.kind) {
    case "group": return groupHeading(view, line, t, visible);
    case "result": return sessionResult(view, line, line.item.row.terminal === target, t, visible);
    case "hit": return searchResult(view, line, t, visible);
    case "repo": return repoRow(view, line.group, t, visible);
    case "place": return placeRow(view, line.place, line.depth, line.repo, t, visible);
    case "session": return sessionRow(view, line.entry, line.place, line.depth, line.open, target, t, visible);
    case "kid": return kidRow(view, line.kid, line.depth, line.kid.terminal === target, t, visible);
    case "machine": return machineRow(view, line.id, line.machine, t, visible);
  }
}

// The count has its own Tab stop but scrolls with its parent. Keep menu
// anchors and a drag's endpoints mounted until the interaction finishes.
/** @param {List} view @param {Shown["lines"]} lines @param {Map<string, string[]>} siblings @param {string | null} target @param {ListViewport} viewport @param {number} reveal @param {Theme} t @returns {Element[]} */
export function drawLines(view, lines, siblings, target, viewport, reveal, t) {
  const { drag, menu } = view;
  const out = lines.map((line, index) => {
    const { id } = line, visible = viewport.includes(index) || index === reveal || id === viewport.focusedRow || id === menu?.id || menu?.id === `summary-${id}` || drag.has(id);
    const row = drawLine(view, line, target, t, visible);
    return visible && siblings.has(id) ? drag.draggable(row, id, siblings.get(id)) : row;
  });
  // A downward drop lands below the whole subtree, even if it ends offscreen.
  const peers = siblings.get(drag.over);
  if (peers?.includes(drag.pressed)) {
    const start = lines.findIndex((line) => line.id === drag.over), line = lines[start];
    if (line) {
      const after = peers.indexOf(drag.pressed) < peers.indexOf(drag.over), at = after && "last" in line ? line.last ?? start : start;
      const mark = div().absolute().left(0).right(0).h(2).bg(t.accent);
      out[at] = out[at].relative().child(after ? mark.bottom(0) : mark.top(0));
    }
  }
  return out;
}
