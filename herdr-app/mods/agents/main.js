// The Agents section of the workbench layout: a fork of Herdr 0.1.21's shipped
// `agents` part of mods/sheet-side (its main.js, agents.js and sidebar.js), under
// the Apache License 2.0 in LICENSE. Changed: "By checkout" takes the place of
// "Grouped by space", with one group per live folder as Spaces places sessions, so
// spaces that share a name, such as `.dotfiles` or `main`, no longer repeat their
// header; this mod keeps only the agents part. It shares the `agents.sort` value
// `grouped` with it, so the choice holds across layouts. The rows, their menu and
// that of the order are the ones of Spaces and Sessions, in shared/. Rows are tab
// stops that pane.go reaches, as the mod is "focusable" (focus.js). The sidebar
// closes and never folds, so there is no narrow form. This file has the state of
// the list, its commands and its frame. state/rows.js says which rows there are, from
// model.js, state/folds.js and state/changes.js, and view/rows.js draws them.
import { View, div } from "gpui-kit";
import { ScrollHandle, h_flex, v_flex } from "gpui-base";
import { agents, checking, nextCommand, props, setAgentOrder, theme, window } from "herdr";
import { ChangeTimes } from "./state/changes.js";
import { Folds } from "./state/folds.js";
import { outline } from "./state/rows.js";
import { drawLine, lineHeight } from "./view/rows.js";
import { ORDER_CAPTION, byCheckout, orderMenu } from "../../shared/sessions/live/groups.js";
import { countWords } from "../../shared/status.js";
import { followRuns } from "../../shared/sessions/live/runs.js";
import { RowFocus } from "../../shared/ui/lists/focus.js";
import { watched } from "../../shared/ui/lists/lines.js";
import { RowViewport } from "../../shared/ui/lists/viewport.js";
import { TEXT } from "../../shared/ui/look.js";
import { Menu, PopupMenu } from "../../shared/ui/layout/menu.js";
import { END, NOTE_WIDTH, SIDE, WORDS_WIDTH, orderButton, dropMenu } from "../../shared/sessions/live/session-row.js";
import { stateNote } from "../../shared/ui/layout/state.js";
import { number } from "../../shared/ui/icons/status.js";
import { SidebarWidth } from "../../shared/window/layout/sidebar.js";
import { total } from "../../shared/words.js";

/** @import { Context } from "gpui-kit" */
/** @import { Line } from "./state/rows.js" */
/** @import { Summary } from "../../shared/sessions/live/agents.js" */
/** @import { Theme } from "../../shared/ui/look.js" */

// The button of the header centers on the "…" of the rows: 8 px of the list, 2 px of the row and half of the
// 20 px "…" put that 20 px from the right edge, so the 26 px button has 7 px after it.
const HEADER_RIGHT = 7;

export default class Agents extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** The menu of the order, which this and Sessions open as a popup of this mod. */
    this.orderPopup = props()?.orderMenu ? new PopupMenu(cx, orderMenu, ORDER_CAPTION) : null;
    if (this.orderPopup) return;
    const persist = !checking();
    this.sidebar = new SidebarWidth();
    this.folds = new Folds(persist);
    this.times = new ChangeTimes(persist, (known) => this.folds.prune(known));
    this.focus = new RowFocus(cx.focus_handle()); // the rows' keyboard focus, with their menu's
    this.rowMenu = new Menu(this.focus.menuFocus, () => [], (cx) => this.closeMenu(cx)); // draws the menu that is open
    this.scroll = ScrollHandle.new();
    this.viewport = new RowViewport();
    /** The row whose menu is open. @type {{ id: string } | null} */
    this.menu = null;
    /** The ID of the row under the pointer. @type {string | null} */
    this.hovered = null;
    /** The agent that shows, and its row. @type {string | null | undefined} */
    this.shown = undefined;
    /** @type {string | null} */
    this.shownRow = null;
    /** The row that has the keyboard, and the last one that had it. @type {string | null} */
    this.keyRow = this.lastRow = null;
    if (!persist) return;
    followRuns(cx);
    cx.timer.every(30000, (cx) => { if (window()?.visible && agents().length) cx.notify(); });
    cx.spawn(async (cx) => {
      for (;;) if (await nextCommand() === "focus") this.focusCommand(cx);
    });
  }

  // pane.go moved onto this copy, or its popup closed: the row that had the keyboard may take it, until another agent shows.
  /** @param {Context} cx */
  focusCommand(cx) {
    this.focus.focusCommand(this.focus.listed.includes(this.lastRow) ? this.lastRow : this.shownRow);
    cx.notify();
  }

  /** Whether a row or its “…” has the keyboard. The “…” stays then, or a Tab onto it would lose the keyboard. @param {string} id */
  holdsKeyboard(id) {
    return [id, `button-more-${id}`].some((key) => this.focus.handles.get(key)?.is_focused());
  }

  /** @param {string} id @param {Context} cx */
  openMenu(id, cx) {
    this.menu = { id };
    this.focus.menuOpening();
    this.rowMenu.on = null;
    this.rowMenu.scroll.scroll_to_item(0);
    cx.notify();
  }

  /** @param {Context} cx */
  closeMenu(cx, refocus = true) {
    if (!this.menu) return;
    const { id } = this.menu;
    this.menu = null;
    this.focus.menuClosed(id, refocus);
    cx.notify();
  }

  /** @param {string} id of the group @param {boolean} fold @param {Context} cx */
  foldGroup(id, fold, cx) {
    this.folds.setGroup(id, !fold);
    cx.notify();
  }

  /** Hides or shows the sub-agents of an agent. @param {string} address @param {boolean} fold @param {Context} cx */
  foldKids(address, fold, cx) {
    this.folds.setKids(address, fold);
    cx.notify();
  }

  /** Brings into view the agent that shows, if it is another one, or the row that has the keyboard since now. @param {Line[]} lines @param {string | null} shown @param {Context} cx @returns {number} its place, or -1 */
  reveal(lines, shown, cx) {
    const at = lines.findIndex((line) => line.selected), keys = this.focus.keyboard ? lines.findIndex(({ id }) => this.holdsKeyboard(id)) : -1, keyRow = lines[keys]?.id ?? null;
    let index = -1;
    if (shown !== this.shown) {
      index = at;
      this.lastRow = null;
    }
    if (keyRow && keyRow !== this.keyRow) {
      index = keys;
      this.lastRow = keyRow;
    }
    Object.assign(this, { shown, shownRow: lines[at]?.id ?? null, keyRow });
    // With the last line comes the space below it.
    if (index >= 0) this.scroll.scroll_to_item(index === lines.length - 1 ? lines.length : index);
    this.viewport.shows(lines.length, index >= 0, this.scroll, cx);
    return index;
  }

  // "Agents 12": the window has no status row to count them. By checkout, no
  // "Needs you" group says how many need you, so the heading does.
  /** @param {Summary} summary @param {Theme} t */
  heading({ count, totals }, t) {
    const needs = byCheckout() ? totals.blocked : 0;
    return h_flex().h(30).mt(6).pl(16).pr(HEADER_RIGHT).flex_none().items_center().justify_between()
      .child(h_flex().min_w(0).gap(6).items_center()
        .child(div().text_size(TEXT).font_semibold().text_color(t.foreground).child("Agents"))
        .when(count > 0, (el) => el.child(div().id("agent-total").tooltip(total(count, "session")).accessibility_label(total(count, "session")).child(number(count))))
        .when(needs > 0, (el) => el.child(div().text_color(t.blocked).child(`${needs} ${countWords("blocked", needs)}`))))
      .child(orderButton(this.focus, t));
  }

  /** @param {Context} cx */
  render(cx) {
    if (this.orderPopup) return this.orderPopup.render();
    const t = /** @type {Theme} */ (theme()), width = this.sidebar.read(), { lines, order, summary, shown } = outline(this.times, this.folds);
    this.tight = width < NOTE_WIDTH;
    this.wide = width >= WORDS_WIDTH;
    setAgentOrder(order); // at each draw, because Sessions sets its own while it hides this list
    this.viewport.setHeights(lines.map(lineHeight));
    const revealed = this.reveal(lines, shown, cx);
    // The check of a new version draws all rows.
    const near = lines.map(({ id }, i) => checking() || this.viewport.includes(i) || i === revealed || id === this.keyRow || id === this.menu?.id);
    const rows = [...lines.map((line, i) => drawLine(this, line, near[i], t)), div().h(END).flex_none()];
    this.focus.sync(cx);
    dropMenu(this, (id) => lines.some((line) => line.id === id), cx);
    return v_flex().id("workbench-agents").size_full().min_h(0).text_size(TEXT)
      .on_size_change(this.sidebar.measure)
      .on_key_down((e, cx) => this.focus.keyMoved(e, cx))
      // The key down for Tab into this list went to the previous view.
      .on_key_up((e, cx) => { if (e.keystroke === "tab" || e.keystroke === "shift-tab") this.focus.keyMoved(e, cx); })
      .child(this.heading(summary, t))
      .when(!summary.count, (el) => el.child(div().id("agents-empty").px(16).tooltip("Older versions and agents inside tmux may not report it.")
        .child(stateNote({ title: "No agents", text: "Agents show up here once they report their status." }, t))))
      .on_window_mouse_move((e, cx) => { if (e.pressed_button === "left") this.viewport.watch(this.scroll, cx); }) // the scrollbar
      .child(watched(v_flex().id("sheet-agents").flex_1().min_h(0).px(SIDE).overflow_y_scrollbar().mode("hover").track_scroll(this.scroll), this.viewport, this.scroll).children(rows));
  }
}
