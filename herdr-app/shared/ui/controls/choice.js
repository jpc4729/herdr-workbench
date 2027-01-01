// A setting that is on or off, and the choice of one of some options with a line about each.
import { div } from "gpui-kit";
import { Checkbox, Radio, RadioGroup, h_flex, v_flex } from "gpui-base";
import { CLEAR, DIALOG_ROW, SMALL, focusRing } from "../look.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../look.js" */
/** `label` is its name for a screen reader, and `text` what shows beside it. @typedef {{ id: string, on: boolean, label: string, about?: string, text?: string, note?: string, off?: boolean, ring?: boolean, change: (on: boolean, cx: Context) => void }} Toggle */
/** `off` says why it cannot be chosen, in place of `about`. @template T @typedef {{ value: T, text: string, about: string, off?: string }} Option */

/** A switch. Herdr gives the `Switch` of GPUI Kit no focus ring and no name for a screen reader, so this is a `Checkbox`. @param {Toggle} toggle @param {Theme} t */
export function toggle({ id, on, label, about = "", text = "", note = "", off = false, ring = false, change }, t) {
  const track = div().w(28).h(16).p(2).flex().flex_none().rounded(8).bg(on ? off ? t.dim : t.accent : t.hover).when(on, (el) => el.justify_end())
    .child(div().size(12).rounded(6).bg(on ? t.accent_foreground : t.muted));
  const control = focusRing(Checkbox.new(id).role("switch"), t, ring ? t.accent : CLEAR).checked(on).disabled(off).accessibility_label(note ? `${label}. ${note}` : label).flex().flex_row().flex_none().items_center().gap(8).p(3).rounded(12)
    .when(!off, (el) => el.cursor_pointer()).on_change((checked, cx) => change(checked, cx)).child(track)
    .when(Boolean(text), (el) => el.rounded(4).px(8).child(v_flex().line_height("18px").child(div().text_color(off ? t.dim : t.foreground).child(text))
      .when(Boolean(note), (part) => part.child(div().text_color(off ? t.dim : t.muted).child(note)))));
  return h_flex().id(`${id}-row`).flex_none().rounded(4).when(Boolean(about), (el) => el.tooltip(about)).when(Boolean(text) && !off, (el) => el.hover((s) => s.bg(t.hover))).child(control);
}

/**
 * Options one below the other. `lines` puts what is said about each on its own line.
 * @template T @param {{ id: string, label: string, options: Option<T>[], current: T, off?: boolean, lines?: boolean, choose: (value: T, cx: Context) => void }} choice @param {Theme} t
 */
export function radioRows({ id, label, options, current, off = false, lines = false, choose }, t) {
  return RadioGroup.new(id).axis("vertical").accessibility_label(label).flex().flex_col().flex_none().gap(2).children(options.map(({ value, text, about, off: reason = "" }, i) => {
    const on = value === current, still = off || Boolean(reason), said = reason || about;
    const circle = div().size(14).flex_none().flex().items_center().justify_center().rounded(7).border_1().border_color(on ? t.accent : t.dim)
      .when(on, (el) => el.child(div().size(6).rounded(3).bg(t.accent)));
    const words = lines ? v_flex().flex_1().min_w(0).line_height("18px").child(text).child(div().text_color(t.muted).child(said))
      : h_flex().flex_1().min_w(0).gap(12).child(div().flex_none().child(text)).child(div().id(`${id}-${i}-about`).flex_1().min_w(0).truncate().text_right().tooltip(said).text_size(SMALL).text_color(on ? t.foreground : t.muted).child(said));
    return focusRing(Radio.new(`${id}-${i}`), t).checked(on).disabled(still).set_position(i + 1, options.length).accessibility_label(`${text}. ${said}`)
      .flex().flex_row().flex_none().gap(10).px(10).rounded(4).text_color(t.foreground).when(on, (el) => el.bg(t.selected))
      .when(lines, (el) => el.items_start().py(4)).when(!lines, (el) => el.items_center().h(DIALOG_ROW))
      .when(still, (el) => el.opacity(0.5)).when(!still, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_change((_checked, cx) => choose(value, cx)))
      .child(lines ? div().mt(2).child(circle) : circle).child(words);
  }));
}
