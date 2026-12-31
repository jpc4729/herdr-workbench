// The list of changed files: its rows on screen, and the buttons of the row under the pointer.
import { div } from "gpui-kit";
import { Scrollbar, VirtualListScrollHandle, h_flex, v_virtual_list } from "gpui-base";
import { settings } from "herdr";
import { letterColor } from "../../../shared/git/checkout/letters.js";
import { iconButton } from "../../../shared/ui/controls/button.js";
import { GROUPS, changedFile, groupRows, groupTitle, rowKey } from "../../../shared/ui/lists/changed-files.js";
import { ICON, chromeIcon } from "../../../shared/ui/icon.js";
import { CLEAR, PANEL_ROW, SMALL } from "../../../shared/ui/look.js";
import { baseName } from "../../../shared/window/files/open.js";
import { thousands } from "../../../shared/words.js";
import { flat } from "../ask.js";

/** @import { Context, Element, MouseMoveEvent } from "gpui-kit" */
/** @import { Row } from "../../../shared/ui/lists/changed-files.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import Changes from "../main.js" */
/** @import { File } from "../git/status.js" */

const LIST_PAD = 6; // px around the rows
const ACTIONS = 68; // the room of the buttons of a row

export class FileList {
  /** @param {Changes} panel */
  constructor(panel) {
    this.panel = panel;
    /** The key of the row under the pointer. @type {string | null} */
    this.hovered = null;
    this.scroll = VirtualListScrollHandle.new();
  }

  /** The files, and a title above each group that has some. @returns {Row<File>[]} */
  rows() {
    const { files, totals } = this.panel;
    return groupRows(Object.fromEntries(Object.keys(GROUPS).map((group) => [group, files.filter((file) => file.group === group)])), totals);
  }

  /** The px that all rows need, with the border below them. */
  height() {
    return this.rows().length * PANEL_ROW + 2 * LIST_PAD + 1;
  }

  /** @param {File} file */
  reveal(file) {
    // The first file shows its title too.
    this.scroll.scroll_to_item(file === this.panel.files[0] ? 0 : this.rows().findIndex((row) => row.file === file));
  }

  // A row of a virtual list cannot have a handler, so the buttons of the row
  // under the pointer are drawn over the list. This finds that row.
  /** @param {MouseMoveEvent} e @param {Row<File>[]} rows @param {Context} cx */
  pointerMoved({ local_position: at, bounds }, rows, cx) {
    const zoom = Number(settings().zoom) || 1, over = at.x >= 0 && at.y >= 0 && at.x < bounds.width && at.y < bounds.height;
    const row = over ? rows[Math.floor((at.y / zoom - LIST_PAD + this.scroll.offset().y) / PANEL_ROW)] : undefined;
    const hovered = row ? rowKey(row.group, row.file?.path) : null;
    if (hovered === this.hovered) return;
    this.hovered = hovered;
    cx.notify();
  }

  /** @param {File} file @param {{ ring: string, chosen: string | null }} state @param {Theme} t @returns {Element} */
  row({ key, group, path, status, add, del }, { ring, chosen }, t) {
    const selected = chosen === key, pointed = key === this.hovered; // the buttons are over its right end
    /** @param {number} count @param {string} sign @param {"A" | "D"} letter */
    const lines = (count, sign, letter) => count && !pointed ? [div().flex_none().text_size(SMALL).text_color(selected ? t.foreground : letterColor(letter)).child(`${sign}${thousands(count)}`)] : [];
    return changedFile({ path, letter: status, group }, { selected }, t).id(`change-${key}`).aria_selected(selected).px(7).when(pointed, (el) => el.pr(ACTIONS)).rounded(4).border_1().border_color(ring === key ? t.accent : CLEAR)
      .cursor_pointer().when(selected, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).when(ring === key, (el) => el.aria_active_descendant())
      .children([...lines(add, "+", "A"), ...lines(del, "−", "D")]);
  }

  /** The buttons of the row under the pointer. The title of a group has one for all its files. @param {Row<File>[]} rows @param {Theme} t @returns {Element | null} */
  buttons(rows, t) {
    const { panel } = this, at = rows.findIndex(({ group, file }) => rowKey(group, file?.path) === this.hovered), row = rows[at];
    // Git would take a file with a conflict as resolved, so there is no button for all of them.
    if (!row || !row.file && row.group === "conflicts") return null;
    const { group, file } = row, staged = group === "staged", verb = staged ? "Unstage" : "Stage", toggle = chromeIcon(staged ? "minus" : "plus");
    /** @param {string} id @param {string} icon @param {string} about @param {(cx: Context) => void} press */
    const button = (id, icon, about, press) => iconButton({ id, icon, about, size: 18, press }, t).accessibility_label(`${about}: ${file ? flat(baseName(file.path)) : GROUPS[group]}`);
    return h_flex().id("change-actions").absolute().right(LIST_PAD + 4).top(LIST_PAD + at * PANEL_ROW + 1 - this.scroll.offset().y).h(20).px(1).gap(1).items_center().rounded(4).bg(t.popover).border_1().border_color(t.border)
      .on_mouse_down("left", (_e, cx) => { panel.pointerPressed(cx); cx.stop_propagation(); }) // the row below must not get the click
      .children(!file ? [button("change-all", toggle, `${verb} all`, (cx) => panel.toggleAll(group, cx))] : [
        button("change-diff", ICON.diff, "Open the diff in a tab", (cx) => panel.openFile(file, cx)),
        ...group === "conflicts" ? [button("change-stage", chromeIcon("check"), "Mark as resolved…", (cx) => panel.toggleStaged(file, cx))] : [
          button("change-discard", ICON.discard, "Discard changes…", (cx) => panel.questions.discard(file, cx)),
          button("change-stage", toggle, verb, (cx) => panel.toggleStaged(file, cx)),
        ],
      ]);
  }

  /** @param {{ ring: string, chosen: string | null }} state @param {Theme} t @returns {Element} */
  draw(state, t) {
    const { panel } = this, rows = this.rows(), buttons = this.buttons(rows, t);
    return div().id("changes-rows").size_full().relative().overflow_hidden().border_b(1).border_color(t.border)
      .on_window_mouse_move((e, cx) => this.pointerMoved(e, rows, cx))
      .on_scroll_wheel((_e, cx) => { if (this.hovered) { this.hovered = null; cx.notify(); } })
      .child(div().absolute().inset_0().child(v_virtual_list("changes-files", rows.length, PANEL_ROW, (i) => rowKey(rows[i].group, rows[i].file?.path),
        ({ start, end }) => rows.slice(start, end).map((row) => row.file ? this.row(row.file, state, t) : groupTitle(row, t).px(8)))
        .size_full().p(LIST_PAD).track_scroll(this.scroll)
        .on_item_click((key, cx) => { if (panel.fileOf(key)) panel.pick(key, cx); })
        .on_item_secondary_click((key) => {
          const file = panel.fileOf(key);
          if (file) panel.openMenu(file, false);
        })))
      .child(Scrollbar.vertical("changes-files").viewport_from_layout().absolute().inset_0())
      .when(Boolean(buttons), (el) => el.child(buttons));
  }
}
