// What is missing in the saved history: problems that a new try can solve, and the limits of what the tools saved.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { SMALL } from "../../../shared/ui/look.js";
import { total } from "../../../shared/words.js";

/** @import { Insights } from "../data/metrics.js" */
/** @import { History } from "./history.js" */

/** The limits, which need no action. One session can have more than one. @param {Insights} model */
function limits({ coverage: c }) {
  return [
    { count: c.stale, label: "out of date", help: "Its files could not be read again. It cannot support a recommendation." },
    { count: c.unordered, label: "with an uncertain order", help: "The order of the messages could not be confirmed. You can read and search them. They cannot support a recommendation." },
    { count: c.withoutReplies, label: "without replies", help: "Only your prompts were saved. They still count in the totals." },
    { count: c.titleOnly, label: "with only a title", help: "No messages were saved. A title adds one session and no prompts to the totals." },
  ].filter(({ count }) => count);
}

/** “3 sessions are incomplete”, or "" for none. @param {Insights} model */
export function incomplete(model) {
  const found = limits(model), most = Math.min(model.counts.sessions, found.reduce((sum, { count }) => sum + count, 0));
  if (!most) return "";
  return `${found.length > 1 && most > 1 ? "Up to " : ""}${total(most, "session")} ${most === 1 ? "is" : "are"} incomplete`;
}

/** @param {History} history */
export function gapsPage(history) {
  const { ui, model } = history, { t } = ui, { warnings } = model;
  return v_flex().id("gaps").flex_1().min_h(0).min_w(0).gap(16).overflow_y_scrollbar()
    .when(warnings.length > 0, (el) => el.child(v_flex().flex_none().items_start().gap(6)
      .children(warnings.map((text) => div().whitespace_normal().text_color(t.blocked).child(text)))
      .child(div().pt(2).child(ui.button("gaps-retry", "Try again", (cx) => model.retry(cx), { disabled: model.loading, tooltip: "Read the history again" })))))
    .children(limits(model).map(({ count, label, help }) => v_flex().flex_none().gap(2)
      .child(div().whitespace_normal().child(`${total(count, "session")} ${label}`))
      .child(div().whitespace_normal().text_size(SMALL).text_color(t.muted).child(help))));
}
