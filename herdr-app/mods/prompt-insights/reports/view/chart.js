// The tokens of each day as bars. The last 7 days have the full color.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { SMALL } from "../../../../shared/ui/look.js";
import { compact, dayLabel, tokens } from "../model/numbers.js";
import { note } from "./parts.js";

/** @import { Theme } from "../../../../shared/ui/look.js" */
/** @import { Report } from "../model/numbers.js" */

const WEEK = 7;
/** In px: the only bar, which else fills the chart. */
const ONE_DAY = 48;
/** The weaker step of the accent, which still has 3:1 on the background. */
export const WEAK = 0.7;

/** Bars of one day, or of whole weeks so that they fit and the last 7 days stay apart. The last bar is always whole. @param {Report["days"]} days @param {number} most */
function bars(days, most) {
  const size = days.length <= most ? 1 : WEEK * Math.ceil(days.length / most / WEEK);
  const list = [];
  for (let end = days.length; end > 0; end -= size) {
    const part = days.slice(Math.max(0, end - size), end);
    const from = dayLabel(part[0].day), to = dayLabel(part[part.length - 1].day);
    list.unshift({ label: from === to ? from : from + " to " + to, value: part.reduce((sum, day) => sum + tokens(day), 0) });
  }
  return { size, list };
}

/** @param {Report} report @param {number} width @param {number} height @param {Theme} t */
export function chart(report, width, height, t) {
  const small = width < 600, { size, list } = bars(report.days, small ? 31 : 92);
  const max = Math.max(1, ...list.map((bar) => bar.value));
  // How many bars are older than the last 7 days. A bar of more than a week has no such part.
  const older = report.days.length > WEEK && size <= WEEK ? list.length - WEEK / size : 0;
  const label = "Tokens by day. " + list.map((bar) => bar.label + ", " + compact(bar.value)).join(". ");
  const drawing = h_flex().id("daily").role("image").accessibility_label(label).h(height + 1).items_end()
    .gap(list.length > 31 ? 1 : small ? 2 : 5).border_b_1().border_color(t.border)
    .children(list.map((bar, i) => div().id("day-" + i).flex_1().min_w(0).when(list.length === 1, (el) => el.max_w(ONE_DAY)).rounded_t(2).bg(t.accent)
      .opacity(i < older ? WEAK : 1).h(bar.value ? Math.max(2, Math.round(height * bar.value / max)) : 0)
      .tooltip(bar.label + "\n" + compact(bar.value) + " tokens")));
  const first = dayLabel(report.period.from), last = dayLabel(report.period.to);
  const labels = h_flex().pt(8).justify_between().text_size(SMALL).text_color(t.muted).child(div().child(first))
    .when(first !== last, (el) => el.child(h_flex().gap(8)
      .when(older > 0, (part) => part.child(div().text_color(t.accent).child("Last 7 days"))).child(last)));
  return v_flex().child(drawing).child(labels).when(size > 1, (el) => el.child(note(`Each bar is up to ${size} days.`, t)));
}
