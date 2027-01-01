// @ts-nocheck: from Herdr 0.1.21's changes mod, under the Apache License 2.0 in
// LICENSE. Draws the rows of a diff. The two sides are not Herdr's.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { letterColor } from "../../../../shared/git/checkout/letter-color.js";
import { PAD, amber } from "../../../../shared/ui/look.js";

/** @import { DiffRow, SideRow, measure } from "../model/rows.js" */

// The diff was laid out for 11px text: 20px rows, 7px characters.
export const rowHeight = size => Math.ceil(size * 1.8);
const charWidth = size => size * 0.64;

export const gutterWidth = (chars, size) => Math.ceil(chars * charWidth(size)) + 2;
const SIGN = 20, SPACE = 10; // px of the column with + or −, or of the space in its place

/** The px that all rows need. `sides`: with two of them, each needs this, and it has no signs. @param {ReturnType<typeof measure>} rows @param {number} size @param {boolean} [sides] */
export const rowsWidth = ({ longest, gutterChars }, size, sides = false) => longest * charWidth(size) + gutterWidth(gutterChars, size) + (sides ? SPACE : SIGN) + 20;

/** What all rows share. `sides`: two of them, whose text is `shift` px to the left. @typedef {{ size: number, gutter: number, sides?: boolean, shift?: number }} Look */

/** At the left edge of each line of the change that the user is at. @param {any} el @param {Record<string, any>} t */
const currentBar = (el, t) => el.relative().child(div().absolute().left(0).top(0).w(2).h_full().bg(t.accent));

/** One row. `current`: it is in the change that the user went to. @param {DiffRow} row @param {Record<string, any>} t @param {Look} look @param {boolean} [current] */
export function drawRow({ kind, number, text, mark }, t, { size, gutter, sides = false, shift = 0 }, current = false) {
  const height = rowHeight(size), line = kind === "+" ? letterColor("A") : kind === "-" ? letterColor("D") : null;
  if (kind === "@") return div().w_full().px(PAD).h(height).flex_none().truncate().bg(t.raised).text_color(t.foreground).child(div().opacity(0.8).truncate().child(text));
  if (kind === "file") return h_flex().w_full().px(PAD).h(height).flex_none().items_center().bg(t.selected).font_semibold().child(div().min_w(0).truncate().child(text));
  const code = mark ? div().text_color(amber()).child(text) : div().child(text);
  return h_flex().w_full().h(height).flex_none().when(Boolean(line), (el) => el.bg(line + "26")).when(current && !sides, (el) => currentBar(el, t))
    .child(div().w(gutter).flex_none().text_right().text_color(current ? t.accent : t.dim).child(number === undefined ? "" : String(number)))
    // Not in the text, so that nobody takes it for a letter of the line.
    .when(!sides, (el) => el.child(div().w(SIGN).flex_none().text_center().text_color(line ?? t.dim).child(line ? kind === "+" ? "+" : "−" : "")))
    .child(sides ? div().flex_1().min_w(0).ml(SPACE).overflow_hidden().child(code.ml(-shift).whitespace_nowrap()) : code.flex_1().min_w(0).truncate());
}

/** One row with two sides. @param {SideRow} row @param {Record<string, any>} t @param {Look} look @param {boolean} [current] */
export function drawSides({ full, left, right }, t, look, current = false) {
  if (full) return drawRow(full, t, { ...look, sides: false });
  const side = (row) => div().flex_1().min_w(0).h(rowHeight(look.size)).overflow_hidden().when(!row, (el) => el.bg(t.raised)).when(Boolean(row), (el) => el.child(drawRow(row, t, { ...look, sides: true }, current)));
  return h_flex().w_full().h(rowHeight(look.size)).flex_none().when(current, (el) => currentBar(el, t))
    .child(side(left)).child(div().w(1).h_full().flex_none().bg(t.border)).child(side(right));
}
