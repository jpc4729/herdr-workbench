// The list at the left of the history: its rows, its pages, and what it says while it has none.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { baseName } from "../../../../shared/paths.js";
import { stamp } from "../../../../shared/time.js";
import { toolName } from "../../../../shared/tools.js";
import { SMALL, TWO_LINES, faint } from "../../../../shared/ui/look.js";
import { tryAgain } from "../../../../shared/ui/layout/state.js";
import { noMatch, total } from "../../../../shared/words.js";
import { ALL, hostName } from "../../model.js";
import { PAGE_SIZE } from "../model/pages.js";

/** @import { Context } from "gpui-kit" */
/** @import { TextButton } from "../../../../shared/ui/controls/button.js" */
/** @import { State } from "../../../../shared/ui/layout/state.js" */
/** @import { UI } from "../../view/ui.js" */
/** @import { Row } from "../model/pages.js" */
/** @import { History } from "../state/history.js" */

const CHAR = 8; // px, about the width of one
/** The part of a prompt with the match. The row cuts the end at its real width. @param {Row} row @param {number} width */
function excerptOf(row, width) {
  const chars = [...row.excerpt], size = Math.max(10, Math.floor(width / CHAR));
  const start = chars.length > size ? Math.max(0, (row.excerptAt ?? 0) - 5) : 0;
  return (start ? "…" : "") + chars.slice(start).join("").replace(/\s+/gu, " ").trim();
}

/** A prompt or a session in two lines. The IDs are only in the tooltip. @param {UI} ui @param {History} history @param {Row} row @param {number} i @param {number} width */
function resultRow(ui, history, row, i, width) {
  const { pages } = history, { t } = ui;
  const selected = row.key === pages.selected?.key, prompt = pages.view === "prompts";
  const title = row.name || row.id, date = row.time ? stamp(row.time, Date.now()) : "No date", host = hostName(row.machine);
  const about = [baseName(row.cwd), ...(prompt ? [title] : [toolName(row.tool), total(row.prompts, "prompt")]), pages.hosts.size > 1 && host].filter(Boolean).join(" · ");
  const tip = [title, prompt && row.excerpt, [prompt && `Turn ${row.at + 1}`, toolName(row.tool), host, date].filter(Boolean).join(" · "), row.cwd, row.id].filter(Boolean).join("\n");
  return ui.bind(`row-${row.key}`, v_flex().h(TWO_LINES).flex_none().justify_center().gap(1).px(8).rounded(4).aria_selected(selected).when(selected, (el) => el.bg(t.selected))
    .child(div().min_w(0).truncate().child(prompt ? excerptOf(row, width - 16) : title))
    .child(h_flex().min_w(0).gap(8).text_size(SMALL).text_color(faint(selected, t))
      .child(div().flex_1().min_w(0).truncate().child(about)).child(div().flex_none().child(date))),
  (cx) => history.inspect(cx, row), { group: "results", role: "list_box_option", tooltip: tip, reveal: () => history.scroll.scroll_to_item(i) });
}

/** Why the list has no rows, and the one thing that can change it. @param {History} history @returns {Omit<State, "action"> & { action?: TextButton }} */
function nothing(history) {
  const { pages, filters, list } = history, { q, days, tool, machine } = pages.scope;
  /** @param {string} id @param {string} text @param {(cx: Context) => void} press @returns {TextButton} */
  const action = (id, text, press) => ({ id, text, press });
  if (filters.project && !filters.folders.length) return { title: `No ${list} to show`, text: `The folder of ${filters.project} is not known.`, action: action("all-projects", "All projects", (cx) => filters.setProject(cx, "")) };
  if (pages.loading || pages.refreshing) return { title: `Loading ${list}…`, kind: "loading" };
  if (!pages.known) return { title: "Cannot read the history", text: pages.warnings.join("\n"), kind: "failed", action: tryAgain("Read the history again", (cx) => pages.retry(cx), { id: "empty-retry" }) };
  if (q) return { title: noMatch(q.trim()), action: action("clear-search", "Clear search", (cx) => history.clearSearch(cx)) };
  if (tool || machine !== ALL) return { title: `No ${list} with these filters`, action: action("clear-filters", "Clear filters", (cx) => filters.clear(cx)) };
  if (days) return { title: `No ${list} in the last ${days} days`, action: action("all-dates", "All dates", (cx) => filters.set(cx, { days: 0 })) };
  return { title: `No ${list} yet` };
}

/** @param {UI} ui @param {History} history @param {number} width */
export function resultList(ui, history, width) {
  const { pages, list } = history, { t } = ui, size = pages.rows.length;
  if (!size) return v_flex().flex_1().min_h(0).py(10).child(ui.note(nothing(history)));
  const all = pages.counts[list], title = total(all, list.slice(0, -1)), first = pages.pageIndex * PAGE_SIZE + 1, range = `${first}–${first + size - 1} of ${all}`;
  return v_flex().flex_1().min_h(0)
    .child(h_flex().h(32).flex_none().items_center().child(div().min_w(0).truncate().font_semibold().child(title)))
    // The rows stand out by their padding, so that their text lines up with the title. A scroll area cuts a margin of its own off.
    .child(v_flex().flex_1().min_h(0).mx(-8).child(v_flex().id("results").role("list_box").accessibility_label(title).flex_1().min_h(0).overflow_y_scrollbar().track_scroll(history.scroll).gap(2).children(pages.rows.map((row, i) => resultRow(ui, history, row, i, width)))))
    .child(h_flex().h(44).flex_none().items_center().gap(8).border_t_1().border_color(t.border)
      .child(ui.button("prev-page", "Previous", (cx) => history.page(cx, -1), { disabled: !pages.pageIndex || pages.loading }))
      .child(div().flex_1().min_w(0).truncate().text_center().text_size(SMALL).text_color(t.muted).tooltip(range).child(range))
      .child(ui.button("next-page", "Next", (cx) => history.page(cx, 1), { disabled: !pages.more || pages.loading })));
}
