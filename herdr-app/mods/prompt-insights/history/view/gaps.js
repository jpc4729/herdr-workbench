// What is missing in the saved history: problems that a new try can solve, and what the tools did not save.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { SMALL } from "../../../../shared/ui/look.js";
import { total } from "../../../../shared/words.js";
import { gapsOf } from "../model/gaps.js";

/** @import { UI } from "../../view/ui.js" */
/** @import { Pages } from "../state/pages.js" */

/** @param {UI} ui @param {Pages} pages */
export function gapsPage(ui, pages) {
  const { t } = ui, { warnings } = pages;
  return v_flex().id("gaps").flex_1().min_h(0).min_w(0).gap(16).overflow_y_scrollbar()
    .when(warnings.length > 0, (el) => el.child(v_flex().flex_none().items_start().gap(6)
      .children(warnings.map((text) => div().whitespace_normal().text_color(t.blocked).child(text)))
      .child(div().pt(2).child(ui.button("gaps-retry", "Try again", (cx) => pages.retry(cx), { disabled: pages.loading, tooltip: "Read the history again" })))))
    .children(gapsOf(pages.coverage).map(({ count, label, help }) => v_flex().flex_none().gap(2)
      .child(div().whitespace_normal().child(`${total(count, "session")} ${label}`))
      .child(div().whitespace_normal().text_size(SMALL).text_color(t.muted).child(help))));
}
