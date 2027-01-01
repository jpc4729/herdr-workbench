// The Overview: the total and its change, the tokens of each day, what stands out, and the limits.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { compared, difference, findings } from "../model/compare.js";
import { compact, dayLabel, tokens } from "../model/numbers.js";
import { chart } from "./chart.js";
import { limits } from "./limits.js";
import { numbers } from "./numbers.js";
import { ruled, title } from "./parts.js";

/** @import { Finding } from "../model/compare.js" */
/** @import { Report } from "../model/numbers.js" */
/** @import { Page } from "./parts.js" */

const CHART_HEIGHT = 160;
const LINKS = { usage: "Usage", work: "Work" };

/** @param {Page} page */
export function overview(page) {
  const report = numbers(page);
  if (report) usageOf(page, report);
  limits(page);
}

/** @param {Page} page @param {Report} report */
function usageOf(page, report) {
  const { ui: { t }, main, width } = page, small = width < 460, { days } = page.source.filters;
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
