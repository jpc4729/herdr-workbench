// The Sharpen button of the rail, which can be held, and the card beside it: what a click sends, before the user clicks.
import { div } from "gpui-kit";
import { HoverCard, v_flex } from "gpui-base";
import { textButton } from "../../../shared/ui/controls/button.js";
import { ICON } from "../../../shared/ui/icon.js";
import { GAP, SMALL } from "../../../shared/ui/look.js";
import { surface } from "../../../shared/ui/layout/popup.js";

/** @import { Context, Element, MouseButtonEvent, MouseMoveEvent } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Card, SharpenTyped } from "../state/sharpen-typed.js" */

/** The pointer crosses the gap to the button inside the card, so the card stays open. @param {Card} card @param {Theme} t */
const card = ({ says, text, off, busy, hint, press }, t) => div().pr(GAP).child(surface(v_flex(), t).id("sharpen-typed-menu").role("group").accessibility_label("Sharpen").w(280).p(12).gap(GAP)
  .child(div().font_semibold().child("Sharpen"))
  .child(div().text_size(SMALL).line_height("17px").child(says))
  .child(textButton({ id: "sharpen-typed", text, icon: ICON.sharpen, off, busy, press }, t).h(26).on_mouse_down("left", (_e, cx) => cx.stop_propagation()))
  .child(div().text_size(SMALL).line_height("17px").text_color(t.muted).child(hint)));

/** Whether the pointer is on the element of the event. @param {MouseButtonEvent | MouseMoveEvent} event */
const inside = ({ local_position: p, bounds: b }) => Boolean(p && b) && p.x >= 0 && p.y >= 0 && p.x < b.width && p.y < b.height;

/** An open panel says itself what the card says. @param {SharpenTyped} sharpen @param {Element} button @param {boolean} open @param {Theme} t @param {Context} cx */
export function sharpenTyped(sharpen, button, open, t, cx) {
  if (sharpen.near && !open) sharpen.look(cx);
  const spot = div().id("sharpen-typed-spot").on_hover((near, cx) => sharpen.hover(near, cx))
    .on_window_mouse_move((e) => { if (e.pressed_button !== "left" || !inside(e)) sharpen.leave(); })
    .on_window_mouse_up("left", (e) => sharpen.lift(inside(e)))
    .child(button);
  return open ? spot : HoverCard.new("sharpen-typed-card").anchor("right_center").open_delay(250).close_delay(300).trigger(spot).content(card(sharpen.card(), t));
}
