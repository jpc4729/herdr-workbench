// The list at the left of the history: its rows, its pages, and what it says while it has none.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { baseName } from "../../../../shared/window/files/open.js";
import { stamp } from "../../../../shared/time.js";
import { toolName } from "../../../../shared/tools.js";
import { SMALL, TWO_LINES, faint } from "../../../../shared/ui/look.js";
import { noMatch, tryAgain } from "../../../../shared/ui/layout/state.js";
import { PAGE_SIZE } from "../../data/metrics.js";
import { total } from "../../../../shared/words.js";
import { hostName } from "../filters.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { TextButton } from "../../../../shared/ui/controls/button.js" */
/** @import { State } from "../../../../shared/ui/layout/state.js" */
/** @import { Row } from "../../data/metrics.js" */
/** @import { History } from "../history.js" */

const CHAR = 8; // px, about the width of one
const NOTES = {
  patterns: "Exact repeats and short English instructions in at least 3 sessions on one machine.",
  recommendations: "English instructions from at least 3 independent sessions on one machine.",
};

/** The part of a prompt with the match. The row cuts the end at its real width. @param {Row} row @param {number} width */
function preview(row, width) {
  const chars = [...row.excerpt], size = Math.max(10, Math.floor(width / CHAR));
  const start = chars.length > size ? Math.max(0, (row.excerptAt ?? 0) - 5) : 0;
  return (start ? "…" : "") + chars.slice(start).join("").replace(/\s+/gu, " ").trim();
}

/** A prompt or a session in two lines. The IDs are only in the tooltip. @param {History} history @param {Row} row @param {number} i @param {number} width */
export function resultRow(history, row, i, width) {
  const { ui, model: m, patterns } = history, { t } = ui, inPattern = history.grouped;
  const selected = row.key === m.selected?.key, prompt = m.view === "prompts" || inPattern;
  const title = row.name || row.id, date = row.time ? stamp(row.time, Date.now()) : "No date", host = hostName(row.machine);
  const about = [baseName(row.cwd), ...(prompt ? [title] : [toolName(row.tool), total(row.prompts, "prompt")]), m.hosts.size > 1 && host].filter(Boolean).join(" · ");
  const tip = [title, prompt && row.excerpt, [prompt && `Turn ${row.at + 1}`, toolName(row.tool), host, date].filter(Boolean).join(" · "), row.cwd, row.id].filter(Boolean).join("\n");
  const scroll = inPattern ? patterns.scroll : history.scroll;
  return ui.bind(`row-${row.key}`, v_flex().h(TWO_LINES).flex_none().justify_center().gap(1).px(8).rounded(4).aria_selected(selected).when(selected, (el) => el.bg(t.selected))
    .child(div().min_w(0).truncate().child(prompt ? preview(row, width - 16) : title))
    .child(h_flex().min_w(0).gap(8).text_size(SMALL).text_color(faint(selected, t))
      .child(div().flex_1().min_w(0).truncate().child(about)).child(div().flex_none().child(date))),
  (cx) => history.inspect(cx, row), { group: inPattern ? "examples" : "results", role: "list_box_option", tooltip: tip, reveal: () => scroll.scroll_to_item(i) });
}

/** Why the list has no rows, and the one thing that can change it. @param {History} history @returns {Omit<State, "action"> & { action?: TextButton }} */
function nothing(history) {
  const { model: m, filters, list, query } = history, { q, days, tool, project, machine } = m.scope;
  /** @param {string} id @param {string} text @param {(cx: Context) => void} press @returns {TextButton} */
  const action = (id, text, press) => ({ id, text, press });
  if (filters.unknownFolder) return { title: `No ${list} to show`, text: `The folder of ${filters.project} is not known.`, action: action("all-projects", "All projects", (cx) => filters.setProject(cx, "")) };
  if (m.loading || m.refreshing) return { title: `Loading ${list}…`, kind: "loading" };
  if (!m.known) return { title: "Cannot read the history", text: m.warnings.join("\n"), kind: "failed", action: tryAgain("Read the history again", (cx) => m.retry(cx), { id: "empty-retry" }) };
  if (q) return { title: noMatch(query.value().trim() || q), action: action("clear-search", "Clear search", (cx) => history.clearSearch(cx)) };
  if (tool || project || machine !== "*") return { title: `No ${list} with these filters`, action: action("clear-filters", "Clear filters", (cx) => filters.clear(cx)) };
  if (days) return { title: `No ${list} in the last ${days} days`, action: action("all-dates", "All dates", (cx) => filters.set(cx, { days: 0 })) };
  return { title: `No ${list} yet` };
}

/** @param {History} history @param {number} width */
export function resultList(history, width) {
  const { ui, model: m, list, grouped } = history, { t } = ui, size = grouped ? m.patterns.length : m.rows.length;
  if (!size) return v_flex().flex_1().min_h(0).py(10).child(ui.note(nothing(history)));
  const all = grouped ? m.counts.patterns : list === "prompts" ? m.counts.prompts : m.counts.sessions;
  const title = total(all, list.slice(0, -1)), first = m.pageIndex * PAGE_SIZE + 1, range = `${first}–${first + size - 1} of ${all}`;
  /** @type {Element[]} */
  const rows = grouped ? m.patterns.map((pattern, i) => history.patterns.item(ui, pattern, m.pattern?.key === pattern.key,
    (cx) => history.openPattern(cx, pattern), () => history.scroll.scroll_to_item(i))) : m.rows.map((row, i) => resultRow(history, row, i, width));
  return v_flex().flex_1().min_h(0)
    .child(h_flex().h(32).flex_none().items_center().child(div().min_w(0).truncate().font_semibold().child(title)))
    .when(grouped, (el) => el.child(div().flex_none().pb(8).whitespace_normal().text_size(SMALL).text_color(t.muted).child(NOTES[/** @type {keyof typeof NOTES} */ (list)])))
    // The rows stand out by their padding, so that their text lines up with the title. A scroll area cuts a margin of its own off.
    .child(v_flex().flex_1().min_h(0).mx(-8).child(v_flex().id("results").role("list_box").accessibility_label(title).flex_1().min_h(0).overflow_y_scrollbar().track_scroll(history.scroll).gap(2).children(rows)))
    .child(h_flex().h(44).flex_none().items_center().gap(8).border_t_1().border_color(t.border)
      .child(ui.button("prev-page", "Previous", (cx) => history.page(cx, -1), { disabled: !m.pageIndex || m.loading }))
      .child(div().flex_1().min_w(0).truncate().text_center().text_size(SMALL).text_color(t.muted).tooltip(range).child(range))
      .child(ui.button("next-page", "Next", (cx) => history.page(cx, 1), { disabled: !m.more || m.loading })));
}
