// Draws the history: the rows of controls above it, then the list with what is open beside it, or one of them in a narrow tab.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { stamp } from "../../../../shared/time.js";
import { TOOLS } from "../../../../shared/tools.js";
import { ICON, chromeIcon } from "../../../../shared/ui/icon.js";
import { SMALL } from "../../../../shared/ui/look.js";
import { total } from "../../../../shared/words.js";
import { hostName } from "../../model.js";
import { LISTS } from "../state/history.js";
import { gapsPage } from "./gaps.js";
import { resultList } from "./list.js";
import { drawDetail } from "./detail.js";

/** @import { Element } from "gpui-kit" */
/** @import { UI } from "../../view/ui.js" */
/** @import { View } from "../model/pages.js" */
/** @import { History } from "../state/history.js" */
/** `edge` is the space at both sides. @typedef {{ width: number, narrow: boolean, edge: number }} Frame */
/** A row above the page, with its height in px. @typedef {{ height: number, row: Element }} Bar */

const LIST_WIDTH = 356;
const OUTSIDE = { undated: "No date, so it is outside the period", filters: "Outside the current filters" };

/** @param {UI} ui @param {History} history */
const backButton = (ui, history) => ui.iconButton("back", chromeIcon("chevron-left"), "Back (Esc)", (cx) => history.back(cx, ui.focused));

/** @param {UI} ui @param {History} history */
function search(ui, history) {
  const { query, list } = history;
  return div().flex_1().min_w(0).child(ui.input("query", query, `Search ${LISTS[list].toLowerCase()}`, { icon: ICON.search, clear: query.value() ? (cx) => history.clearSearch(cx) : undefined }));
}

/** @param {UI} ui @param {History} history */
const lists = (ui, history) => ui.tabs({ id: "views", label: "Lists", options: /** @type {[View, string][]} */ (Object.entries(LISTS)), current: history.list, choose: (list, cx) => history.show(cx, list) });

/** The lists, Back and the search. @param {UI} ui @param {History} history @param {Frame} frame @returns {Bar[]} */
function controls(ui, history, { narrow, edge }) {
  const { pages, inside } = history;
  /** @param {number} height */
  const row = (height) => h_flex().h(height).flex_none().items_center().gap(8).px(edge);
  if (!history.canBrowse) return [{ height: 44, row: row(44).child(backButton(ui, history)) }];
  if (history.gaps) return [{ height: 44, row: row(44).child(backButton(ui, history)).child(div().min_w(0).truncate().text_size(15).font_semibold().child("What is missing")) }];
  // Back follows the lists, so that they stay in place when a row opens.
  if (!narrow) return [{ height: 52, row: row(52).child(lists(ui, history)).when(inside, (el) => el.child(backButton(ui, history))).child(search(ui, history)) }];
  const tabs = { height: 44, row: row(44).when(inside, (el) => el.child(backButton(ui, history))).child(div().id("views-scroll").flex_1().min_w(0).overflow_x_scroll().child(h_flex().child(lists(ui, history)))) };
  return pages.selected ? [tabs] : [tabs, { height: 40, row: row(40).child(search(ui, history)) }];
}

/** Only what the user can act on. The rest is in the foot. @param {UI} ui @param {History} history @param {Frame} frame @returns {Bar[]} */
function problems(ui, history, { edge }) {
  const { pages } = history, text = pages.warnings.join(" · ");
  // A list that could not be read says the same itself.
  if (!text || !history.canBrowse || history.gaps || !pages.known && !pages.selected) return [];
  return [{ height: 36, row: h_flex().flex_none().h(36).px(edge).gap(8).items_center()
    .child(div().id("problems").role("status").min_w(0).flex_1().truncate().text_size(SMALL).text_color(ui.t.blocked).tooltip(pages.warnings.join("\n")).child(text))
    .child(ui.button("missing", "What is missing", () => history.showGaps("missing")))
    .child(ui.button("retry", "Try again", (cx) => pages.retry(cx), { disabled: pages.loading, tooltip: "Read the history again" })) }];
}

/** @param {UI} ui @param {History} history @param {Frame} frame */
export const historyBars = (ui, history, frame) => [...controls(ui, history, frame), ...problems(ui, history, frame)];

/** Why the result that a search opened is not in the list, or "". @param {History} history */
function outside({ pages, entry }) {
  const row = pages.selected, reason = row && row === entry?.target && pages.outsideScope(row);
  if (reason === "dates") return `Outside the last ${pages.scope.days} days: ${stamp(row.time, Date.now())}`;
  return reason ? OUTSIDE[/** @type {keyof typeof OUTSIDE} */ (reason)] : "";
}

/** How many prompts each tool has. @param {UI} ui @param {History} history */
function chart(ui, { pages }) {
  const { t } = ui, shown = TOOLS.filter(({ tool }) => !pages.scope.tool || tool === pages.scope.tool), count = (/** @type {string} */ tool) => pages.tools[tool]?.prompts ?? 0;
  const most = Math.max(1, ...shown.map(({ tool }) => count(tool)));
  return v_flex().min_w(0).gap(12).flex_none().border_t_1().border_color(t.border).py(16).child(div().font_semibold().child("Prompts by tool"))
    .children(shown.map(({ tool, name }) => h_flex().items_center().gap(12).role("label").accessibility_label(`${name}, ${total(count(tool), "prompt")}`)
      .child(div().w(110).truncate().child(name))
      .child(div().flex_1().min_w(0).rounded(4).bg(t.selected).h(8).child(div().bg(t.accent).h_full().rounded(4).w(`${count(tool) * 100 / most}%`)))
      .child(div().w(64).text_right().child(String(count(tool))))));
}

/** What the wide tab shows while nothing is open. @param {UI} ui @param {History} history */
function hint(ui, history) {
  const { pages } = history;
  // The list says that it loads or is empty.
  if (!pages.rows.length) return v_flex();
  return v_flex().gap(12)
    .child(div().font_semibold().child(pages.view === "prompts" ? "Select a prompt to read it in context" : "Select a session to read the conversation"))
    .child(div().text_color(ui.t.muted).child("Use ↑ and ↓ in the list, then press Enter.")).child(chart(ui, history));
}

/** @param {UI} ui @param {History} history @param {number} width */
function open(ui, history, width) {
  return history.pages.selected ? drawDetail(history.detail, ui, width, outside(history)) : hint(ui, history);
}

/** Why what was open cannot show. @param {UI} ui @param {History} history */
function gone(ui, history) {
  const { pages, detail } = history;
  if (history.failedHit) return ui.note({ title: "Cannot open this result", text: detail.copyStatus || "It changed, or it could not be checked.", kind: "failed",
    action: { id: "search-again", text: "Back to the search", kind: "primary", press: (cx) => history.back(cx, ui.focused) } });
  return ui.note({ title: "Cannot show this session", text: `${hostName(pages.selected.machine)} is offline. Go back and open the session again.`, kind: "failed" });
}

/** @param {UI} ui @param {History} history @param {Frame} frame */
export function historyBody(ui, history, { width, narrow, edge }) {
  const { pages } = history, page = h_flex().items_stretch().flex_1().min_h(0).min_w(0).overflow_hidden();
  /** @param {Element} child */
  const whole = (child) => page.child(v_flex().flex_1().min_w(0).min_h(0).px(edge).py(12).child(child));
  if (history.gaps) return whole(gapsPage(ui, pages));
  if (!history.canBrowse) return whole(gone(ui, history));
  const inside = pages.selected;
  if (narrow) return inside ? whole(open(ui, history, width - 2 * edge)) : page.child(v_flex().flex_1().min_w(0).min_h(0).px(edge).child(resultList(ui, history, width - 2 * edge)));
  return page.child(v_flex().flex_none().w(LIST_WIDTH).min_h(0).px(edge).border_r_1().border_color(ui.t.border).child(resultList(ui, history, LIST_WIDTH - 2 * edge)))
    .child(v_flex().flex_1().min_w(0).min_h(0).px(edge).py(inside ? 12 : edge).child(open(ui, history, width - LIST_WIDTH - 2 * edge)));
}
