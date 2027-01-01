// The diff of the chosen file below the list of files.
import { div } from "gpui-kit";
import { Scrollbar, v_virtual_list } from "gpui-base";
import { PAD, TEXT, font, textSize } from "../../../../shared/ui/look.js";
import { drawRow, gutterWidth, rowHeight, rowsWidth } from "./rows.js";

/** @import { Element } from "gpui-kit" */
/** @import { Theme } from "../../../../shared/ui/look.js" */
/** @import { Preview } from "../state/preview.js" */

const NOTE = 34; // px of a note in place of the lines

/** The px that it needs. @param {Preview} preview */
export const previewHeight = ({ rows }) => rows.length ? rows.length * rowHeight(textSize()) : NOTE;

/** @param {Preview} preview @param {Theme} t @returns {Element} */
export function drawPreview({ rows, size: widest, open, note }, t) {
  const size = textSize(), look = { size, gutter: gutterWidth(widest.gutterChars, size) };
  if (!rows.length) return div().id("changes-diff-note").size_full().px(PAD).py(8).text_size(TEXT).line_height("18px").text_color(t.muted).child(open ? note : "Select a file to view its changes");
  return div().relative().size_full().font_family(font()).text_size(size)
    .child(div().id("changes-diff-x").size_full().overflow_x_scrollbar()
      .child(div().w_full().min_w(Math.max(300, rowsWidth(widest, size))).h_full()
        .child(v_virtual_list("changes-diff", rows.length, rowHeight(size), (i) => String(i), ({ start, end }) => rows.slice(start, end).map((row) => drawRow(row, t, look))).size_full())))
    .child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0());
}
