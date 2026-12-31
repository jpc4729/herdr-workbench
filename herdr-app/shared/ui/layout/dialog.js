// The frame of a dialog and its title row, the same for each of them.
import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { iconButton } from "../controls/button.js";
import { ICON, chromeIcon } from "../icon.js";
import { SMALL, TEXT, focusRing } from "../look.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Theme } from "../look.js" */

/** `tight`: the window has no room for the space around it. @param {string} id @param {Theme} t @param {{ tight?: boolean }} [how] */
export const dialogFrame = (id, t, { tight = false } = {}) =>
  v_flex().id(id).size_full().min_h(0).p(tight ? 6 : 18).gap(tight ? 4 : 12).rounded(8).bg(t.popover).text_color(t.foreground).text_size(TEXT);

/** Closes a dialog at its first step. Its text is also the key. @param {() => void} close @param {Theme} t */
const escButton = (close, t) => focusRing(Button.new("dialog-close"), t).tooltip("Close (Esc)").accessibility_label("Close").flex_none().px(6).py(2).rounded(4)
  .text_size(SMALL).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => close()).child("Esc");

/**
 * `back` leaves a step of the dialog, as the Esc key does there. `extras` go before the button that closes. `wraps` is for a title that has a name of any length and must show all of it.
 * @param {string} title @param {() => void} close @param {Theme} t @param {{ back?: (cx: Context) => void, extras?: Element[], wraps?: boolean }} [more]
 */
export const dialogTitle = (title, close, t, { back, extras = [], wraps = false } = {}) => h_flex().flex_none().gap(wraps ? 12 : 6).items_center().when(wraps, (el) => el.items_start())
  .when(Boolean(back), (el) => el.child(iconButton({ id: "dialog-back", icon: chromeIcon("chevron-left"), about: "Back (Esc)", press: back }, t)))
  .child(div().id("dialog-title").flex_1().min_w(0).text_size(15).line_height("20px").font_semibold().when(!wraps, (el) => el.truncate().tooltip(title)).child(title))
  .children(extras).child(back ? iconButton({ id: "dialog-close", icon: ICON.close, about: "Close", press: close }, t) : escButton(close, t));
