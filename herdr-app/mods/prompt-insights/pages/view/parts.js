// What the pages of numbers share: a column of blocks, the title of a section, a line of small text and a long list.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { SMALL } from "../../../../shared/ui/look.js";

/** @import { Element } from "gpui-kit" */
/** @import { ScrollHandle } from "gpui-base" */
/** @import { Theme } from "../../../../shared/ui/look.js" */
/** @import { Reports, Source } from "../../view/reports.js" */
/** @import { UI } from "../../view/ui.js" */
/** What a page draws in. `width` is that of `main`, and `below` is for a narrow tab, where `aside` is `main` too. `view` has what the user chose.
 * @typedef {{ui: UI, source: Source, view: Reports, main: Column, aside: Column, width: number, below: boolean}} Page */

/** In px: how far a scroll area, the background of a row and the ring of a control go past the text on each side. */
export const OUT = 8;

/** A scroll area of flat blocks, so that the keyboard can bring each control into view. */
export class Column {
  /** @param {ScrollHandle} scroll */
  constructor(scroll) {
    this.scroll = scroll;
  }

  /** @type {Element[]} */
  blocks = [];

  /** @param {Element} block */
  add(block) {
    this.blocks.push(block);
  }

  /** Shows the block that is added next. */
  get reveal() {
    const at = this.blocks.length;
    return () => this.scroll.scroll_to_item(at);
  }

  /** The area cuts what is outside it, so it is wider than the text by OUT. @param {string} id @param {number} [width] of the text, or all that is free */
  render(id, width) {
    const area = v_flex().id(id).min_h(0).min_w(0).px(OUT).py(24).overflow_y_scrollbar().track_scroll(this.scroll)
      .children(this.blocks.map((block) => block.flex_none().min_w(0)));
    return width ? area.flex_none().w(width + 2 * OUT) : area.flex_1();
  }
}

/** @param {string} text */
export const title = (text) => div().font_semibold().whitespace_normal().child(text);

/** @param {string} text @param {Theme} t */
export const note = (text, t) => div().text_size(SMALL).text_color(t.muted).whitespace_normal().child(text);

/** The first rows, and a button for the rest. @template T @param {Page} page @param {Column} column @param {string} id @param {T[]} rows @param {number} first @param {(row: T, i: number) => void} draw */
export function longList({ ui, view }, column, id, rows, first, draw) {
  const open = view.open.has(id);
  (open ? rows : rows.slice(0, first)).forEach(draw);
  if (rows.length <= first) return;
  const { reveal } = column;
  column.add(h_flex().pt(6).child(ui.button("more-" + id, open ? "Show less" : `Show ${rows.length - first} more`, () => {
    if (!view.open.delete(id)) view.open.add(id);
  }, { reveal })));
}

/** A line above a row, at the edges of the text. @template {Element} E @param {E} el @param {Theme} t */
export const ruled = (el, t) => el.border_t_1().border_color(t.border);
