// What is above the list, and what the list says in place of its rows.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { machines, run } from "herdr";
import { searchField, searchStatus, sortButton } from "./search.js";
import { FILTERS, filterPicker, filterTabs, filterWords } from "./sessions.js";
import { findButton } from "./spaces.js";
import { nextButton, waitingLine } from "./waiting.js";
import { spacer } from "../../../../shared/ui/controls/button.js";
import { SIDE, orderButton } from "../../../../shared/sessions/live/session-row.js";
import { HIT_STATES, countWords } from "../../../../shared/status.js";
import { stateNote } from "../../../../shared/ui/layout/state.js";
import { noMatch } from "../../../../shared/words.js";

/** @import { Element } from "gpui-kit" */
/** @import { Shown } from "./frame.js" */
/** @import { List } from "./list.js" */
/** @import { Waiting } from "./waiting.js" */
/** @import { State } from "../../../../shared/ui/layout/state.js" */
/** @import { Theme } from "../../../../shared/ui/look.js" */

/** In px, the width of the sidebar from which the filter has room for its tabs. */
const TABS = 440;

/** The search, what waits and the filter. @param {List} view @param {Shown} shown @param {Waiting} waiting @param {number} width @param {Theme} t @returns {Element[]} */
export function listHead(view, { counts }, waiting, width, t) {
  if (!view.chosen.sessionsView) return [findButton(view, t), ...(waiting.length ? [waitingLine(view, waiting, t)] : [])];
  const { active } = view.search.results, tabs = width >= TABS;
  const buttons = [active ? sortButton(view, t) : orderButton(view.focus, t), ...(waiting.length ? [nextButton(view, waiting, t)] : [])];
  const filter = tabs ? [filterTabs(view, counts, t)] : [filterPicker(view, counts, t), spacer(), ...buttons];
  return [searchField(view, tabs ? buttons : [], t), h_flex().flex_none().px(8).pb(6).items_center().children(filter), ...(active ? searchStatus(view, t) : [])];
}

/** Why no row shows. @param {List} view @param {Shown} shown @returns {State} */
function nothing(view, { counts }) {
  const { sessionsView, filter } = view.chosen, { active, query } = view.search.results;
  if (sessionsView && active) return { title: noMatch(query), action: { id: "search-clear", text: "Clear search", press: (cx) => view.search.clear(cx) } };
  if (!sessionsView || !counts.all) return {
    title: sessionsView ? "No sessions" : "No spaces open", text: "Start a session in a repo or a folder.",
    action: { id: "first-session", text: "New session…", press: () => { run("workbench-spaces.new"); } },
  };
  return {
    title: filter === "blocked" ? "No sessions need you" : `No ${filterWords(filter).toLowerCase()} sessions`,
    text: FILTERS.filter((key) => key !== "all" && counts[key]).map((key) => `${counts[key]} ${countWords(HIT_STATES[key], counts[key])}`).join(" · "),
    action: { id: "show-all", text: "Show all sessions", press: (cx) => { view.filterFocus.focus(); view.chooseFilter("all", cx); } },
  };
}

/** What the list has in place of its rows. @param {List} view @param {Shown} shown @param {Theme} t @returns {Element[]} */
export function noRows(view, shown, t) {
  const { restoring, results } = view.search, finding = view.chosen.sessionsView && results.active;
  // Until this computer is known, nothing says that it has no session.
  if (!machines().some((m) => m.name == null && m.layout === "ready")) return [];
  if (finding && restoring) return [div().flex_none().h(restoring.y + restoring.height)];
  if (finding && (results.loading || results.refreshing || results.warnings.length)) return [];
  return [div().id("list-empty").flex_none().py(14).px(SIDE).child(stateNote(nothing(view, shown), t))];
}
