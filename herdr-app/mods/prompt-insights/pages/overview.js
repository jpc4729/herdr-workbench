// The Overview: the total and its change, the tokens of each day, what stands out, and the limits.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { change, compact, dayLabel, percent, tokens } from "../data/usage.js";
import { chart } from "./view/chart.js";
import { compared, difference, rates, share } from "./compare.js";
import { limits } from "./view/limits.js";
import { numbers } from "./numbers.js";
import { ruled, title } from "./view/parts.js";

/** @import { Place } from "../view/reports.js" */
/** @import { Report, Row } from "../data/usage.js" */
/** @import { Page } from "./view/parts.js" */
/** `place` has the numbers behind it. @typedef {{value: string, text: string, place: Place}} Finding */

const CHART_HEIGHT = 160;
const LINKS = { overview: "Overview", usage: "Usage", work: "Work" };

/** The largest changes from the period before, and what stands out in this one. @param {Report} report @param {boolean} compared @returns {Finding[]} */
function findings(report, compared) {
  const { by, total, filter } = /** @type {Report & {filter: {project: string | null}}} */ (report);
  /** @type {Finding[]} */
  const list = [];
  /** @param {Row} row */
  const moved = (row) => Math.abs(tokens(row) - tokens(row.previous));
  /** @param {Row[]} rows @param {number} n */
  const largest = (rows, n) => rows.filter(moved).sort((a, b) => moved(b) - moved(a)).slice(0, n);
  if (compared) for (const row of [...(filter.project ? [] : largest(by.project, 2)), ...largest(by.model, filter.project ? 2 : 1)]) {
    const more = tokens(row) > tokens(row.previous);
    list.push({ value: change(tokens(row), tokens(row.previous)), place: "usage",
      text: `${row.name} used ${compact(moved(row))} ${more ? "more" : "fewer"} tokens` });
  }
  const agents = by.role.find((row) => row.name === "subagent");
  if (agents && tokens(agents)) {
    const before = by.role.reduce((sum, row) => sum + tokens(row.previous), 0);
    list.push({ value: percent(tokens(agents), tokens(total)), place: "usage",
      text: "of tokens come from subagents" + (compared && before ? ", before " + percent(tokens(agents.previous), before) : "") });
  }
  const failing = by.project.filter((row) => rates(row, total).failed.high).sort((a, b) => b.failed / b.calls - a.failed / a.calls)[0];
  if (failing) list.push({ value: share(failing.failed, failing.calls), place: "work",
    text: `of tool calls fail in ${failing.name}. Your average is ${share(total.failed, total.calls)}` });
  return list;
}

/** @param {Page} page */
export function overview(page) {
  const report = numbers(page);
  if (report) usageOf(page, report);
  limits(page);
}

/** @param {Page} page @param {Report} report */
function usageOf(page, report) {
  const { ui: { t }, main, width } = page, small = width < 460, { days } = page.source.usage.filter;
  const period = days ? `in ${days} days` : "since " + dayLabel(report.period.from), before = compared(report, days);
  main.add((small ? v_flex() : h_flex().items_center()).gap(small ? 6 : 16).pb(28)
    .child(div().flex_none().text_size(40).line_height("44px").font_semibold().child(compact(tokens(report.total))))
    .child(v_flex().min_w(0).flex_1().child(div().whitespace_normal().child("tokens " + period))
      .child(div().whitespace_normal().text_color(t.muted).child(difference(report, days)))));
  main.add(chart(report, width, CHART_HEIGHT, t).pb(30));
  const list = findings(report, before);
  if (list.length) main.add(title(before ? "What changed" : "What stands out").pb(12));
  list.forEach((item, i) => finding(page, item, i, small));
}

/** @param {Page} page @param {Finding} item @param {number} i @param {boolean} small */
function finding({ ui, source, main }, { value, text, place }, i, small) {
  const words = (small ? v_flex() : h_flex().items_center().gap(18)).flex_1().min_w(0)
    .child(div().w(72).flex_none().font_semibold().child(value))
    .child(div().flex_1().min_w(0).whitespace_normal().child(text));
  const { reveal } = main, link = ui.link("finding-" + i, LINKS[place], (cx) => source.go(cx, place), { tooltip: `${value} ${text}. Open ${LINKS[place]}`, reveal });
  // The text of the link ends with the line above it, and its ring goes past it.
  main.add(ruled(h_flex().items_center().gap(12).py(10), ui.t).child(words).child(link.mr(-3)));
}
