// The buttons and the rows of files that Checks draws.
import { div } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { settings } from "herdr";
import { lines } from "../../shared/checks.js";

/** @import { Color } from "gpui-kit" */
/** `path` is in the checkout. Without counts, the row shows only the path. @typedef {{ path: string, added: number | null, removed: number | null }} Counted */
/** `button` names it, `block` says why it is off, and `about` what it does. `id` tells two buttons of a row apart. @typedef {{ id?: string, button: string, about: string, block?: string, primary?: boolean }} Action */

/** The color of a gap: the yellow of a dark theme is as bright as a warning. @param {Record<string, Color>} t @returns {Color} */
export const alarm = (t) => settings().dark ? "#E0B264" : t.ansi3;

/** @param {number} count */
export const files = (count) => `${count.toLocaleString("en")} ${count === 1 ? "file" : "files"}`;

/** A long path loses the end of its folder first. `text` is what the row says of the file. @param {string} id @param {Counted} file @param {Record<string, Color>} t @param {string} [text] */
export function fileRow(id, file, t, text = file.added === null ? "" : lines(file)) {
  const { path } = file, slash = path.lastIndexOf("/") + 1;
  return h_flex().id(id).role("list_item").accessibility_label(text ? `${path}, ${text}` : path).tooltip(path)
    .flex_none().h(24).px(14).gap(8).items_center().text_size(12)
    .child(h_flex().flex_1().min_w(0)
      .child(div().min_w(0).truncate().text_color(t.muted).child(path.slice(0, slash)))
      .child(div().max_w("75%").min_w(0).flex_none().truncate().child(path.slice(slash))))
    .child(div().flex_none().text_color(t.muted).child(text));
}

/** A button with a border, off if a click would do nothing. `chosen`: the arrow keys are on it. @param {string} id @param {Action} action @param {boolean} chosen @param {Record<string, Color>} t */
export function actionButton(id, { button: text, about, block, primary }, chosen, t) {
  const [back, ink] = block ? [t.raised, t.dim] : primary ? [t.accent, t.accent_foreground] : [t.raised, t.foreground];
  return Button.new(id).disabled(Boolean(block)).flex().flex_none().items_center().h(28).px(chosen ? 9 : 10).rounded(7)
    .border(chosen ? 2 : 1).border_color(chosen ? t.foreground : back === t.accent ? back : t.border)
    .bg(back).text_color(ink).text_size(13).font_medium().accessibility_label(`${text}. ${block || about}`).tooltip(block || about)
    .focus((s) => s.border_color(t.foreground)).when(!block, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88))).child(text);
}
