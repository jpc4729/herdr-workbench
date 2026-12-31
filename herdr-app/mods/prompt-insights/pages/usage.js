// Usage: the tokens by project, model, tool or day, and their shares by role and effort.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { SMALL } from "../../../shared/ui/look.js";
import { effortName, toolName } from "../../../shared/tools.js";
import { SAVED_TOOLS, change, compact, dayLabel, input, percent, tokens } from "../data/usage.js";
import { WEAK, chart } from "./view/chart.js";
import { compared, difference } from "./compare.js";
import { numbers } from "./numbers.js";
import { longList, note, ruled, title } from "./view/parts.js";

/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Numbers, Report, Row } from "../data/usage.js" */
/** @import { Page } from "./view/parts.js" */
/** @typedef {"project" | "model" | "tool" | "day"} Breakdown */

const CHART_HEIGHT = 80;
const FIRST_ROWS = 8;
/** The parts of a bar with their own color. */
const PARTS = 3;
/** @type {[Breakdown, string][]} */
const BREAKDOWNS = [["project", "Project"], ["model", "Model"], ["tool", "Tool"], ["day", "Day"]];
/** @type {Record<string, string>} */
const ROLES = { subagent: "Subagents", you: "You" };

/** @param {Page} page */
export function usage(page) {
  const report = numbers(page);
  if (!report) return;
  const { ui: { t }, main, aside, width, below } = page, { name, filter: { days } } = page.source.usage;
  main.add(h_flex().items_center().flex_wrap().gap(12).pb(6)
    .child(div().text_size(24).font_semibold().child(compact(tokens(report.total)) + " tokens"))
    .child(div().text_color(t.muted).whitespace_normal().child(difference(report, days))));
  main.add(note(SAVED_TOOLS + " on this Mac" + (name ? ", all folders of " + name : ""), t).pb(24));
  main.add(chart(report, width, CHART_HEIGHT, t).pb(28));
  table(page, report);
  const shares = [bar("You and subagents", report.by.role, (role) => ROLES[role] ?? role, t), bar("Effort", report.by.effort, effortName, t),
    v_flex().gap(6).child(title("Cache")).child(div().whitespace_normal().child(percent(report.total.cache_read, input(report.total)) + " of all input came from the cache"))];
  shares.filter(Boolean).forEach((part, i) => aside.add(part.pt(i || below ? 28 : 0)));
}

/** @param {Page} page @param {Report} report */
function table(page, report) {
  const { ui, main, width, view } = page, { t } = ui, field = view.breakdown, all = tokens(report.total), before = compared(report, page.source.usage.filter.days);
  const share = width >= 460, line = width >= 620, narrow = width < 340;
  /** @param {string} value @param {number} w */
  const cell = (value, w) => div().w(w).flex_none().text_right().child(value);
  const { reveal } = main;
  main.add(h_flex().flex_wrap().items_center().justify_between().gap(8).pb(10)
    .child(ui.tabs({ id: "by", label: "Group by", options: BREAKDOWNS, current: field, choose: (value) => { view.breakdown = value; }, reveal }))
    .when(!narrow, (el) => el.child(h_flex().gap(12).text_size(SMALL).text_color(t.muted).child(cell("Tokens", 56))
      .when(share, (part) => part.child(cell("Share", 44)))
      .when(field !== "day" && before, (part) => part.child(cell("Change", 52))))));
  const rows = field === "day" ? report.days.map((day) => ({ ...day, name: dayLabel(day.day), previous: /** @type {Numbers} */ (null) })).reverse()
    : report.by[field].filter((row) => tokens(row) || before && tokens(row.previous));
  const max = Math.max(1, ...rows.map(tokens));
  longList(page, main, "by-" + field, rows, FIRST_ROWS, (row) => {
    const n = tokens(row), name = field === "tool" ? toolName(row.name) : row.name;
    const diff = row.previous && before ? change(n, tokens(row.previous)) : "";
    const label = [name, compact(n) + " tokens", percent(n, all), diff && "change " + diff].filter(Boolean).join(", ");
    main.add(ruled(h_flex().id("use-" + row.name).items_center().gap(12).py(9), t).role("label").accessibility_label(label).tooltip(label)
      .child(div().min_w(0).truncate().when(line, (el) => el.w(200).flex_none()).when(!line, (el) => el.flex_1()).child(name))
      .when(line, (el) => el.child(div().flex_1().min_w(0).h(6).rounded(3).bg(t.selected)
        .child(div().h(6).rounded(3).bg(t.accent).w(`${n * 100 / max}%`))))
      .child(cell(compact(n), 56))
      .when(share, (el) => el.child(cell(percent(n, all), 44).text_color(t.muted)))
      .when(!!diff && !narrow, (el) => el.child(cell(diff, 52).text_color(t.muted))));
  });
}

/** The parts of all tokens. The first has the accent, the last is gray, and the smallest are one part, so that each can be told from the next.
 * @param {string} name @param {Row[]} rows the largest first @param {(name: string) => string} say @param {Theme} t */
function bar(name, rows, say, t) {
  const used = rows.filter(tokens).map((row) => ({ words: say(row.name), size: tokens(row) })), all = used.reduce((sum, { size }) => sum + size, 0);
  if (!all) return null;
  const words = used.map(({ words, size }) => words + " " + percent(size, all)), rest = used.slice(PARTS - 1);
  const parts = used.length <= PARTS ? used : [...used.slice(0, PARTS - 1), { words: "Other", size: rest.reduce((sum, { size }) => sum + size, 0) }];
  /** @param {number} i */
  const swatch = (i) => div().flex_none().bg(i && i === parts.length - 1 ? t.muted : t.accent).when(i > 0 && i < parts.length - 1, (el) => el.opacity(WEAK));
  return v_flex().gap(10).child(title(name))
    .child(h_flex().h(10).gap(1).role("image").accessibility_label(name + ". " + words.join(", "))
      .children(parts.map(({ size }, i) => swatch(i).h(10).min_w(2).rounded(1).flex_basis(0).flex_grow(size / all))))
    .child(h_flex().flex_wrap().gap(12).children(parts.map((part, i) => h_flex().id(`part-${name}-${i}`).items_center().gap(6).text_size(SMALL)
      .when(part.words === "Other", (el) => el.tooltip(words.slice(PARTS - 1).join("\n")))
      .child(swatch(i).size(8).rounded(2)).child(part.words + " " + percent(part.size, all)))));
}
