// What is above the list, and what the list says in place of its rows.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { machines } from "herdr";
import { noHits, searchField, searchStatus, sortButton } from "./hits.js";
import { emptySessions, filterPicker, filterTabs } from "./results.js";
import { emptySpaces, findButton } from "./spaces.js";
import { nextButton, waitingLine } from "../sessions/waiting.js";
import { spacer } from "../../../../shared/ui/controls/button.js";
import { orderButton } from "../../../../shared/ui/lists/session-row.js";

/** @import { Element } from "gpui-kit" */
/** @import { Shown, State } from "./frame.js" */
/** @import { View } from "./rows.js" */
/** @import { Theme } from "../../../../shared/ui/look.js" */

/** In px, the width of the sidebar from which the filter has room for its tabs. */
const TABS = 440;

/** The search, what waits and the filter. @param {View} view @param {Shown} shown @param {State["waiting"]} waiting @param {number} width @param {Theme} t @returns {Element[]} */
export function listHead(view, { counts }, waiting, width, t) {
  if (!view.sessionsView) return [findButton(view, t), ...(waiting.length ? [waitingLine(view, waiting, t)] : [])];
  const { active } = view.search.results, tabs = width >= TABS;
  const buttons = [active ? sortButton(view, t) : orderButton(view.focus, t), ...(waiting.length ? [nextButton(view, waiting, t)] : [])];
  const filter = tabs ? [filterTabs(view, counts, t)] : [filterPicker(view, counts, t), spacer(), ...buttons];
  return [searchField(view, tabs ? buttons : [], t), h_flex().flex_none().px(8).pb(6).items_center().children(filter), ...(active ? searchStatus(view, t) : [])];
}

/** @param {View} view @param {Shown} shown @param {Theme} t @returns {Element[]} */
export function noRows(view, { counts }, t) {
  const { restoring, results } = view.search;
  // Until this computer is known, nothing says that it has no session.
  if (!machines().some((m) => m.name == null && m.layout === "ready")) return [];
  if (!view.sessionsView) return [emptySpaces(t)];
  if (!results.active) return [emptySessions(view, counts, t)];
  if (restoring) return [div().flex_none().h(restoring.y + restoring.height)];
  return results.loading || results.refreshing || results.warnings.length ? [] : [noHits(view, t)];
}
