// The diff of the chosen file below the list of files.
import { div } from "gpui-kit";
import { Scrollbar, v_virtual_list } from "gpui-base";
import { errorMessage } from "../../../shared/errors.js";
import { PAD, TEXT, font, textSize } from "../../../shared/ui/look.js";
import { cutLines, diffRows, drawRow, gutterWidth, measure, rowHeight, rowsWidth, withMarks } from "./diff.js";
import { readFile } from "./file.js";

/** @import { Element } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { At } from "../git/commands.js" */
/** @import { File } from "../git/status.js" */

const LIMIT = 1500; // lines
const NOTE = 34; // px of a note in place of the lines

export class Preview {
  constructor() {
    /** @type {string[]} */
    this.lines = [];
    /** Why there are no lines. */
    this.note = "";
    this.mismatch = false;
    this.rows = diffRows([]);
    this.size = measure([]);
  }

  /** The same `rows` mean the same diff, so they stay if nothing changed. @param {string[]} [lines] @param {{ note?: string, conflict?: boolean, mismatch?: boolean }} [more] */
  set(lines = [], { note = "", conflict = false, mismatch = false } = {}) {
    this.note = note;
    this.mismatch = mismatch;
    if (lines.length === this.lines.length && lines.every((line, i) => line === this.lines[i])) return;
    this.lines = lines;
    this.rows = conflict ? withMarks(diffRows(lines)) : diffRows(lines);
    this.size = measure(this.rows);
  }

  /** @param {At} at @param {File} file @param {() => boolean} current whether the user still looks at this file */
  async load(at, file, current) {
    try {
      const { lines, note, mismatch } = await readFile(at, file, LIMIT);
      if (current()) this.set(cutLines(lines, LIMIT), { note, mismatch, conflict: file.status === "!" });
    } catch (e) {
      if (current()) this.set([], { note: `Cannot show this diff. ${errorMessage(e)}` });
    }
  }

  /** The px that it needs. */
  height() {
    return this.rows.length ? this.rows.length * rowHeight(textSize()) : NOTE;
  }

  /** @param {Theme} t @param {boolean} chosen whether a file is @returns {Element} */
  draw(t, chosen) {
    const { rows } = this, size = textSize(), look = { size, gutter: gutterWidth(this.size.gutterChars, size) };
    const note = chosen ? this.note : "Select a file to view its changes";
    if (!rows.length) return div().id("changes-diff-note").size_full().px(PAD).py(8).text_size(TEXT).line_height("18px").text_color(t.muted).child(note);
    return div().relative().size_full().font_family(font()).text_size(size)
      .child(div().id("changes-diff-x").size_full().overflow_x_scrollbar()
        .child(div().w_full().min_w(Math.max(300, rowsWidth(this.size, size))).h_full()
          .child(v_virtual_list("changes-diff", rows.length, rowHeight(size), (i) => String(i), ({ start, end }) => rows.slice(start, end).map((row) => drawRow(row, t, look))).size_full())))
      .child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0());
  }
}
