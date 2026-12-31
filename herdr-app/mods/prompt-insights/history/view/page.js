// Draws the history: the rows of controls above it, then the list with what is open beside it, or one of them in a narrow tab.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { stamp } from "../../../../shared/time.js";
import { TOOLS } from "../../../../shared/tools.js";
import { chromeIcon } from "../../../../shared/ui/icon.js";
import { SMALL } from "../../../../shared/ui/look.js";
import { total } from "../../../../shared/words.js";
import { hostName } from "../filters.js";
import { gapsPage } from "../gaps.js";
import { LISTS } from "../history.js";
import { resultList, resultRow } from "./list.js";
import { drawDetail } from "./reader.js";

/** @import { Element } from "gpui-kit" */
/** @import { History, List } from "../history.js" */
/** `edge` is the space at both sides. @typedef {{ width: number, narrow: boolean, edge: number }} Frame */
/** A row above the page, with its height in px. @typedef {{ height: number, row: Element }} Bar */

const LIST_WIDTH = 356;
const OUTSIDE = { undated: "No date, so it is outside the period", filters: "Outside the current filters" };

/** @param {History} history */
const backButton = (history) => history.ui.iconButton("back", chromeIcon("chevron-left"), "Back (Esc)", (cx) => history.back(cx));

/** @param {History} history */
function search(history) {
  const { ui, query, list } = history;
  return div().flex_1().min_w(0).child(ui.search("query", query, `Search ${LISTS[list].toLowerCase()}`, (cx) => history.search(cx), (cx) => history.clearSearch(cx)));
}

/** @param {History} history */
const lists = (history) => history.ui.tabs({ id: "views", label: "Lists", options: /** @type {[List, string][]} */ (Object.entries(LISTS)), current: history.list, choose: (list, cx) => history.show(cx, list) });

/** The lists, Back and the search. @param {History} history @param {Frame} frame @returns {Bar[]} */
function controls(history, { narrow, edge }) {
  const { model: m, inside } = history;
  /** @param {number} height */
  const row = (height) => h_flex().h(height).flex_none().items_center().gap(8).px(edge);
  if (!history.canBrowse) return [{ height: 44, row: row(44).child(backButton(history)) }];
  if (history.gaps) return [{ height: 44, row: row(44).child(backButton(history)).child(div().min_w(0).truncate().text_size(15).font_semibold().child("What is missing")) }];
  // Back follows the lists, so that they stay in place when a row opens.
  if (!narrow) return [{ height: 52, row: row(52).child(lists(history)).when(inside, (el) => el.child(backButton(history))).child(search(history)) }];
  const tabs = { height: 44, row: row(44).when(inside, (el) => el.child(backButton(history))).child(div().id("views-scroll").flex_1().min_w(0).overflow_x_scroll().child(h_flex().child(lists(history)))) };
  return m.selected || m.pattern ? [tabs] : [tabs, { height: 40, row: row(40).child(search(history)) }];
}

/** Only what the user can act on. The rest is in the foot. @param {History} history @param {Frame} frame @returns {Bar[]} */
function problems(history, { edge }) {
  const { ui, model: m } = history, text = m.warnings.join(" · ");
  // A list that could not be read says the same itself.
  if (!text || !history.canBrowse || history.gaps || !m.known && !m.selected) return [];
  return [{ height: 36, row: h_flex().flex_none().h(36).px(edge).gap(8).items_center()
    .child(div().id("problems").role("status").min_w(0).flex_1().truncate().text_size(SMALL).text_color(ui.t.blocked).tooltip(m.warnings.join("\n")).child(text))
    .child(ui.button("missing", "What is missing", () => history.showGaps("missing")))
    .child(ui.button("retry", "Try again", (cx) => m.retry(cx), { disabled: m.loading, tooltip: "Read the history again" })) }];
}

/** @param {History} history @param {Frame} frame */
export const historyBars = (history, frame) => [...controls(history, frame), ...problems(history, frame)];

/** Why the result that a search opened is not in the list, or "". @param {History} history */
function outside({ model: m, entry }) {
  const row = m.selected, reason = row && row === entry?.target && m.outsideScope(row);
  if (reason === "dates") return `Outside the last ${m.scope.days} days: ${stamp(row.time, Date.now())}`;
  return reason ? OUTSIDE[/** @type {keyof typeof OUTSIDE} */ (reason)] : "";
}

/** How many prompts each tool has. @param {History} history */
function chart({ ui, model: m }) {
  const { t } = ui, shown = TOOLS.filter(({ tool }) => !m.scope.tool || tool === m.scope.tool), count = (/** @type {string} */ tool) => m.tools[tool]?.prompts ?? 0;
  const most = Math.max(1, ...shown.map(({ tool }) => count(tool)));
  return v_flex().min_w(0).gap(12).flex_none().border_t_1().border_color(t.border).py(16).child(div().font_semibold().child("Prompts by tool"))
    .children(shown.map(({ tool, name }) => h_flex().items_center().gap(12).role("label").accessibility_label(`${name}, ${total(count(tool), "prompt")}`)
      .child(div().w(110).truncate().child(name))
      .child(div().flex_1().min_w(0).rounded(4).bg(t.selected).h(8).child(div().bg(t.accent).h_full().rounded(4).w(`${count(tool) * 100 / most}%`)))
      .child(div().w(64).text_right().child(String(count(tool))))));
}

/** What the wide tab shows while nothing is open. @param {History} history */
function hint(history) {
  const { ui, model: m } = history;
  // The list says that it loads or is empty.
  if (!m.rows.length) return v_flex();
  return v_flex().gap(12)
    .child(div().font_semibold().child(m.view === "prompts" ? "Select a prompt to read it in context" : "Select a session to read the conversation"))
    .child(div().text_color(ui.t.muted).child("Use ↑ and ↓ in the list, then press Enter.")).child(chart(history));
}

/** @param {History} history @param {number} width */
function open(history, width) {
  const { ui, model: m, patterns } = history;
  if (m.selected) return drawDetail(history.detail, ui, width, outside(history));
  if (!history.grouped) return hint(history);
  return m.pattern || m.patterns.length ? patterns.render(ui, m, (row, i) => resultRow(history, row, i, width)) : v_flex();
}

/** Why what was open cannot show. @param {History} history */
function gone(history) {
  const { ui, model: m, detail } = history;
  if (history.failedHit) return ui.note({ title: "Cannot open this result", text: detail.copyStatus || "It changed, or it could not be checked.", kind: "failed",
    action: { id: "search-again", text: "Back to the search", kind: "primary", press: (cx) => history.back(cx) } });
  const what = m.pattern ? "pattern" : "session", { machine } = m.pattern ?? m.selected;
  return ui.note({ title: `Cannot show this ${what}`, text: `${hostName(machine)} is offline. Go back and open the ${what} again.`, kind: "failed" });
}

/** @param {History} history @param {Frame} frame */
export function historyBody(history, { width, narrow, edge }) {
  const { ui, model: m } = history, page = h_flex().items_stretch().flex_1().min_h(0).min_w(0).overflow_hidden();
  /** @param {Element} child */
  const whole = (child) => page.child(v_flex().flex_1().min_w(0).min_h(0).px(edge).py(12).child(child));
  if (history.gaps) return whole(gapsPage(history));
  if (!history.canBrowse) return whole(gone(history));
  const inside = m.selected || m.pattern;
  if (narrow) return inside ? whole(open(history, width - 2 * edge)) : page.child(v_flex().flex_1().min_w(0).min_h(0).px(edge).child(resultList(history, width - 2 * edge)));
  return page.child(v_flex().flex_none().w(LIST_WIDTH).min_h(0).px(edge).border_r_1().border_color(ui.t.border).child(resultList(history, LIST_WIDTH - 2 * edge)))
    .child(v_flex().flex_1().min_w(0).min_h(0).px(edge).py(inside ? 12 : edge).child(open(history, width - LIST_WIDTH - 2 * edge)));
}
