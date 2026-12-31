// The frame of a text field and a field of one line in it.
import { div } from "gpui-kit";
import { Input, h_flex } from "gpui-base";
import { iconButton } from "./button.js";
import { ICON, icon as drawIcon } from "../icon.js";
import { TEXT } from "../look.js";

/** @import { Context } from "gpui-kit" */
/** @import { InputState } from "gpui-base" */
/** @import { Theme } from "../look.js" */
/** `typing`: it has the keyboard. `wrong`: its text cannot be used. @typedef {{ typing: boolean, wrong?: boolean }} FieldState */
/** `row` goes in a list or a panel, and `dialog` in a popup or a dialog. `label` is for a screen reader. `clear` empties it, and `clearAbout` is for a field where Esc does something else.
 * @typedef {FieldState & { id: string, input: InputState, label: string, size?: "row" | "dialog", icon?: string, clear?: (cx: Context) => void, clearAbout?: string }} Field */

const SIZES = { row: { height: 28, side: 8, glyph: 12 }, dialog: { height: 34, side: 10, glyph: 14 } };

/** The border is all that shows the edge of a field, so it is not a faint one. @param {string} id @param {FieldState} state @param {Theme} t */
export const fieldFrame = (id, { typing, wrong = false }, t) => h_flex().id(id).rounded(4).border_1().bg(t.background).text_size(TEXT).text_color(t.foreground)
  .border_color(wrong ? t.blocked : typing ? t.accent : t.muted);

/** @param {Field} field @param {Theme} t */
export function textField({ id, input, label, typing, wrong, size = "row", icon, clear, clearAbout = "Clear (Esc)" }, t) {
  const { height, side, glyph } = SIZES[size];
  return fieldFrame(id, { typing, wrong }, t).flex_none().h(height).pl(side).pr(clear ? 3 : side).gap(6).items_center()
    .when(Boolean(icon), (el) => el.child(drawIcon(icon, glyph).text_color(t.muted)))
    .child(div().flex_1().min_w(0).child(Input.new(input).w_full().h(height - 4).text_size(TEXT).text_color(t.foreground).accessibility_label(label)))
    .when(Boolean(clear), (el) => el.child(iconButton({ id: `${id}-clear`, icon: ICON.close, about: clearAbout, size: 20, glyph: 11, press: clear }, t)));
}
