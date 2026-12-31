// The card beside the Sharpen button of the rail: what a click sends, before the user clicks.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { textButton } from "../../../shared/ui/controls/button.js";
import { ICON } from "../../../shared/ui/icon.js";
import { GAP, SMALL } from "../../../shared/ui/look.js";
import { surface } from "../../../shared/ui/layout/popup.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** `says`: what the run gets, or why there is none. `text` is on the button. @typedef {{ says: string, text: string, off?: boolean, busy?: boolean, hint: string, press: (cx: Context) => void }} Card */

/** The pointer crosses the gap to the button inside the card, so the card stays open. @param {Card} card @param {Theme} t */
export const quickCard = ({ says, text, off, busy, hint, press }, t) => div().pr(GAP).child(surface(v_flex(), t).id("quick-sharpen-menu").role("group").accessibility_label("Sharpen").w(280).p(12).gap(GAP)
  .child(div().font_semibold().child("Sharpen"))
  .child(div().text_size(SMALL).line_height("17px").child(says))
  .child(textButton({ id: "quick-sharpen", text, icon: ICON.sharpen, off, busy, press }, t).h(26).on_mouse_down("left", (_e, cx) => cx.stop_propagation()))
  .child(div().text_size(SMALL).line_height("17px").text_color(t.muted).child(hint)));
