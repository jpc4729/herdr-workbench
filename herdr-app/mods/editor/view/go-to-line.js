// The small field over the text that asks for a line.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { textField } from "../../../shared/ui/controls/field.js";
import { surface } from "../../../shared/ui/layout/popup.js";

/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { GoToLine } from "../state/go-to-line.js" */

/** @param {GoToLine} jump @param {Theme} t */
export const lineField = ({ input, wrong }, t) => h_flex().absolute().top(8).left(0).right(0).justify_center().child(surface(v_flex(), t).id("go-to-line").w(240).p(6).gap(6)
  .child(textField({ id: "go-to-line-field", input, label: "Go to line, or line:column", typing: true, wrong }, t))
  .when(wrong, (el) => el.child(div().role("alert").px(2).line_height("18px").text_color(t.blocked).child("Type a line, such as 12 or 12:5."))));
