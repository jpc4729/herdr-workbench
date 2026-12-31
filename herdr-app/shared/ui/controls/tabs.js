// The switch between the views of a panel or a dialog, and the choice of one value, which look the same.
import { Radio, RadioGroup, Tab, Tabs, h_flex } from "gpui-base";
import { TEXT, focusRing } from "../look.js";

/** @import { Context, Element, FocusHandle } from "gpui-kit" */
/** @import { Theme } from "../look.js" */
/** @template T @typedef {{ id: string, label: string, options: [T, string][], current: T, choose: (value: T, cx: Context) => void }} Choice */

/** The keys of a list of tabs, which starts again after its last one. @template T @param {[T, string][]} options @param {T} current @param {string} key */
export function tabAfter(options, current, key) {
  const at = options.findIndex(([value]) => value === current), step = key === "right" ? 1 : key === "left" ? -1 : 0;
  return step ? options[(at + step + options.length) % options.length][0] : key === "home" ? options[0][0] : key === "end" ? options.at(-1)[0] : null;
}

/** @template {Element} E @param {E} el @param {boolean} on @param {Theme} t */
const part = (el, on, t) => el.h(26).px(10).flex().flex_none().items_center().rounded(4).text_size(TEXT).text_color(on ? t.foreground : t.muted).when(on, (one) => one.bg(t.selected));

/**
 * A Tab takes no keyboard, so the list around the tabs has `handle`: Tab reaches it, ← and → move in it, and a click gives it the keyboard.
 * @template T @param {Choice<T> & { handle: FocusHandle }} choice @param {Theme} t
 */
export function viewTabs({ id, label, options, current, choose, handle }, t) {
  let now = current; // a second key can come before the next draw
  return focusRing(h_flex().id(`${id}-list`), t).track_focus(handle).tab_index(0).flex_none().p(2).rounded(8)
    .on_key_down((e, cx) => {
      const next = tabAfter(options, now, e.keystroke);
      if (next === null) return;
      if (next !== now) choose(now = next, cx);
      cx.stop_propagation();
    })
    .child(Tabs.new(id).accessibility_label(label).flex().flex_row().gap(4).children(options.map(([value, text], i) =>
      part(Tab.new(`${id}-${i}`), value === current, t).selected(value === current).set_position(i + 1, options.length).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { handle.focus(); choose(value, cx); }).child(text))));
}

/** `stacked`: one below the other, in a narrow view. @template T @param {Choice<T> & { off?: boolean, stacked?: boolean }} choice @param {Theme} t */
export function segments({ id, label, options, current, choose, off = false, stacked = false }, t) {
  return RadioGroup.new(id).axis(stacked ? "vertical" : "horizontal").accessibility_label(label).flex().flex_row().when(stacked, (el) => el.flex_col())
    .flex_none().p(2).gap(2).rounded(8).border_1().border_color(t.border).children(options.map(([value, text], i) => {
      const on = value === current;
      return focusRing(part(Radio.new(`${id}-${i}`), on, t), t).checked(on).disabled(off).set_position(i + 1, options.length).accessibility_label(text)
        .when(off, (el) => el.text_color(t.dim)).when(!off, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)))
        .on_change((_checked, cx) => choose(value, cx)).child(text);
    }));
}
