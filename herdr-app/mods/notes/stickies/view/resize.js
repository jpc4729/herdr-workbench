// The handles of the floating Stickies: the two free sides, and the corner between them, which also takes the keys.
import { div } from "gpui-kit";
import { Button } from "gpui-base";
import { focusRing } from "../../../../shared/ui/look.js";
import { FRAME, freeSides } from "../state/resize.js";

/** @import { Element } from "gpui-kit" */
/** @import { Theme } from "../../../../shared/ui/look.js" */
/** @import { Resize, Sides } from "../state/resize.js" */

const EDGE = 6, CORNER = 12; // px

/** The block with its handles. They lie over its padding and the frame, not over the text. @param {Resize} resize @param {Element} content @param {number} width @param {Theme} t */
export function resizable(resize, content, width, t) {
  const sides = freeSides();
  /** @template {Element} E @param {E} el */
  const atSide = (el) => sides.x > 0 ? el.right(0) : el.left(0);
  /** @template {Element} E @param {E} el */
  const atEnd = (el) => sides.y > 0 ? el.bottom(-FRAME.below) : el.top(-FRAME.below);
  /** @param {string} id @param {Sides} moves */
  const edge = (id, moves) => div().id(id).absolute().hover((s) => s.bg(t.border)).on_mouse_down("left", (e, cx) => resize.press(moves, e, cx));
  const corner = focusRing(Button.new("resize-stickies"), t).absolute().size(CORNER).rounded(4).hover((s) => s.bg(t.border))
    .tooltip("Drag to resize. Double-click for the automatic size.").accessibility_label("Resize Stickies. Use the arrow keys, or Enter for the automatic size.")
    .on_mouse_down("left", (e, cx) => resize.press(sides, e, cx)).on_key_down((e, cx) => resize.key(e.keystroke, sides, cx));
  return div().id("stickies-size").relative().w(width)
    .on_size_change(({ height }) => resize.measured(height))
    .on_window_mouse_move((e, cx) => resize.move(e, cx)).on_window_mouse_up("left", () => resize.end())
    .child(content)
    .child(atSide(edge("resize-width", { x: sides.x, y: 0 })).top(0).bottom(0).w(EDGE).cursor_ew_resize())
    .child(atEnd(edge("resize-height", { x: 0, y: sides.y })).left(0).right(0).h(EDGE).cursor_ns_resize())
    .child(atEnd(atSide(corner)).map((el) => sides.x * sides.y > 0 ? el.cursor_nwse_resize() : el.cursor_nesw_resize()));
}
