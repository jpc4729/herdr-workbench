// The tab that shows the diff of one file or of one commit, with one side or with two.
import { div } from "gpui-kit";
import { ScrollHandle, Scrollbar, VirtualListScrollHandle, v_flex, v_virtual_list } from "gpui-base";
import { checking, props, theme } from "herdr";
import { PAD, SMALL, TEXT, font, textSize, zoom } from "../../../../shared/ui/look.js";
import { stateNote, tryAgain } from "../../../../shared/ui/layout/state.js";
import { thousands } from "../../../../shared/words.js";
import { actionNote } from "../../view/notes.js";
import { changeEnd, changeStarts, measure, sideRows } from "../model/rows.js";
import { Diff, LIMIT } from "../state/diff.js";
import { diffBar } from "./bar.js";
import { drawRow, drawSides, gutterWidth, rowHeight, rowsWidth } from "./rows.js";

/** @import { Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Theme } from "../../../../shared/ui/look.js" */
/** @import { State } from "../../../../shared/ui/layout/state.js" */
/** @import { DiffRow, SideRow } from "../model/rows.js" */

const WIDE = 900; // px for two sides
const STEP = 40; // px that a key moves the two sides

export class DiffTab {
  /** The lines of the diff that the rows are made of. @type {DiffRow[] | null} */
  lines = null;
  /** @type {(DiffRow | SideRow)[]} */
  rows = [];
  /** The row where each change starts. @type {number[]} */
  starts = [];
  size = measure([]);
  two = false;
  sideX = 0; // px that the text of two sides is to the left
  width = 0;
  inline = false; // the user wants one side, also when two fit
  scroll = VirtualListScrollHandle.new();
  errorScroll = ScrollHandle.new();

  /** @param {Context} cx */
  constructor(cx) {
    this.diff = new Diff(/** @type {{ space?: string }} */ (props()).space ?? "", () => {
      this.arrange();
      this.show();
    });
    this.handle = cx.focus_handle();
    if (checking()) return;
    this.handle.focus();
    cx.timer.every(500, (cx) => {
      this.diff.namePane();
      this.diff.refreshIfDue(cx);
    });
  }

  fitsTwo() {
    return this.width >= WIDE;
  }

  /** The rows of the lines, in one side or in two. The diff has the same changes in both, so stay at the same one. */
  arrange() {
    const { lines } = this.diff, two = this.fitsTwo() && !this.inline, turned = this.two !== two;
    if (turned || this.lines !== lines) {
      if (this.lines !== lines) this.size = measure(lines);
      [this.lines, this.two] = [lines, two];
      this.rows = two ? sideRows(lines) : lines;
      this.starts = changeStarts(this.rows);
      if (turned) this.show();
    }
    this.sideX = Math.min(this.sideX, this.sideRoom());
  }

  /** @param {Context} cx */
  toggleSides(cx) {
    this.inline = !this.inline;
    this.arrange();
    cx.notify();
  }

  show() {
    if (this.starts.length) this.scroll.scroll_to_item(this.starts[this.diff.at], "center");
  }

  // Whether the change that the user is at starts on the screen.
  onScreen() {
    const top = this.scroll.offset().y, row = this.rowPx(), start = this.starts[this.diff.at] * row;
    return start >= top - 1 && start + row <= top + this.scroll.viewport_size().height + 1;
  }

  /** @param {-1 | 1} by @param {Context} cx */
  go(by, cx) {
    this.diff.go(by);
    this.show();
    cx.notify();
  }

  /** Stages, unstages or discards the change that the user is at. @param {Context} cx @param {boolean} discards */
  take(cx, discards) {
    if (!this.diff.canTake()) return;
    if (this.onScreen()) return this.diff.take(cx, discards);
    // Never a change that the user does not see: the first time only shows it.
    this.show();
    cx.notify();
  }

  /** @param {KeyEvent} e @param {Context} cx */
  keyPressed(e, cx) {
    const { alt, shift, control, platform } = e.modifiers ?? {};
    const page = Math.max(1, Math.floor(this.scroll.viewport_size().height / this.rowPx()) - 1);
    const top = Math.floor(this.scroll.offset().y / this.rowPx()), last = this.rows.length - 1;
    const to = { up: top - 1, down: top + 1, pageup: top - page, pagedown: top + page, home: 0, end: last }[e.keystroke];
    // As in the list of the panel. A button that has the keyboard presses itself.
    const own = this.handle.is_focused() && !e.is_held;
    if (e.key === "f5" && alt && !control && !platform) this.go(shift ? -1 : 1, cx);
    else if (own && e.keystroke === "space") this.take(cx, false);
    else if (own && e.keystroke === "backspace" && this.diff.canDiscard()) this.take(cx, true);
    else if (to !== undefined && last >= 0) {
      this.scroll.scroll_to_item(Math.max(0, Math.min(last, to)), "top");
      cx.notify();
    } else if (this.two && (e.keystroke === "left" || e.keystroke === "right")) this.moveSides(e.keystroke === "left" ? -STEP : STEP, cx);
    else return;
    cx.stop_propagation();
  }

  rowPx() {
    return rowHeight(textSize());
  }

  /** The px that a side can go to the left. */
  sideRoom() {
    return this.two ? Math.max(0, rowsWidth(this.size, textSize(), true) - (this.width - 1) / 2) : 0;
  }

  /** Both sides go together, so that a line stays beside its old one. @param {number} by px @param {Context} cx */
  moveSides(by, cx) {
    const to = Math.max(0, Math.min(this.sideRoom(), this.sideX + by));
    if (to === this.sideX) return;
    this.sideX = to;
    cx.notify();
  }

  /** Where the two sides are, as a scroll bar shows it. @param {Theme} t @returns {Element[]} */
  sideThumb(t) {
    const { width } = this, room = this.sideRoom(), whole = width + room;
    return room ? [div().id("diff-sides-x").absolute().bottom(2).left(this.sideX / whole * width).w(width * width / whole).h(4).rounded(2).bg(t.muted).opacity(0.5)] : [];
  }

  /** @param {Theme} t @returns {Element} */
  note(t) {
    const { target, said } = this.diff;
    /** @type {State} */
    const state = !target ? { title: "No diff yet", text: "Choose a file or a commit in Git." } : said.kind === "failed"
      ? { ...said, action: tryAgain("Reads the diff again", (cx) => { this.handle.focus(); this.diff.retry(cx); }, { id: "diff-retry" }) } : said;
    return div().id("diff-note").flex_none().px(PAD).py(10).child(stateNote(state, t));
  }

  /** @param {Theme} t @returns {Element} */
  drawRows(t) {
    const { rows, two, scroll } = this, size = textSize(), look = { size, gutter: gutterWidth(this.size.gutterChars, size), shift: this.sideX };
    const from = this.starts[this.diff.at] ?? -1, to = from < 0 ? -1 : changeEnd(rows, from);
    /** Whether this row is in the change that the user is at. @param {number} i */
    const current = (i) => i >= from && i < to;
    return div().flex_1().min_h(0).relative().font_family(font()).text_size(size)
      .when(two, (el) => el.on_scroll_wheel(({ delta }, cx) => this.moveSides(-delta.x / zoom(), cx)))
      .child(div().id("diff-tab-x").size_full().overflow_x_scrollbar()
        .child(div().w_full().min_w(two ? 300 : Math.max(300, rowsWidth(this.size, size))).h_full().child(v_virtual_list("diff-tab-rows", rows.length, rowHeight(size), (i) => String(i), ({ start, end }) =>
          rows.slice(start, end).map((row, i) => "kind" in row ? drawRow(row, t, look, current(start + i)) : drawSides(row, t, look, current(start + i))))
          .size_full().track_scroll(scroll))))
      .child(Scrollbar.vertical("diff-tab-rows").viewport_from_layout().absolute().inset_0())
      .children(this.sideThumb(t));
  }

  /** @param {Context} cx @returns {Element} */
  render(cx) {
    const t = /** @type {Theme} */ (theme());
    if (!checking()) this.diff.follow(cx);
    this.arrange();
    const { diff } = this, { target, said, error } = diff;
    return v_flex().id("changes-diff-tab").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(TEXT)
      .accessibility_label("Diff").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx))
      .on_size_change(({ width }, cx) => {
        this.width = width / zoom();
        this.arrange();
        cx.notify();
      })
      .when(Boolean(target), (el) => el.child(diffBar(this, t)))
      .when(Boolean(error), (el) => el.child(actionNote(error, { scroll: this.errorScroll, close: (cx) => { diff.clearError(); this.handle.focus(); cx.notify(); } }, t)))
      .when(!target || Boolean(said), (el) => el.child(this.note(t)))
      .when(diff.cut, (el) => el.child(div().flex_none().px(PAD).py(4).text_size(SMALL).text_color(t.muted).child(`Showing the first ${thousands(LIMIT)} lines`)))
      .child(this.drawRows(t));
  }
}
