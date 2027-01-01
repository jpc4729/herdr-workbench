// How CPU, RAM and free disk space look in the bar.
import { div } from "gpui-kit";
import { Button, v_flex } from "gpui-base";
import { ICON, icon } from "../../../shared/ui/icon.js";
import { SMALL, focusRing } from "../../../shared/ui/look.js";

/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Bar } from "../state/bar.js" */

/** @param {Bar} bar */
function tipOf({ error, exact }) {
  if (!error) return exact || "Reading CPU, RAM and disk";
  return `Cannot read CPU, RAM and disk: ${error}. Hover to try again.${exact ? `\nLast reading\n${exact}` : ""}`;
}

/** @param {Bar} bar @param {() => void} open @param {Theme} t */
export function drawBar(bar, open, t) {
  const about = `${tipOf(bar)}\nClick to see the top processes`;
  const button = focusRing(Button.new("workbench-vitals"), t).w(36).h_full().flex().flex_col().flex_none().items_center().justify_center().gap(4).rounded(4).cursor_pointer()
    .text_size(SMALL).line_height("13px").hover((s) => s.bg(t.hover)).tooltip(about).accessibility_label(about).on_click(open)
    .on_hover((over, cx) => bar.hover(over, cx))
    .when(Boolean(bar.error), (el) => el.child(icon(ICON.warning).text_color(t.blocked)))
    .children(bar.shown.map(({ label, value, warn }) => v_flex().items_center().text_color(warn ? t.blocked : t.muted).child(div().text_color(t.muted).child(label)).child(div().h(13).child(value))));
  return v_flex().size_full().items_center().child(button)
    .on_window_mouse_up("left", (_, cx) => { if (!bar.hovered) bar.refresh(cx); });
}
